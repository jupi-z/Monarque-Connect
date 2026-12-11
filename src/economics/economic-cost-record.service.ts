import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EconomicCostAllocationScope, EconomicCostCategory, EconomicCostStatus, Prisma, type EconomicCostRecord } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { EconomicCostRecordsQuery, RecordEconomicCostDto, ReviewEconomicCostDto } from './economic-cost.dto.js';

const MAX_PERIOD_MS = 366 * 24 * 60 * 60 * 1000;

@Injectable()
export class EconomicCostRecordService {
  constructor(private readonly prisma: PrismaService, private readonly outbox: PrismaOutboxWriter) {}

  async summary(fromText: string, toText: string) {
    this.validatePeriod(fromText, toText);
    const from = new Date(fromText);
    const to = new Date(toText);
    const containedPeriod = { periodStart: { gte: from }, periodEnd: { lte: to } };
    const intersectingPeriod: Prisma.EconomicCostRecordWhereInput = {
      periodStart: { lt: to },
      periodEnd: { gt: from },
    };
    const [verifiedGroups, pendingReviewRecordCount, rejectedRecordCount, intersectingRecordCount, fullyContainedRecordCount,
      pendingAllocationCount, rejectedAllocationCount] = await Promise.all([
      this.prisma.economicCostRecord.groupBy({
        by: ['allocationScope', 'costCategory', 'currency'],
        where: { ...containedPeriod, status: EconomicCostStatus.VERIFIED, allocationScope: { not: EconomicCostAllocationScope.SHARED_UNALLOCATED } },
        _count: { _all: true },
        _sum: { amount: true },
        orderBy: [{ allocationScope: 'asc' }, { costCategory: 'asc' }, { currency: 'asc' }],
      }),
      this.prisma.economicCostRecord.count({ where: { ...containedPeriod, status: EconomicCostStatus.PENDING_REVIEW } }),
      this.prisma.economicCostRecord.count({ where: { ...containedPeriod, status: EconomicCostStatus.REJECTED } }),
      this.prisma.economicCostRecord.count({ where: intersectingPeriod }),
      this.prisma.economicCostRecord.count({ where: containedPeriod }),
      this.prisma.economicCostAllocation.count({ where: { status: 'PENDING_REVIEW', sourceCostRecord: { status: 'VERIFIED', periodStart: { gte: from }, periodEnd: { lte: to } } } }),
      this.prisma.economicCostAllocation.count({ where: { status: 'REJECTED', sourceCostRecord: { status: 'VERIFIED', periodStart: { gte: from }, periodEnd: { lte: to } } } }),
    ]);

    const sharedResiduals = await this.prisma.$queryRaw<Array<{
      costCategory: string; currency: string; amount: Prisma.Decimal; recordCount: number;
    }>>`
      SELECT source."cost_category" AS "costCategory", BTRIM(source."currency") AS "currency",
             SUM(source."amount" - COALESCE(allocated."amount", 0)) AS "amount",
             COUNT(*) FILTER (WHERE source."amount" - COALESCE(allocated."amount", 0) <> 0)::int AS "recordCount"
      FROM "economic_cost_records" source
      LEFT JOIN LATERAL (
        SELECT SUM(allocation."amount") AS "amount"
        FROM "economic_cost_allocations" allocation
        WHERE allocation."source_cost_record_id" = source."id"
          AND allocation."status" = 'VERIFIED'
      ) allocated ON TRUE
      WHERE source."allocation_scope" = 'SHARED_UNALLOCATED'
        AND source."status" = 'VERIFIED'
        AND source."period_start" >= ${from}
        AND source."period_end" <= ${to}
      GROUP BY source."cost_category", BTRIM(source."currency")
      HAVING SUM(source."amount" - COALESCE(allocated."amount", 0)) <> 0
      ORDER BY source."cost_category", BTRIM(source."currency")
    `;
    const sharedAllocations = await this.prisma.$queryRaw<Array<{
      organizationId: string; productCode: string; costCategory: string; currency: string; amount: Prisma.Decimal; recordCount: number;
    }>>`
      SELECT allocation."organization_id" AS "organizationId", allocation."product_code" AS "productCode",
             source."cost_category" AS "costCategory", BTRIM(source."currency") AS "currency",
             SUM(allocation."amount") AS "amount", COUNT(*)::int AS "recordCount"
      FROM "economic_cost_allocations" allocation
      JOIN "economic_cost_records" source ON source."id" = allocation."source_cost_record_id"
      WHERE allocation."status" = 'VERIFIED'
        AND source."status" = 'VERIFIED'
        AND source."allocation_scope" = 'SHARED_UNALLOCATED'
        AND source."period_start" >= ${from}
        AND source."period_end" <= ${to}
      GROUP BY allocation."organization_id", allocation."product_code", source."cost_category", BTRIM(source."currency")
      ORDER BY allocation."organization_id", allocation."product_code", source."cost_category", BTRIM(source."currency")
    `;

    return {
      schemaVersion: 3,
      measuredAt: new Date().toISOString(),
      period: { from: from.toISOString(), toExclusive: to.toISOString() },
      coverage: 'MANUALLY_ENTERED_EVIDENCE_ONLY',
      verifiedCostsByScopeAndCurrency: [
        ...verifiedGroups.map((group) => ({
        allocationScope: group.allocationScope,
        costCategory: group.costCategory,
        currency: group.currency.trim(),
        amount: (group._sum.amount ?? new Prisma.Decimal(0)).toFixed(6),
        recordCount: group._count._all,
        })),
        ...sharedResiduals.map((group) => ({
          allocationScope: EconomicCostAllocationScope.SHARED_UNALLOCATED,
          costCategory: group.costCategory,
          currency: group.currency,
          amount: group.amount.toFixed(6),
          recordCount: group.recordCount,
        })),
      ].sort((left, right) => left.allocationScope.localeCompare(right.allocationScope)
        || left.costCategory.localeCompare(right.costCategory) || left.currency.localeCompare(right.currency)),
      verifiedSharedCostAllocationsByOrganizationProduct: sharedAllocations.map((group) => ({
        organizationId: group.organizationId, productCode: group.productCode,
        costCategory: group.costCategory, currency: group.currency,
        amount: group.amount.toFixed(6), recordCount: group.recordCount,
      })),
      pendingReviewRecordCount,
      rejectedRecordCount,
      pendingAllocationCount,
      rejectedAllocationCount,
      excludedPartialPeriodRecordCount: intersectingRecordCount - fullyContainedRecordCount,
      contributionMargin: {
        status: 'NOT_MEASURED',
        reason: 'Provider billing evidence is manually entered and may be incomplete; revenue and complete variable costs are not both measured.',
      },
    };
  }

