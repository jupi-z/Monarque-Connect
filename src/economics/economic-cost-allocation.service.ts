import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EconomicCostAllocationStatus, EconomicCostAllocationScope, EconomicCostStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { EconomicCostAllocationsQuery, RecordEconomicCostAllocationDto, ReviewEconomicCostDto } from './economic-cost.dto.js';

type AllocationWithSource = Prisma.EconomicCostAllocationGetPayload<{
  include: { sourceCostRecord: { select: { currency: true; costCategory: true; periodStart: true; periodEnd: true } } };
}>;

@Injectable()
export class EconomicCostAllocationService {
  constructor(private readonly prisma: PrismaService, private readonly outbox: PrismaOutboxWriter) {}

  async create(principal: AuthPrincipal, sourceCostRecordId: string, input: RecordEconomicCostAllocationDto, rawIdempotencyKey?: string) {
    const idempotencyKey = this.requireIdempotencyKey(rawIdempotencyKey);
    const amount = new Prisma.Decimal(input.amount);
    const rationale = input.rationale.trim();
    if (amount.lte(0)) throw new BadRequestException('Allocation amount must be greater than zero.');
    if (rationale.length < 10) throw new BadRequestException('Allocation rationale must contain at least ten characters.');
    this.rejectControlCharacters(rationale, 'Allocation rationale');
    const context = currentEventContext() ?? createRequestContext();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const prior = await tx.economicCostAllocation.findUnique({
          where: { createdByUserId_idempotencyKey: { createdByUserId: principal.userId, idempotencyKey } },
          include: { sourceCostRecord: { select: { currency: true, costCategory: true, periodStart: true, periodEnd: true } } },
        });
        if (prior) {
          if (this.matches(prior, sourceCostRecordId, input, amount, rationale)) return this.serialize(prior);
          throw new ConflictException('Idempotency-Key was already used for different cost allocation data.');
        }

        await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "economic_cost_records" WHERE "id" = ${sourceCostRecordId}::uuid FOR UPDATE`;
        const source = await tx.economicCostRecord.findUnique({ where: { id: sourceCostRecordId } });
        if (!source) throw new NotFoundException('Economic cost source record not found');
        if (source.allocationScope !== EconomicCostAllocationScope.SHARED_UNALLOCATED
          || source.status !== EconomicCostStatus.VERIFIED || source.amount.lte(0)) {
          throw new ConflictException('Only positive, independently verified shared cost records can be allocated.');
        }
        if (!await tx.organization.findUnique({ where: { id: input.organizationId }, select: { id: true } })) {
          throw new NotFoundException('Organization not found');
        }
        if (!await tx.productCatalog.findUnique({ where: { code: input.productCode }, select: { code: true } })) {
          throw new BadRequestException('Unknown product code');
        }
        const reserved = await tx.economicCostAllocation.aggregate({
          where: { sourceCostRecordId, status: { in: [EconomicCostAllocationStatus.PENDING_REVIEW, EconomicCostAllocationStatus.VERIFIED] } },
          _sum: { amount: true },
        });
        if ((reserved._sum.amount ?? new Prisma.Decimal(0)).plus(amount).gt(source.amount)) {
          throw new ConflictException('Pending and verified allocations cannot exceed the verified shared cost amount.');
        }

        const allocation = await tx.economicCostAllocation.create({
          data: {
            id: randomUUID(), sourceCostRecordId, organizationId: input.organizationId,
            productCode: input.productCode, amount, rationale, idempotencyKey,
            status: EconomicCostAllocationStatus.PENDING_REVIEW, createdByUserId: principal.userId,
          },
          include: { sourceCostRecord: { select: { currency: true, costCategory: true, periodStart: true, periodEnd: true } } },
        });
        await tx.auditEvent.create({ data: {
          id: randomUUID(), action: 'ECONOMIC_COST_ALLOCATION_RECORDED', actorUserId: principal.userId,
          organizationId: allocation.organizationId, targetType: 'EconomicCostAllocation', targetId: allocation.id,
          requestId: context.requestId ?? null, correlationId: context.correlationId,
          metadataJson: { sourceCostRecordId, productCode: allocation.productCode, amount: allocation.amount.toFixed(6), currency: allocation.sourceCostRecord.currency.trim(), status: allocation.status },
        } });
        await this.outbox.enqueue(tx, createDomainEvent({
          eventType: 'economics.cost_allocation_recorded', eventVersion: 1, occurredAt: new Date().toISOString(),
          actor: { type: 'PLATFORM', id: principal.userId }, aggregate: { type: 'EconomicCostAllocation', id: allocation.id },
          organizationId: allocation.organizationId, correlationId: context.correlationId,
          ...(context.requestId ? { requestId: context.requestId } : {}),
          dataClassification: 'CONFIDENTIAL', purpose: 'economic-cost-allocation',
          payload: { sourceCostRecordId, productCode: allocation.productCode, status: allocation.status },
        }));
        return this.serialize(allocation);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          const prior = await this.prisma.economicCostAllocation.findUnique({
            where: { createdByUserId_idempotencyKey: { createdByUserId: principal.userId, idempotencyKey } },
            include: { sourceCostRecord: { select: { currency: true, costCategory: true, periodStart: true, periodEnd: true } } },
          });
          if (prior && this.matches(prior, sourceCostRecordId, input, amount, rationale)) return this.serialize(prior);
          throw new ConflictException('Idempotency-Key was already used for different cost allocation data.');
        }
        if (error.code === 'P2004' || error.code === 'P2034') {
          throw new ConflictException('The shared cost allocation would exceed the verified source amount or changed concurrently. Refresh and retry.');
        }
      }
      throw error;
    }
  }

  async review(principal: AuthPrincipal, id: string, input: ReviewEconomicCostDto, rawIdempotencyKey?: string) {
    const idempotencyKey = this.requireIdempotencyKey(rawIdempotencyKey);
    const reason = input.reason.trim();
    if (reason.length < 5) throw new BadRequestException('A review reason of at least five characters is required.');
    this.rejectControlCharacters(reason, 'Review reason');
    const context = currentEventContext() ?? createRequestContext();

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "economic_cost_allocations" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const existing = await tx.economicCostAllocation.findUnique({
          where: { id }, include: { sourceCostRecord: { select: { currency: true, costCategory: true, periodStart: true, periodEnd: true } } },
        });
        if (!existing) throw new NotFoundException('Economic cost allocation not found');
        if (existing.status !== EconomicCostAllocationStatus.PENDING_REVIEW) {
          if (existing.reviewedByUserId === principal.userId && existing.reviewIdempotencyKey === idempotencyKey
            && existing.status === input.decision && existing.reviewReason === reason) return this.serialize(existing);
          throw new ConflictException('Only pending allocations can be reviewed; an exact replay must use the original key and decision.');
        }
        if (existing.createdByUserId === principal.userId) throw new ConflictException('A different platform administrator must review this allocation.');

        const status = input.decision as EconomicCostAllocationStatus;
        const updated = await tx.economicCostAllocation.updateMany({
          where: { id, status: EconomicCostAllocationStatus.PENDING_REVIEW, createdByUserId: { not: principal.userId } },
          data: { status, reviewedByUserId: principal.userId, reviewIdempotencyKey: idempotencyKey, reviewedAt: new Date(), reviewReason: reason },
        });
        if (updated.count !== 1) throw new ConflictException('This cost allocation was reviewed concurrently. Refresh and retry.');
        const allocation = await tx.economicCostAllocation.findUniqueOrThrow({
          where: { id }, include: { sourceCostRecord: { select: { currency: true, costCategory: true, periodStart: true, periodEnd: true } } },
        });
        const verified = status === EconomicCostAllocationStatus.VERIFIED;
        const action = verified ? 'ECONOMIC_COST_ALLOCATION_VERIFIED' : 'ECONOMIC_COST_ALLOCATION_REJECTED';
        const eventType = verified ? 'economics.cost_allocation_verified' : 'economics.cost_allocation_rejected';
        const metadata = {
          sourceCostRecordId: allocation.sourceCostRecordId, productCode: allocation.productCode,
          amount: allocation.amount.toFixed(6), currency: allocation.sourceCostRecord.currency.trim(), status,
        };
        await tx.auditEvent.create({ data: {
          id: randomUUID(), action, actorUserId: principal.userId, organizationId: allocation.organizationId,
          targetType: 'EconomicCostAllocation', targetId: allocation.id, requestId: context.requestId ?? null,
          correlationId: context.correlationId, metadataJson: { ...metadata, reason },
        } });
        await this.outbox.enqueue(tx, createDomainEvent({
          eventType, eventVersion: 1, occurredAt: new Date().toISOString(),
          actor: { type: 'PLATFORM', id: principal.userId }, aggregate: { type: 'EconomicCostAllocation', id: allocation.id },
          organizationId: allocation.organizationId, correlationId: context.correlationId,
          ...(context.requestId ? { requestId: context.requestId } : {}),
          dataClassification: 'CONFIDENTIAL', purpose: 'economic-cost-allocation',
          payload: { sourceCostRecordId: allocation.sourceCostRecordId, productCode: allocation.productCode, status, reason },
        }));
        return this.serialize(allocation);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') throw new ConflictException('Idempotency-Key was already used for a different allocation review.');
        if (error.code === 'P2034') throw new ConflictException('This allocation was reviewed concurrently. Refresh and retry.');
      }
      throw error;
    }
  }

  async list(query: EconomicCostAllocationsQuery) {
    const limit = query.limit ?? 100;
    const rows = await this.prisma.economicCostAllocation.findMany({
      where: {
        ...(query.sourceCostRecordId ? { sourceCostRecordId: query.sourceCostRecordId } : {}),
        ...(query.status ? { status: query.status as EconomicCostAllocationStatus } : {}),
      },
      ...(query.after ? { cursor: { id: query.after }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1,
      include: { sourceCostRecord: { select: { currency: true, costCategory: true, periodStart: true, periodEnd: true } } },
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return { allocations: page.map((row) => this.serialize(row)), limit, nextCursor: hasMore ? page.at(-1)?.id ?? null : null };
  }

  private matches(existing: {
    sourceCostRecordId: string; organizationId: string; productCode: string; amount: Prisma.Decimal; rationale: string;
  }, sourceCostRecordId: string, input: RecordEconomicCostAllocationDto, amount: Prisma.Decimal, rationale: string) {
    return existing.sourceCostRecordId === sourceCostRecordId && existing.organizationId === input.organizationId
      && existing.productCode === input.productCode && existing.amount.equals(amount) && existing.rationale === rationale;
  }

  private serialize(allocation: AllocationWithSource) {
    return {
      id: allocation.id, sourceCostRecordId: allocation.sourceCostRecordId,
      organizationId: allocation.organizationId, productCode: allocation.productCode,
      amount: allocation.amount.toFixed(6), currency: allocation.sourceCostRecord.currency.trim(),
      costCategory: allocation.sourceCostRecord.costCategory,
      periodStart: allocation.sourceCostRecord.periodStart.toISOString(),
      periodEnd: allocation.sourceCostRecord.periodEnd.toISOString(),
      rationale: allocation.rationale, status: allocation.status,
      createdByUserId: allocation.createdByUserId, reviewedByUserId: allocation.reviewedByUserId,
      reviewIdempotencyKey: allocation.reviewIdempotencyKey, reviewReason: allocation.reviewReason,
      reviewedAt: allocation.reviewedAt?.toISOString() ?? null, createdAt: allocation.createdAt.toISOString(),
    };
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
}
