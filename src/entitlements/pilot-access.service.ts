import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { SubscriptionService } from './subscription.service.js';

const PRODUCT_CODE = 'MONARQUE_CONNECT' as const;
const PILOT_PLAN_CODE = 'ENTERPRISE' as const;
const FALLBACK_PLAN_CODE = 'CONNECT' as const;
const PILOT_DURATION_DAYS = 90;
const pilotDurationMs = PILOT_DURATION_DAYS * 24 * 60 * 60 * 1000;

export interface PilotAccessCommand {
  organizationId: string;
  actorId: string;
  idempotencyKey: string;
  reason: string;
}

@Injectable()
export class PilotAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
    private readonly outbox: PrismaOutboxWriter,
  ) {}

  async grant(input: PilotAccessCommand): Promise<Record<string, unknown>> {
    const reason = input.reason.trim();
    if (!reason || reason.length > 500) throw new BadRequestException('A reason of 1 to 500 characters is required');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{15,199}$/.test(input.idempotencyKey)) throw new BadRequestException('A valid Idempotency-Key is required');
    const requestHash = createHash('sha256').update(JSON.stringify({ productCode: PRODUCT_CODE, planCode: PILOT_PLAN_CODE, durationDays: PILOT_DURATION_DAYS, reason })).digest('hex');
    const context = currentEventContext() ?? createRequestContext();

    const grant = await this.prisma.$transaction(async (tx) => {
      await this.lockOrganization(tx, input.organizationId);
      const existing = await tx.pilotAccessGrant.findUnique({ where: { organizationId_productCode: { organizationId: input.organizationId, productCode: PRODUCT_CODE } } });
      if (existing) {
        if (existing.idempotencyKey !== input.idempotencyKey || existing.requestHash !== requestHash) throw new ConflictException('A pilot grant already exists for this organization');
        return existing;
      }

      const organization = await tx.organization.findUnique({ where: { id: input.organizationId }, select: { id: true, status: true } });
      if (!organization) throw new NotFoundException('Organization not found');
      if (organization.status !== 'ACTIVE') throw new ConflictException('Only active organizations can enter the pilot');

      const current = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, PRODUCT_CODE, new Date(), tx);
      if (!current || current.status !== 'ACTIVE' || current.endsAt) throw new ConflictException('Pilot access can replace only an active, unbounded Monarque Connect subscription');
      const startsAt = new Date();
      const endsAt = new Date(startsAt.getTime() + pilotDurationMs);
      const [currentPlan, enterprisePlan, connectPlan, billingHistory, persistentOverrides] = await Promise.all([
        tx.planVersion.findUnique({ where: { productCode_id: { productCode: PRODUCT_CODE, id: current.planVersionId } }, select: { planCode: true } }),
        tx.planVersion.findFirst({ where: { productCode: PRODUCT_CODE, planCode: PILOT_PLAN_CODE, billingPeriod: 'MONTHLY', status: 'ACTIVE', publishedAt: { not: null } }, orderBy: [{ version: 'desc' }, { publishedAt: 'desc' }], select: { id: true, productCode: true, status: true } }),
        tx.planVersion.findFirst({ where: { productCode: PRODUCT_CODE, planCode: FALLBACK_PLAN_CODE, billingPeriod: 'MONTHLY', status: 'ACTIVE', publishedAt: { not: null } }, orderBy: [{ version: 'desc' }, { publishedAt: 'desc' }], select: { id: true, productCode: true, status: true } }),
        tx.billingSubscriptionTerm.findFirst({ where: { organizationId: input.organizationId, productCode: PRODUCT_CODE }, select: { id: true } }),
        tx.organizationEntitlement.findFirst({ where: { organizationId: input.organizationId, productCode: PRODUCT_CODE, effect: { in: ['ALLOW', 'LIMIT_OVERRIDE'] }, startsAt: { lt: endsAt }, OR: [{ endsAt: null }, { endsAt: { gt: endsAt } }] }, select: { id: true } }),
      ]);
      if (currentPlan?.planCode !== FALLBACK_PLAN_CODE) throw new ConflictException('Only the free Connect plan can be replaced by a pilot grant');
      if (!enterprisePlan || enterprisePlan.productCode !== PRODUCT_CODE || enterprisePlan.status !== 'ACTIVE' || !connectPlan || connectPlan.productCode !== PRODUCT_CODE || connectPlan.status !== 'ACTIVE') {
        throw new ConflictException('Active Enterprise and Connect plan versions are required');
      }
      if (billingHistory) throw new ConflictException('Organizations with Billing subscription history are not eligible for the free pilot grant');
      if (persistentOverrides) throw new ConflictException('An Allow or limit override outlives the pilot window; resolve it before granting pilot access');

      const prior = await this.subscriptions.transitionInTransaction(tx, current.id, PRODUCT_CODE, 'EXPIRED', startsAt, 'Replaced by a complimentary 90-day pilot grant', context);
      if (prior.endsAt?.getTime() !== startsAt.getTime()) throw new ConflictException('The existing Connect subscription could not be safely bounded at the pilot start');

      const pilotSubscription = await this.subscriptions.createForProductInTransaction(tx, PRODUCT_CODE, { organizationId: input.organizationId, planVersionId: enterprisePlan.id, startsAt, endsAt, status: 'TRIALING' }, context);
      const fallbackSubscription = await this.subscriptions.createForProductInTransaction(tx, PRODUCT_CODE, { organizationId: input.organizationId, planVersionId: connectPlan.id, startsAt: endsAt, status: 'ACTIVE' }, context);
      const created = await tx.pilotAccessGrant.create({ data: {
        id: randomUUID(), organizationId: input.organizationId, productCode: PRODUCT_CODE,
        idempotencyKey: input.idempotencyKey, requestHash, startsAt, endsAt,
        replacedSubscriptionId: current.id, pilotSubscriptionId: pilotSubscription.id,
        fallbackSubscriptionId: fallbackSubscription.id, reason,
        createdByActor: `PLATFORM:${input.actorId}`,
      } });

      await tx.auditEvent.create({ data: {
        id: randomUUID(), action: 'PILOT_ACCESS_GRANTED', actorUserId: input.actorId,
        organizationId: input.organizationId, targetType: 'PilotAccessGrant', targetId: created.id,
        requestId: context.requestId ?? null, correlationId: context.correlationId,
        metadataJson: { productCode: PRODUCT_CODE, planCode: PILOT_PLAN_CODE, durationDays: PILOT_DURATION_DAYS, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), reason },
      } });
      await this.outbox.enqueue(tx, createDomainEvent({
        eventType: 'pilot.access_granted', eventVersion: 1, occurredAt: startsAt.toISOString(),
        actor: { type: 'PLATFORM', id: input.actorId }, aggregate: { type: 'PilotAccessGrant', id: created.id },
        organizationId: input.organizationId, correlationId: context.correlationId,
        ...(context.requestId ? { requestId: context.requestId } : {}),
        dataClassification: 'RESTRICTED', purpose: 'pilot-access-provisioning',
        payload: { productCode: PRODUCT_CODE, planCode: PILOT_PLAN_CODE, durationDays: PILOT_DURATION_DAYS, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), pilotSubscriptionId: pilotSubscription.id, fallbackSubscriptionId: fallbackSubscription.id },
      }));
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

    return this.present(grant, new Date());
  }

  async get(organizationId: string): Promise<Record<string, unknown>> {
    const grant = await this.prisma.pilotAccessGrant.findUnique({ where: { organizationId_productCode: { organizationId, productCode: PRODUCT_CODE } } });
    if (!grant) throw new NotFoundException('Pilot grant not found');
    return this.present(grant, new Date());
  }

  async revoke(input: PilotAccessCommand): Promise<Record<string, unknown>> {
    const reason = input.reason.trim();
    if (!reason || reason.length > 500) throw new BadRequestException('A reason of 1 to 500 characters is required');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{15,199}$/.test(input.idempotencyKey)) throw new BadRequestException('A valid Idempotency-Key is required');
    const context = currentEventContext() ?? createRequestContext();
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockOrganization(tx, input.organizationId);
      const grant = await tx.pilotAccessGrant.findUnique({ where: { organizationId_productCode: { organizationId: input.organizationId, productCode: PRODUCT_CODE } } });
      if (!grant) throw new NotFoundException('Pilot grant not found');
      if (grant.status === 'REVOKED') return grant;

      const now = new Date();
      if (grant.endsAt <= now) throw new ConflictException('The 90-day pilot period has already ended');
      await this.subscriptions.transitionInTransaction(tx, grant.pilotSubscriptionId, PRODUCT_CODE, 'CANCELED', now, reason, context);
      await this.subscriptions.transitionInTransaction(tx, grant.fallbackSubscriptionId, PRODUCT_CODE, 'CANCELED', now, 'Scheduled Connect fallback canceled because pilot access was revoked early', context);
      const fallbackPlan = await tx.subscription.findUniqueOrThrow({ where: { id: grant.fallbackSubscriptionId }, select: { planVersionId: true } });
      await this.subscriptions.createInTransaction(tx, { organizationId: input.organizationId, planVersionId: fallbackPlan.planVersionId, startsAt: now, status: 'ACTIVE' }, context);

      const revoked = await tx.pilotAccessGrant.update({ where: { id: grant.id }, data: { status: 'REVOKED', revokedAt: now } });
      await tx.auditEvent.create({ data: {
        id: randomUUID(), action: 'PILOT_ACCESS_REVOKED', actorUserId: input.actorId,
        organizationId: input.organizationId, targetType: 'PilotAccessGrant', targetId: grant.id,
        requestId: context.requestId ?? null, correlationId: context.correlationId,
        metadataJson: { productCode: PRODUCT_CODE, effectiveAt: now.toISOString(), reason },
      } });
      await this.outbox.enqueue(tx, createDomainEvent({
        eventType: 'pilot.access_revoked', eventVersion: 1, occurredAt: now.toISOString(),
        actor: { type: 'PLATFORM', id: input.actorId }, aggregate: { type: 'PilotAccessGrant', id: grant.id },
        organizationId: input.organizationId, correlationId: context.correlationId,
        ...(context.requestId ? { requestId: context.requestId } : {}),
        dataClassification: 'RESTRICTED', purpose: 'pilot-access-provisioning',
        payload: { productCode: PRODUCT_CODE, effectiveAt: now.toISOString() },
      }));
      return revoked;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    return this.present(result, new Date());
  }

  private async lockOrganization(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "organizations" WHERE "id" = ${organizationId}::uuid FOR UPDATE`);
    if (!rows.length) throw new NotFoundException('Organization not found');
  }

  private present(grant: { id: string; status: 'GRANTED' | 'REVOKED'; startsAt: Date; endsAt: Date; createdAt: Date; revokedAt: Date | null }, at: Date): Record<string, unknown> {
    const state = grant.status === 'REVOKED' ? 'REVOKED' : grant.endsAt <= at ? 'ENDED' : grant.startsAt > at ? 'SCHEDULED' : 'ACTIVE';
    return { id: grant.id, productCode: PRODUCT_CODE, planCode: PILOT_PLAN_CODE, status: grant.status, state, startsAt: grant.startsAt.toISOString(), endsAt: grant.endsAt.toISOString(), durationDays: PILOT_DURATION_DAYS, fallbackPlanCode: FALLBACK_PLAN_CODE, billing: 'NOT_CREATED', autoConversion: false, createdAt: grant.createdAt.toISOString(), revokedAt: grant.revokedAt?.toISOString() ?? null };
  }
}