  async record(principal: AuthPrincipal, input: RecordEconomicCostDto, rawIdempotencyKey?: string) {
    const idempotencyKey = this.requireIdempotencyKey(rawIdempotencyKey);
    this.rejectControlCharacters(input.evidenceReference, 'Evidence reference');
    this.validatePeriod(input.periodStart, input.periodEnd);
    const scope = input.allocationScope as EconomicCostAllocationScope;
    const direct = scope === EconomicCostAllocationScope.DIRECT_ORG_PRODUCT;
    if (direct !== Boolean(input.organizationId && input.productCode) || (!direct && (input.organizationId || input.productCode))) {
      throw new BadRequestException('Direct costs require both organizationId and productCode; shared or overhead costs must remain unattributed.');
    }
    const amount = new Prisma.Decimal(input.amount);
    if (amount.isZero()) throw new BadRequestException('Cost amount must not be zero. Use a signed amount for a documented provider credit.');

    const context = currentEventContext() ?? createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const priorByKey = await tx.economicCostRecord.findUnique({ where: { createdByUserId_idempotencyKey: { createdByUserId: principal.userId, idempotencyKey } } });
        if (priorByKey) {
          if (this.matches(priorByKey, input, amount, scope)) return this.serialize(priorByKey);
          throw new ConflictException('Idempotency-Key was already used for different cost record data.');
        }
        const priorBySource = await tx.economicCostRecord.findUnique({ where: { providerCode_sourceKeySha256: { providerCode: input.providerCode, sourceKeySha256: input.sourceKeySha256 } } });
        if (priorBySource) {
          if (this.matches(priorBySource, input, amount, scope)) return this.serialize(priorBySource);
          throw new ConflictException('This provider source line has already been recorded with different values.');
        }
        if (input.organizationId && !await tx.organization.findUnique({ where: { id: input.organizationId }, select: { id: true } })) {
          throw new NotFoundException('Organization not found');
        }
        if (input.productCode && !await tx.productCatalog.findUnique({ where: { code: input.productCode }, select: { code: true } })) {
          throw new BadRequestException('Unknown product code');
        }
        const record = await tx.economicCostRecord.create({
          data: {
            id: randomUUID(), providerCode: input.providerCode, sourceKeySha256: input.sourceKeySha256,
            periodStart: new Date(input.periodStart), periodEnd: new Date(input.periodEnd), amount,
            currency: input.currency, allocationScope: scope, costCategory: input.costCategory ?? EconomicCostCategory.UNSPECIFIED,
            organizationId: input.organizationId ?? null,
            productCode: input.productCode ?? null, evidenceSha256: input.evidenceSha256,
            evidenceReference: input.evidenceReference.trim(), idempotencyKey, status: EconomicCostStatus.PENDING_REVIEW,
            createdByUserId: principal.userId,
          },
        });
        await tx.auditEvent.create({ data: {
          id: randomUUID(), action: 'ECONOMIC_COST_RECORDED', actorUserId: principal.userId,
          organizationId: record.organizationId, targetType: 'EconomicCostRecord', targetId: record.id,
          requestId: context.requestId ?? null, correlationId: context.correlationId,
          metadataJson: { providerCode: record.providerCode, sourceKeySha256: record.sourceKeySha256, currency: record.currency, allocationScope: record.allocationScope, costCategory: record.costCategory, status: record.status },
        } });
        await this.outbox.enqueue(tx, createDomainEvent({
          eventType: 'economics.cost_recorded', eventVersion: 1, occurredAt: new Date().toISOString(),
          actor: { type: 'PLATFORM', id: principal.userId }, aggregate: { type: 'EconomicCostRecord', id: record.id },
          ...(record.organizationId ? { organizationId: record.organizationId } : {}),
          correlationId: context.correlationId, ...(context.requestId ? { requestId: context.requestId } : {}),
          dataClassification: 'CONFIDENTIAL', purpose: 'economic-cost-evidence',
          payload: { providerCode: record.providerCode, sourceKeySha256: record.sourceKeySha256, currency: record.currency, allocationScope: record.allocationScope, costCategory: record.costCategory, status: record.status },
        }));
        return this.serialize(record);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          const [existingByKey, existingBySource] = await Promise.all([
            this.prisma.economicCostRecord.findUnique({ where: { createdByUserId_idempotencyKey: { createdByUserId: principal.userId, idempotencyKey } } }),
            this.prisma.economicCostRecord.findUnique({ where: { providerCode_sourceKeySha256: { providerCode: input.providerCode, sourceKeySha256: input.sourceKeySha256 } } }),
          ]);
          const existing = existingByKey ?? existingBySource;
          if (existing && this.matches(existing, input, amount, scope)) return this.serialize(existing);
          throw new ConflictException('Idempotency-Key or provider source line was already used for different values.');
        }
        if (error.code === 'P2034') throw new ConflictException('The cost record changed concurrently. Refresh and retry.');
      }
      throw error;
    }
  }

  async review(principal: AuthPrincipal, id: string, input: ReviewEconomicCostDto, rawIdempotencyKey?: string) {
    const idempotencyKey = this.requireIdempotencyKey(rawIdempotencyKey);
    if (input.reason.trim().length < 5) throw new BadRequestException('A review reason of at least five characters is required.');
    this.rejectControlCharacters(input.reason, 'Review reason');
    const context = currentEventContext() ?? createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
      const existing = await tx.economicCostRecord.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Economic cost record not found');
      if (existing.status !== EconomicCostStatus.PENDING_REVIEW) {
        if (existing.reviewedByUserId === principal.userId && existing.reviewIdempotencyKey === idempotencyKey && existing.status === input.decision && existing.reviewReason === input.reason.trim()) return this.serialize(existing);
        throw new ConflictException('Only pending cost records can be reviewed; an exact replay must use the original key and decision.');
      }
      if (existing.createdByUserId === principal.userId) throw new ConflictException('A different platform administrator must review this cost record.');

      const status = input.decision as EconomicCostStatus;
      const updated = await tx.economicCostRecord.updateMany({
        where: { id, status: EconomicCostStatus.PENDING_REVIEW, createdByUserId: { not: principal.userId } },
        data: { status, reviewedByUserId: principal.userId, reviewIdempotencyKey: idempotencyKey, reviewedAt: new Date(), reviewReason: input.reason.trim() },
      });
      if (updated.count !== 1) {
        const raced = await tx.economicCostRecord.findUnique({ where: { id } });
        if (raced?.reviewedByUserId === principal.userId && raced.reviewIdempotencyKey === idempotencyKey && raced.status === status && raced.reviewReason === input.reason.trim()) return this.serialize(raced);
        throw new ConflictException('This cost record was reviewed concurrently. Refresh and retry.');
      }
      const record = await tx.economicCostRecord.findUniqueOrThrow({ where: { id } });
      const action = status === EconomicCostStatus.VERIFIED ? 'ECONOMIC_COST_VERIFIED' : 'ECONOMIC_COST_REJECTED';
      const eventType = status === EconomicCostStatus.VERIFIED ? 'economics.cost_verified' : 'economics.cost_rejected';
      const payload = { status: record.status, currency: record.currency, allocationScope: record.allocationScope, sourceKeySha256: record.sourceKeySha256 };
      await tx.auditEvent.create({ data: {
        id: randomUUID(), action, actorUserId: principal.userId, organizationId: record.organizationId,
        targetType: 'EconomicCostRecord', targetId: record.id, requestId: context.requestId ?? null,
        correlationId: context.correlationId, metadataJson: { ...payload, reason: input.reason.trim() },
      } });
      await this.outbox.enqueue(tx, createDomainEvent({
        eventType, eventVersion: 1, occurredAt: new Date().toISOString(),
        actor: { type: 'PLATFORM', id: principal.userId }, aggregate: { type: 'EconomicCostRecord', id: record.id },
        ...(record.organizationId ? { organizationId: record.organizationId } : {}),
        correlationId: context.correlationId, ...(context.requestId ? { requestId: context.requestId } : {}),
        dataClassification: 'CONFIDENTIAL', purpose: 'economic-cost-evidence', payload,
      }));
        return this.serialize(record);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Idempotency-Key was already used for a different cost review.');
      }
      throw error;
    }
  }

  async list(query: EconomicCostRecordsQuery) {
    if ((query.from && !query.to) || (!query.from && query.to)) throw new BadRequestException('from and to must be supplied together.');
    const where: Prisma.EconomicCostRecordWhereInput = {};
    if (query.from && query.to) {
      this.validatePeriod(query.from, query.to);
      where.periodStart = { gte: new Date(query.from) };
      where.periodEnd = { lte: new Date(query.to) };
    }
    if (query.status) where.status = query.status;
    const limit = query.limit ?? 100;
    const records = await this.prisma.economicCostRecord.findMany({
      where,
      ...(query.after ? { cursor: { id: query.after }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = records.length > limit;
    const page = hasMore ? records.slice(0, limit) : records;
    return { records: page.map((record) => this.serialize(record)), limit, nextCursor: hasMore ? page.at(-1)?.id ?? null : null };
  }

  private validatePeriod(startText: string, endText: string): void {
    const start = new Date(startText);
    const end = new Date(endText);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start >= end || end.getTime() - start.getTime() > MAX_PERIOD_MS) {
      throw new BadRequestException('Cost period must be a valid UTC interval of at most 366 days.');
    }
  }

  private requireIdempotencyKey(value?: string): string {
    if (!value?.trim() || value.length > 200) throw new BadRequestException('Idempotency-Key is required and invalid.');
    this.rejectControlCharacters(value, 'Idempotency-Key');
    return value.trim();
  }

  private rejectControlCharacters(value: string, label: string): void {
    if ([...value].some((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint !== undefined && (codePoint < 0x20 || codePoint === 0x7f);
    })) throw new BadRequestException(`${label} must not contain control characters.`);
  }

  private matches(existing: EconomicCostRecord, input: RecordEconomicCostDto, amount: Prisma.Decimal, scope: EconomicCostAllocationScope): boolean {
    return existing.providerCode === input.providerCode
      && existing.sourceKeySha256 === input.sourceKeySha256
      && existing.periodStart.getTime() === new Date(input.periodStart).getTime()
      && existing.periodEnd.getTime() === new Date(input.periodEnd).getTime()
      && existing.amount.equals(amount)
      && existing.currency.trim() === input.currency
      && existing.allocationScope === scope
      && existing.costCategory === (input.costCategory ?? EconomicCostCategory.UNSPECIFIED)
      && existing.organizationId === (input.organizationId ?? null)
      && existing.productCode === (input.productCode ?? null)
      && existing.evidenceSha256 === input.evidenceSha256
      && existing.evidenceReference === input.evidenceReference.trim();
  }

  private serialize(record: EconomicCostRecord) {
    return {
      id: record.id, providerCode: record.providerCode, sourceKeySha256: record.sourceKeySha256,
      periodStart: record.periodStart.toISOString(), periodEnd: record.periodEnd.toISOString(),
      amount: record.amount.toFixed(6), currency: record.currency.trim(), allocationScope: record.allocationScope,
      costCategory: record.costCategory,
      organizationId: record.organizationId, productCode: record.productCode, evidenceSha256: record.evidenceSha256,
      evidenceReference: record.evidenceReference, idempotencyKey: record.idempotencyKey, status: record.status, createdByUserId: record.createdByUserId,
      reviewedByUserId: record.reviewedByUserId, reviewIdempotencyKey: record.reviewIdempotencyKey, reviewReason: record.reviewReason,
      reviewedAt: record.reviewedAt?.toISOString() ?? null, createdAt: record.createdAt.toISOString(),
    };
  }
}
