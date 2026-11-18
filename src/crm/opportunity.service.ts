import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type AuditAction, type OpportunityStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import type { CreateOpportunityDto, OpportunityListQuery, TransitionOpportunityDto } from './opportunity.dto.js';

type OpportunityCursor = { createdAt: string; id: string };

@Injectable()
export class OpportunityService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: AuthorizationService, private readonly outbox: PrismaOutboxWriter) {}

  async list(principal: AuthPrincipal, organizationId: string, query: OpportunityListQuery): Promise<unknown> {
    const context = await this.authorization.requireModule(principal, organizationId, 'CRM', 'crm:read');
    if (query.establishmentId) await this.authorization.assertEstablishment(context, query.establishmentId);
    const establishmentIds = query.establishmentId ? [query.establishmentId] : context.scopeMode === 'SELECTED_ESTABLISHMENTS' ? Array.from(context.establishmentIds) : undefined;
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? this.decodeCursor(query.cursor) : undefined;
    const rows = await this.prisma.opportunity.findMany({
      where: { organizationId, active: true, ...(establishmentIds ? { establishmentId: { in: establishmentIds } } : {}), ...(query.status ? { status: query.status } : {}), ...(cursor ? { OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: this.select,
    });
    const items = rows.slice(0, limit).map((opportunity) => this.serialize(opportunity));
    const next = rows.length > limit ? rows[limit - 1] : undefined;
    return { items, nextCursor: next ? this.encodeCursor({ createdAt: next.createdAt.toISOString(), id: next.id }) : null };
  }

  async create(principal: AuthPrincipal, organizationId: string, input: CreateOpportunityDto, rawKey?: string): Promise<unknown> {
    const context = await this.authorization.requireModule(principal, organizationId, 'CRM', 'crm:write');
    const key = this.requireKey(rawKey);
    await this.authorization.assertEstablishment(context, input.establishmentId);
    const normalized = {
      establishmentId: input.establishmentId,
      ...(input.partyId ? { partyId: input.partyId } : {}),
      ...(input.networkInquiryId ? { networkInquiryId: input.networkInquiryId } : {}),
      name: input.name.trim(),
      ...(input.expectedValue !== undefined ? { expectedValue: input.expectedValue } : {}),
      ...(input.currency ? { currency: input.currency } : {}),
    };
    const payloadHash = this.hash({ operation: 'CRM_OPPORTUNITY_CREATE', input: normalized });
    if (input.partyId) {
      const party = await this.prisma.businessParty.findFirst({ where: { id: input.partyId, organizationId, active: true }, select: { id: true } });
      if (!party) throw new NotFoundException('Business party not found');
    }
    if (input.expectedValue !== undefined && !/^\d+(?:\.\d{1,4})?$/.test(input.expectedValue)) throw new BadRequestException('Expected value is invalid');
    if (input.expectedValue !== undefined && !input.currency) throw new BadRequestException('Currency is required with expected value');
    const id = randomUUID();
    const eventContext = currentEventContext();
    const event = eventContext?.requestId ? { requestId: eventContext.requestId, correlationId: eventContext.correlationId } : createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const replay = await this.findCommand(tx, organizationId, principal.userId, 'CRM_OPPORTUNITY_CREATE', key, payloadHash);
        if (replay) return this.getForResponse(tx, organizationId, replay.resourceId);
        const opportunity = await tx.opportunity.create({ data: { id, organizationId, establishmentId: normalized.establishmentId, ...(normalized.partyId ? { partyId: normalized.partyId } : {}), ...(normalized.networkInquiryId ? { networkInquiryId: normalized.networkInquiryId } : {}), source: normalized.networkInquiryId ? 'NETWORK_INQUIRY' : 'DIRECT', name: normalized.name, ...(normalized.expectedValue !== undefined ? { expectedValue: normalized.expectedValue } : {}), ...(normalized.currency ? { currency: normalized.currency } : {}) }, select: this.select });
        await this.createCommand(tx, { organizationId, actorUserId: principal.userId, operation: 'CRM_OPPORTUNITY_CREATE', key, payloadHash, resourceId: id, establishmentId: opportunity.establishmentId });
        await this.recordMutation(tx, 'OPPORTUNITY_CREATED', 'crm.opportunity.created', principal, organizationId, input.establishmentId, id, event, { status: opportunity.status, source: opportunity.source });
        return this.serialize(opportunity);
      });
    } catch (error) {
      if (this.isUnique(error)) return this.replay(principal, organizationId, 'CRM_OPPORTUNITY_CREATE', key, payloadHash);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new ConflictException('Opportunity establishment is invalid');
      throw error;
    }
  }

  async transition(principal: AuthPrincipal, organizationId: string, opportunityId: string, input: TransitionOpportunityDto, rawKey?: string): Promise<unknown> {
    const context = await this.authorization.requireModule(principal, organizationId, 'CRM', 'crm:write');
    const key = this.requireKey(rawKey);
    const payloadHash = this.hash({ operation: 'CRM_OPPORTUNITY_STATUS', opportunityId, status: input.status });
    const current = await this.prisma.opportunity.findFirst({ where: { id: opportunityId, organizationId }, select: { status: true, establishmentId: true } });
    if (!current) throw new NotFoundException();
    await this.authorization.assertEstablishment(context, current.establishmentId);
    const eventContext = currentEventContext();
    const event = eventContext?.requestId ? { requestId: eventContext.requestId, correlationId: eventContext.correlationId } : createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const replay = await this.findCommand(tx, organizationId, principal.userId, 'CRM_OPPORTUNITY_STATUS', key, payloadHash);
        if (replay) return this.getForResponse(tx, organizationId, replay.resourceId);
        const latest = await tx.opportunity.findFirst({ where: { id: opportunityId, organizationId }, select: this.select });
        if (!latest) throw new NotFoundException();
        if (latest.status === input.status) {
          await this.createCommand(tx, { organizationId, actorUserId: principal.userId, operation: 'CRM_OPPORTUNITY_STATUS', key, payloadHash, resourceId: opportunityId, establishmentId: latest.establishmentId });
          return this.serialize(latest);
        }
        if (latest.status !== 'OPEN') throw new ConflictException(`Opportunity cannot transition from ${latest.status} to ${input.status}`);
        const changed = await tx.opportunity.updateMany({ where: { id: opportunityId, organizationId, status: latest.status }, data: { status: input.status } });
        if (changed.count === 0) throw new ConflictException('Opportunity was changed concurrently');
        const opportunity = await tx.opportunity.findFirstOrThrow({ where: { id: opportunityId, organizationId }, select: this.select });
        await this.createCommand(tx, { organizationId, actorUserId: principal.userId, operation: 'CRM_OPPORTUNITY_STATUS', key, payloadHash, resourceId: opportunityId, establishmentId: opportunity.establishmentId });
        await this.recordMutation(tx, 'OPPORTUNITY_STATUS_CHANGED', 'crm.opportunity.status_changed', principal, organizationId, opportunity.establishmentId, opportunityId, event, { previousStatus: latest.status, status: opportunity.status });
        return this.serialize(opportunity);
      });
    } catch (error) {
      if (this.isUnique(error)) return this.replay(principal, organizationId, 'CRM_OPPORTUNITY_STATUS', key, payloadHash);
      throw error;
    }
  }

  private async recordMutation(tx: Prisma.TransactionClient, action: AuditAction, eventType: string, principal: AuthPrincipal, organizationId: string, establishmentId: string, opportunityId: string, context: { requestId: string; correlationId: string }, payload: Record<string, unknown>): Promise<void> {
    await tx.auditEvent.create({ data: { id: randomUUID(), action, actorUserId: principal.userId, organizationId, establishmentId, targetType: 'Opportunity', targetId: opportunityId, requestId: context.requestId, correlationId: context.correlationId, metadataJson: payload as Prisma.InputJsonValue } });
    await this.outbox.enqueue(tx, createDomainEvent({ eventType, eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Opportunity', id: opportunityId }, organizationId, establishmentId, correlationId: context.correlationId, requestId: context.requestId, dataClassification: 'CONFIDENTIAL', purpose: 'crm-opportunity', payload }));
  }

  private async getForResponse(client: PrismaService | Prisma.TransactionClient, organizationId: string, opportunityId: string): Promise<unknown> {
    const opportunity = await client.opportunity.findFirst({ where: { id: opportunityId, organizationId }, select: this.select });
    if (!opportunity) throw new NotFoundException();
    return this.serialize(opportunity);
  }

  private readonly select = { id: true, organizationId: true, establishmentId: true, partyId: true, networkInquiryId: true, status: true, source: true, name: true, expectedValue: true, currency: true, active: true, createdAt: true, updatedAt: true } as const;

  private serialize(opportunity: { id: string; organizationId: string; establishmentId: string; partyId: string | null; networkInquiryId: string | null; status: OpportunityStatus; source: string; name: string; expectedValue: Prisma.Decimal | null; currency: string | null; active: boolean; createdAt: Date; updatedAt: Date }): unknown {
    return { ...opportunity, expectedValue: opportunity.expectedValue?.toString() ?? null, createdAt: opportunity.createdAt.toISOString(), updatedAt: opportunity.updatedAt.toISOString() };
  }

  private async findCommand(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, operation: string, key: string, payloadHash: string): Promise<{ resourceId: string } | null> {
    const command = await tx.phase8IdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId, operation, key } }, select: { resourceId: true, payloadHash: true } });
    if (!command) return null;
    if (command.payloadHash !== payloadHash) throw new ConflictException('Idempotency-Key was already used with a different command');
    return command;
  }

  private async createCommand(tx: Prisma.TransactionClient, input: { organizationId: string; actorUserId: string; operation: string; key: string; payloadHash: string; resourceId: string; establishmentId: string }): Promise<void> {
    await tx.phase8IdempotencyKey.create({ data: { id: randomUUID(), resourceType: 'Opportunity', ...input } });
  }

  private async replay(principal: AuthPrincipal, organizationId: string, operation: string, key: string, payloadHash: string): Promise<unknown> {
    const command = await this.prisma.phase8IdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId: principal.userId, operation, key } }, select: { resourceId: true, payloadHash: true } });
    if (!command || command.payloadHash !== payloadHash) throw new ConflictException('Idempotency-Key could not be replayed');
    return this.getForResponse(this.prisma, organizationId, command.resourceId);
  }

  private requireKey(value?: string): string {
    const key = value?.trim();
    if (!key || key.length < 16 || key.length > 200 || /[\r\n]/.test(value ?? '')) throw new BadRequestException('Idempotency-Key is required and invalid');
    return key;
  }

  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

  private isUnique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'; }

  private encodeCursor(cursor: OpportunityCursor): string { return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url'); }

  private decodeCursor(value: string): OpportunityCursor {
    try {
      const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<OpportunityCursor>;
      if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string' || Number.isNaN(Date.parse(parsed.createdAt))) throw new Error('invalid');
      return { createdAt: parsed.createdAt, id: parsed.id };
    } catch {
      throw new BadRequestException('Cursor is invalid');
    }
  }
}
