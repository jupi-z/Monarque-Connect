import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext, type EventContext } from '../events/event-context.js';
import { SubscriptionService } from './subscription.service.js';
import { isProductCode, PRODUCT_CODES, type ProductCode } from '../products/product-code.js';
import { quotaPeriodKey, type QuotaPeriodBasis } from './quota-period.js';

const LEGACY_PRODUCT_CODE = 'MONARQUE_CONNECT' as const;
export const MAX_CATALOG_REFERENCES = 'MAX_CATALOG_REFERENCES';
export const MAX_COMMERCIAL_DOCUMENTS_MONTHLY = 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY';
export const MAX_STORAGE_BYTES = 'MAX_STORAGE_BYTES';
export const MAX_DOCUMENT_FILE_BYTES = 'MAX_DOCUMENT_FILE_BYTES';

export interface ReserveQuotaInput {
  organizationId: string;
  quotaCode: string;
  amount: bigint;
  idempotencyKey: string;
  at?: Date;
}

export interface ConsumeQuotaInput {
  organizationId: string;
  quotaCode: string;
  amount: bigint;
  idempotencyKey: string;
  resourceType: string;
  resourceId: string;
  at?: Date;
}

export interface ReconcileCapacityInput extends ConsumeQuotaInput {
  direction: 'INCREASE' | 'DECREASE';
}

export interface QuotaReservationResult {
  id: string;
  organizationId: string;
  quotaCode: string;
  periodKey: string;
  amount: bigint;
  limit: bigint;
  status: 'HELD' | 'COMMITTED' | 'RELEASED';
}

type QuotaMode = 'CAPACITY' | 'PERIODIC';
type QuotaDefinition = { quotaCode: string; unit: 'COUNT' | 'BYTES'; mode: QuotaMode; periodBasis: QuotaPeriodBasis; limitValue: bigint };

@Injectable()
export class QuotaService {
  constructor(private readonly prisma: PrismaService, private readonly subscriptions: SubscriptionService, private readonly outbox: PrismaOutboxWriter) {}

  async reserve(input: ReserveQuotaInput): Promise<QuotaReservationResult> {
    return this.reserveForProduct(LEGACY_PRODUCT_CODE, input);
  }

  async reserveForProduct(productCode: ProductCode, input: ReserveQuotaInput): Promise<QuotaReservationResult> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    this.assertInput(input);
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at);
    if (!subscription) throw new ConflictException('Organization has no active subscription');
    const plan = await this.prisma.planVersion.findUniqueOrThrow({ where: { productCode_id: { productCode, id: subscription.planVersionId } }, select: { billingPeriod: true, planCode: true, version: true, currency: true } });
    if (productCode === 'MONARQUE_CONNECT' && input.quotaCode === 'MAX_USERS' && plan.version <= 3 && plan.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(this.prisma, input.organizationId)) return this.unlimitedResult(input);
    const quota = await this.prisma.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: subscription.planVersionId, quotaCode: input.quotaCode } } });
    if (!quota) throw new ConflictException('Quota is not included in the active plan');
    const periodKey = quotaPeriodKey(quota.mode, plan.billingPeriod, at, quota.periodBasis);
    const existing = await this.prisma.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: input.organizationId, productCode: productCode, idempotencyKey: input.idempotencyKey } } });
    if (existing) {
      if (existing.quotaCode !== input.quotaCode || existing.periodKey !== periodKey || existing.amount !== input.amount) throw new ConflictException('Quota idempotency key was already used with different parameters');
      return this.result(existing);
    }
    const limit = await this.effectiveLimit(this.prisma, input.organizationId, productCode, input.quotaCode, quota.limitValue, at);
    const context = currentEventContext() ?? createRequestContext();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const usageId = randomUUID();
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "organization_quota_usages" ("id", "organization_id", "product_code", "quota_code", "period_key", "limit_value")
          VALUES (${usageId}::uuid, ${input.organizationId}::uuid, ${productCode}, ${input.quotaCode}, ${periodKey}, ${limit})
          ON CONFLICT ("organization_id", "product_code", "quota_code", "period_key") DO NOTHING
        `);
        await tx.$executeRaw(Prisma.sql`
          UPDATE "organization_quota_usages" SET "limit_value" = ${limit}, "updated_at" = CURRENT_TIMESTAMP
          WHERE "organization_id" = ${input.organizationId}::uuid AND "product_code" = ${productCode} AND "quota_code" = ${input.quotaCode} AND "period_key" = ${periodKey}
        `);
        const changed = await tx.$executeRaw(Prisma.sql`
          UPDATE "organization_quota_usages"
          SET "reserved_value" = "reserved_value" + ${input.amount}, "updated_at" = CURRENT_TIMESTAMP
          WHERE "organization_id" = ${input.organizationId}::uuid
            AND "product_code" = ${productCode}
            AND "quota_code" = ${input.quotaCode}
            AND "period_key" = ${periodKey}
            AND "used_value" + "reserved_value" + ${input.amount} <= "limit_value"
        `);
        if (changed !== 1) throw new ConflictException('Quota capacity exceeded');
        const reservation = await tx.quotaReservation.create({ data: { id: randomUUID(), organizationId: input.organizationId, productCode: productCode, quotaCode: input.quotaCode, periodKey, amount: input.amount, limitValue: limit, status: 'HELD', idempotencyKey: input.idempotencyKey } });
        await this.recordMutation(tx, 'QUOTA_RESERVED', 'quota.reserved', reservation, context, { amount: input.amount.toString() });
        return this.result(reservation);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: input.organizationId, productCode: productCode, idempotencyKey: input.idempotencyKey } } });
        if (existing && existing.quotaCode === input.quotaCode && existing.periodKey === periodKey && existing.amount === input.amount) return this.result(existing);
      }
      throw error;
    }
  }

  async consume(tx: Prisma.TransactionClient, input: ConsumeQuotaInput): Promise<QuotaReservationResult> {
    return this.consumeForProduct(tx, LEGACY_PRODUCT_CODE, input);
  }

  /** Checks organization-wide resources against the highest effective capacity among
   * active products. Membership and establishment rows are shared resources: they are
   * counted once and never charged to a product-specific usage ledger.
   */
  async assertSharedCapacity(
    tx: Prisma.TransactionClient,
    input: { organizationId: string; quotaCode: 'MAX_USERS' | 'MAX_ESTABLISHMENTS'; additional: bigint; at?: Date },
  ): Promise<{ used: bigint; limit: bigint }> {
    if (input.additional < 0n) throw new BadRequestException('Shared capacity increment cannot be negative');
    const at = input.at ?? new Date();
    const organization = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM organizations WHERE id = ${input.organizationId}::uuid FOR UPDATE
    `);
    if (organization.length === 0) throw new NotFoundException('Organization not found');
    const snapshot = await this.sharedCapacitySnapshot(tx, input.organizationId, input.quotaCode, at);
    if (snapshot.limit === null) throw new ConflictException('No active product defines this shared capacity');
    if (snapshot.used + input.additional > snapshot.limit) throw new ConflictException('Shared organization capacity exceeded');
    return { used: snapshot.used, limit: snapshot.limit };
  }

  private async sharedCapacitySnapshot(
    client: PrismaService | Prisma.TransactionClient,
    organizationId: string,
    quotaCode: 'MAX_USERS' | 'MAX_ESTABLISHMENTS',
    at: Date,
  ): Promise<{ used: bigint; limit: bigint | null }> {
    let limit: bigint | null = null;
    for (const productCode of PRODUCT_CODES) {
      const subscription = await this.subscriptions.resolveEffectiveForProduct(organizationId, productCode, at, client);
      if (!subscription) continue;
      const plan = await client.planVersion.findUniqueOrThrow({
        where: { productCode_id: { productCode, id: subscription.planVersionId } },
        select: { planCode: true, version: true },
      });
      const quota = await client.planVersionQuota.findUnique({
        where: { planVersionId_quotaCode: { planVersionId: subscription.planVersionId, quotaCode } },
        select: { limitValue: true },
      });
      if (!quota) continue;
      if (productCode === LEGACY_PRODUCT_CODE && quotaCode === 'MAX_USERS' && plan.version <= 3 && plan.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(client, organizationId)) {
        limit = 9223372036854775807n;
        break;
      }
      const effective = await this.effectiveLimit(client, organizationId, productCode, quotaCode, quota.limitValue, at);
      if (limit === null || effective > limit) limit = effective;
    }
    const used = quotaCode === 'MAX_USERS'
      ? BigInt(await client.membership.count({ where: { organizationId, status: 'ACTIVE' } }))
      : BigInt(await client.establishment.count({ where: { organizationId, status: 'ACTIVE' } }));
    return { used, limit };
  }

  async consumeForProduct(tx: Prisma.TransactionClient, productCode: ProductCode, input: ConsumeQuotaInput): Promise<QuotaReservationResult> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    this.assertInput(input);
    if (!input.resourceType.trim() || !input.resourceId.trim()) throw new BadRequestException('Quota resource is invalid');
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at, tx);
    if (!subscription) throw new ConflictException('Organization has no active subscription');
    const plan = await tx.planVersion.findUniqueOrThrow({ where: { productCode_id: { productCode, id: subscription.planVersionId } }, select: { id: true, planCode: true, version: true, currency: true, billingPeriod: true } });
    if (productCode === 'MONARQUE_CONNECT' && input.quotaCode === 'MAX_USERS' && plan.version <= 3 && plan.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(tx, input.organizationId)) return this.unlimitedResult(input);
    const quota = await tx.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: input.quotaCode } } });
    if (!quota) throw new ConflictException('Quota is not included in the active plan');
    const periodKey = quotaPeriodKey(quota.mode, plan.billingPeriod, at, quota.periodBasis);
    const limit = await this.effectiveLimit(tx, input.organizationId, productCode, input.quotaCode, quota.limitValue, at);
    const existing = await tx.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: input.organizationId, productCode: productCode, idempotencyKey: input.idempotencyKey } } });
    if (existing) {
      if (existing.quotaCode !== input.quotaCode || existing.periodKey !== periodKey || existing.amount !== input.amount) throw new ConflictException('Quota idempotency key was already used with different parameters');
      return this.result(existing);
    }
    const usageId = randomUUID();
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "organization_quota_usages" ("id", "organization_id", "product_code", "quota_code", "period_key", "limit_value")
      VALUES (${usageId}::uuid, ${input.organizationId}::uuid, ${productCode}, ${input.quotaCode}, ${periodKey}, ${limit})
      ON CONFLICT ("organization_id", "product_code", "quota_code", "period_key") DO NOTHING
    `);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "organization_quota_usages" SET "limit_value" = ${limit}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "organization_id" = ${input.organizationId}::uuid AND "product_code" = ${productCode} AND "quota_code" = ${input.quotaCode} AND "period_key" = ${periodKey}
    `);
    const changed = await tx.$executeRaw(Prisma.sql`
      UPDATE "organization_quota_usages"
      SET "used_value" = "used_value" + ${input.amount}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "organization_id" = ${input.organizationId}::uuid AND "product_code" = ${productCode} AND "quota_code" = ${input.quotaCode} AND "period_key" = ${periodKey}
        AND "used_value" + "reserved_value" + ${input.amount} <= "limit_value"
    `);
    if (changed !== 1) throw new ConflictException('Quota capacity exceeded');
    const reservation = await tx.quotaReservation.create({ data: { id: randomUUID(), organizationId: input.organizationId, productCode: productCode, quotaCode: input.quotaCode, periodKey, amount: input.amount, limitValue: limit, status: 'COMMITTED', idempotencyKey: input.idempotencyKey } });
    const context = currentEventContext() ?? createRequestContext();
    await this.recordMutation(tx, 'QUOTA_COMMITTED', 'quota.committed', reservation, context, { resourceType: input.resourceType, resourceId: input.resourceId });
    return this.result(reservation);
  }

  /** Applies an optional capacity quota only when the effective plan explicitly defines it.
   * Existing plan versions without this row retain their current behavior until a future
   * commercial version is deliberately configured with the quota.
   */
  async consumeCapacityIfConfiguredForProduct(tx: Prisma.TransactionClient, productCode: ProductCode, input: ConsumeQuotaInput): Promise<QuotaReservationResult | null> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    this.assertInput(input);
    if (!input.resourceType.trim() || !input.resourceId.trim()) throw new BadRequestException('Quota resource is invalid');
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at, tx);
    if (!subscription) return null;
    const quota = await tx.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: subscription.planVersionId, quotaCode: input.quotaCode } }, select: { mode: true } });
    if (!quota) return null;
    if (quota.mode !== 'CAPACITY') throw new ConflictException('Configured resource quota must use capacity mode');
    return this.consumeForProduct(tx, productCode, { ...input, at });
  }

  /** Reserves an optional quota in the caller's transaction, without activating it for plans that omit it. */
  async reserveIfConfiguredForProduct(
    tx: Prisma.TransactionClient,
    productCode: ProductCode,
    input: ReserveQuotaInput,
    expectedMode: 'CAPACITY' | 'PERIODIC',
    expectedUnit?: 'COUNT' | 'BYTES',
    expectedPeriodBasis?: QuotaPeriodBasis,
    initialUsedValue = 0n,
  ): Promise<QuotaReservationResult | null> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    this.assertInput(input);
    if (initialUsedValue < 0n) throw new BadRequestException('Initial quota usage must be non-negative');
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at, tx);
    if (!subscription) return null;
    const plan = await tx.planVersion.findUniqueOrThrow({ where: { productCode_id: { productCode, id: subscription.planVersionId } }, select: { id: true, billingPeriod: true, planCode: true, version: true, currency: true } });
    if (productCode === 'MONARQUE_CONNECT' && input.quotaCode === 'MAX_USERS' && plan.version <= 3 && plan.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(tx, input.organizationId)) return this.unlimitedResult(input);
    const quota = await tx.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: input.quotaCode } } });
    if (!quota) return null;
    if (quota.mode !== expectedMode || (expectedUnit && quota.unit !== expectedUnit) || (expectedPeriodBasis && quota.periodBasis !== expectedPeriodBasis)) {
      throw new ConflictException('Configured quota has incompatible mode, unit or period basis');
    }
    const periodKey = quotaPeriodKey(quota.mode, plan.billingPeriod, at, quota.periodBasis);
    const existing = await tx.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: input.organizationId, productCode, idempotencyKey: input.idempotencyKey } } });
    if (existing) {
      if (existing.quotaCode !== input.quotaCode || existing.periodKey !== periodKey || existing.amount !== input.amount) throw new ConflictException('Quota idempotency key was already used with different parameters');
      return this.result(existing);
    }
    const limit = await this.effectiveLimit(tx, input.organizationId, productCode, input.quotaCode, quota.limitValue, at);
    const usageId = randomUUID();
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "organization_quota_usages" ("id", "organization_id", "product_code", "quota_code", "period_key", "limit_value", "used_value")
      VALUES (${usageId}::uuid, ${input.organizationId}::uuid, ${productCode}, ${input.quotaCode}, ${periodKey}, ${limit}, ${initialUsedValue})
      ON CONFLICT ("organization_id", "product_code", "quota_code", "period_key") DO NOTHING
    `);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "organization_quota_usages" SET "limit_value" = ${limit}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "organization_id" = ${input.organizationId}::uuid AND "product_code" = ${productCode} AND "quota_code" = ${input.quotaCode} AND "period_key" = ${periodKey}
    `);
    const changed = await tx.$executeRaw(Prisma.sql`
      UPDATE "organization_quota_usages" SET "reserved_value" = "reserved_value" + ${input.amount}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "organization_id" = ${input.organizationId}::uuid AND "product_code" = ${productCode} AND "quota_code" = ${input.quotaCode} AND "period_key" = ${periodKey}
        AND "used_value" + "reserved_value" + ${input.amount} <= "limit_value"
    `);
    if (changed !== 1) throw new ConflictException('Quota capacity exceeded');
    const reservation = await tx.quotaReservation.create({ data: { id: randomUUID(), organizationId: input.organizationId, productCode, quotaCode: input.quotaCode, periodKey, amount: input.amount, limitValue: limit, status: 'HELD', idempotencyKey: input.idempotencyKey } });
    const context = currentEventContext() ?? createRequestContext();
    await this.recordMutation(tx, 'QUOTA_RESERVED', 'quota.reserved', reservation, context, { amount: input.amount.toString() });
    return this.result(reservation);
  }

  /** Seeds a capacity counter once from an authoritative total; an existing counter is never overwritten. */
  async initializeCapacityUsageIfConfiguredForProduct(
    tx: Prisma.TransactionClient,
    productCode: ProductCode,
    input: { organizationId: string; quotaCode: string; initialUsedValue: bigint; at?: Date },
    expectedUnit: 'COUNT' | 'BYTES',
  ): Promise<boolean> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    if (!/^[A-Z][A-Z0-9_]{1,79}$/.test(input.quotaCode) || input.initialUsedValue < 0n) throw new BadRequestException('Initial quota usage is invalid');
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at, tx);
    if (!subscription) return false;
    const plan = await tx.planVersion.findUniqueOrThrow({ where: { productCode_id: { productCode, id: subscription.planVersionId } }, select: { id: true } });
    const quota = await tx.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: input.quotaCode } } });
    if (!quota) return false;
    if (quota.mode !== 'CAPACITY' || quota.unit !== expectedUnit) throw new ConflictException('Configured resource quota has incompatible mode or unit');
    const limit = await this.effectiveLimit(tx, input.organizationId, productCode, quota.quotaCode, quota.limitValue, at);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "organization_quota_usages" ("id", "organization_id", "product_code", "quota_code", "period_key", "limit_value", "used_value")
      VALUES (${randomUUID()}::uuid, ${input.organizationId}::uuid, ${productCode}, ${input.quotaCode}, 'CURRENT', ${limit}, ${input.initialUsedValue})
      ON CONFLICT ("organization_id", "product_code", "quota_code", "period_key") DO NOTHING
    `);
    return true;
  }

  async assertConfiguredAmountWithinLimitForProduct(
    tx: Prisma.TransactionClient,
    productCode: ProductCode,
    input: { organizationId: string; quotaCode: string; amount: bigint; at?: Date },
    expectedUnit: 'COUNT' | 'BYTES',
  ): Promise<boolean> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    if (!/^[A-Z][A-Z0-9_]{1,79}$/.test(input.quotaCode) || input.amount < 0n) throw new BadRequestException('Quota amount is invalid');
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at, tx);
    if (!subscription) return false;
    const plan = await tx.planVersion.findUniqueOrThrow({ where: { productCode_id: { productCode, id: subscription.planVersionId } }, select: { id: true } });
    const quota = await tx.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: input.quotaCode } } });
    if (!quota) return false;
    if (quota.mode !== 'CAPACITY' || quota.unit !== expectedUnit) throw new ConflictException('Configured resource quota has incompatible mode or unit');
    const limit = await this.effectiveLimit(tx, input.organizationId, productCode, quota.quotaCode, quota.limitValue, at);
    if (input.amount > limit) throw new ConflictException('Quota capacity exceeded');
    return true;
  }

  async releaseCapacityIfConfiguredForProduct(tx: Prisma.TransactionClient, productCode: ProductCode, input: ReconcileCapacityInput): Promise<QuotaReservationResult | null> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    if (input.direction !== 'DECREASE') throw new BadRequestException('Capacity release requires DECREASE direction');
    this.assertInput(input);
    if (!input.resourceType.trim() || !input.resourceId.trim()) throw new BadRequestException('Quota resource is invalid');
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at, tx);
    if (!subscription) return null;
    const quota = await tx.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: subscription.planVersionId, quotaCode: input.quotaCode } }, select: { mode: true } });
    if (!quota) return null;
    if (quota.mode !== 'CAPACITY') throw new ConflictException('Configured resource quota must use capacity mode');
    return this.reconcileCapacityForProduct(tx, productCode, { ...input, at });
  }

  async reconcileCapacity(tx: Prisma.TransactionClient, input: ReconcileCapacityInput): Promise<QuotaReservationResult> {
    return this.reconcileCapacityForProduct(tx, LEGACY_PRODUCT_CODE, input);
  }

  async reconcileCapacityForProduct(tx: Prisma.TransactionClient, productCode: ProductCode, input: ReconcileCapacityInput): Promise<QuotaReservationResult> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    if (input.direction === 'INCREASE') return this.consumeForProduct(tx, productCode, input);
    this.assertInput(input);
    if (!input.resourceType.trim() || !input.resourceId.trim()) throw new BadRequestException('Quota resource is invalid');
    const at = input.at ?? new Date();
    const subscription = await this.subscriptions.resolveEffectiveForProduct(input.organizationId, productCode, at, tx);
    if (!subscription) throw new ConflictException('Organization has no active subscription');
    const plan = await tx.planVersion.findUniqueOrThrow({ where: { productCode_id: { productCode, id: subscription.planVersionId } }, select: { id: true, planCode: true, currency: true, billingPeriod: true } });
    if (productCode === 'MONARQUE_CONNECT' && input.quotaCode === 'MAX_USERS' && plan.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(tx, input.organizationId)) return this.unlimitedResult(input);
    const quota = await tx.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: input.quotaCode } } });
    if (!quota || quota.mode !== 'CAPACITY') throw new ConflictException('Quota is not a capacity quota');
    const periodKey = quotaPeriodKey(quota.mode, plan.billingPeriod, at, quota.periodBasis);
    const limit = await this.effectiveLimit(tx, input.organizationId, productCode, input.quotaCode, quota.limitValue, at);
    const existing = await tx.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: input.organizationId, productCode: productCode, idempotencyKey: input.idempotencyKey } } });
    if (existing) {
      if (existing.quotaCode !== input.quotaCode || existing.periodKey !== periodKey || existing.amount !== input.amount) throw new ConflictException('Quota idempotency key was already used with different parameters');
      return this.result(existing);
    }
    const usageId = randomUUID();
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "organization_quota_usages" ("id", "organization_id", "product_code", "quota_code", "period_key", "limit_value")
      VALUES (${usageId}::uuid, ${input.organizationId}::uuid, ${productCode}, ${input.quotaCode}, ${periodKey}, ${limit})
      ON CONFLICT ("organization_id", "product_code", "quota_code", "period_key") DO NOTHING
    `);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "organization_quota_usages" SET "limit_value" = ${limit}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "organization_id" = ${input.organizationId}::uuid AND "product_code" = ${productCode} AND "quota_code" = ${input.quotaCode} AND "period_key" = ${periodKey}
    `);
    const changed = await tx.$executeRaw(Prisma.sql`
      UPDATE "organization_quota_usages"
      SET "used_value" = "used_value" - ${input.amount}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "organization_id" = ${input.organizationId}::uuid AND "product_code" = ${productCode} AND "quota_code" = ${input.quotaCode} AND "period_key" = ${periodKey}
        AND "used_value" >= ${input.amount}
    `);
    if (changed !== 1) throw new ConflictException('Quota capacity state is inconsistent');
    const reservation = await tx.quotaReservation.create({ data: { id: randomUUID(), organizationId: input.organizationId, productCode: productCode, quotaCode: input.quotaCode, periodKey, amount: input.amount, limitValue: limit, status: 'RELEASED', idempotencyKey: input.idempotencyKey } });
    const context = currentEventContext() ?? createRequestContext();
    await this.recordMutation(tx, 'QUOTA_RELEASED', 'quota.released', reservation, context, { resourceType: input.resourceType, resourceId: input.resourceId });
    return this.result(reservation);
  }

  async commit(id: string): Promise<QuotaReservationResult> {
    return this.commitForProduct(id, LEGACY_PRODUCT_CODE);
  }

  async commitForProduct(id: string, productCode: ProductCode): Promise<QuotaReservationResult> {
    return this.finish(id, 'COMMITTED', productCode);
  }

  commitForProductInTransaction(tx: Prisma.TransactionClient, id: string, productCode: ProductCode): Promise<QuotaReservationResult> {
    return this.finishInTransaction(tx, id, 'COMMITTED', productCode);
  }

  async release(id: string): Promise<QuotaReservationResult> {
    return this.releaseForProduct(id, LEGACY_PRODUCT_CODE);
  }

  async releaseForProduct(id: string, productCode: ProductCode): Promise<QuotaReservationResult> {
    return this.finish(id, 'RELEASED', productCode);
  }

  releaseForProductInTransaction(tx: Prisma.TransactionClient, id: string, productCode: ProductCode): Promise<QuotaReservationResult> {
    return this.finishInTransaction(tx, id, 'RELEASED', productCode);
  }

  async list(organizationId: string, at = new Date()): Promise<Array<{ quotaCode: string; unit: string; mode: QuotaMode; limit: string; used: string; reserved: string; available: string; periodKey: string }>> {
    return this.listForProduct(LEGACY_PRODUCT_CODE, organizationId, at);
  }

  async listForProduct(productCode: ProductCode, organizationId: string, at = new Date()): Promise<Array<{
    quotaCode: string;
    unit: string;
    mode: QuotaMode;
    limit: string;
    used: string;
    reserved: string;
    available: string;
    periodKey: string;
  }>> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    const subscription = await this.subscriptions.resolveEffectiveForProduct(organizationId, productCode, at);
    if (!subscription) return [];
    const plan = await this.prisma.planVersion.findUniqueOrThrow({ where: { productCode_id: { productCode, id: subscription.planVersionId } }, select: { planCode: true, version: true, currency: true, billingPeriod: true, quotas: { select: { quotaCode: true, unit: true, mode: true, periodBasis: true, limitValue: true } } } });
    const fairScalePaid = productCode === 'MONARQUE_CONNECT' && plan.version <= 3 && plan.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(this.prisma, organizationId);
    const quotas = fairScalePaid ? plan.quotas.filter((quota) => quota.quotaCode !== 'MAX_USERS') : plan.quotas;
    const periodKeys = [...new Set(quotas.map((quota) => quotaPeriodKey(quota.mode, plan.billingPeriod, at, quota.periodBasis)))];
    const limits = await this.effectiveLimits(this.prisma, organizationId, productCode, quotas, at);
    const usages = await this.prisma.organizationQuotaUsage.findMany({ where: { organizationId, productCode: productCode, periodKey: { in: periodKeys } }, select: { quotaCode: true, periodKey: true, usedValue: true, reservedValue: true } });
    const usageByCode = new Map(usages.map((usage) => [`${usage.quotaCode}:${usage.periodKey}`, usage]));
    const sharedSnapshots = new Map<string, { used: bigint; limit: bigint | null }>();
    for (const quota of quotas) {
      if (quota.quotaCode === 'MAX_USERS' || quota.quotaCode === 'MAX_ESTABLISHMENTS') {
        sharedSnapshots.set(quota.quotaCode, await this.sharedCapacitySnapshot(this.prisma, organizationId, quota.quotaCode, at));
      }
    }
    return quotas.map((quota) => {
      const periodKey = quotaPeriodKey(quota.mode, plan.billingPeriod, at, quota.periodBasis);
      const usage = usageByCode.get(`${quota.quotaCode}:${periodKey}`);
      const shared = sharedSnapshots.get(quota.quotaCode);
      const used = shared ? shared.used : usage?.usedValue ?? 0n;
      const reserved = shared ? 0n : usage?.reservedValue ?? 0n;
      const limit = shared?.limit ?? limits.get(quota.quotaCode) ?? quota.limitValue;
      return { quotaCode: quota.quotaCode, unit: quota.unit, mode: quota.mode, limit: limit.toString(), used: used.toString(), reserved: reserved.toString(), available: (limit - used - reserved).toString(), periodKey };
    });
  }

  private async finish(id: string, nextStatus: 'COMMITTED' | 'RELEASED', productCode: ProductCode): Promise<QuotaReservationResult> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    return this.prisma.$transaction((tx) => this.finishInTransaction(tx, id, nextStatus, productCode));
  }

  private async finishInTransaction(tx: Prisma.TransactionClient, id: string, nextStatus: 'COMMITTED' | 'RELEASED', productCode: ProductCode): Promise<QuotaReservationResult> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    const context = currentEventContext() ?? createRequestContext();
    const reservation = await tx.quotaReservation.findFirst({ where: { id, productCode } });
    if (!reservation) throw new NotFoundException();
    if (reservation.status === nextStatus) return this.result(reservation);
    if (reservation.status !== 'HELD') throw new ConflictException(`Quota reservation is already ${reservation.status.toLowerCase()}`);
    const changed = nextStatus === 'COMMITTED'
      ? await tx.$executeRaw(Prisma.sql`UPDATE "organization_quota_usages" SET "reserved_value" = "reserved_value" - ${reservation.amount}, "used_value" = "used_value" + ${reservation.amount}, "updated_at" = CURRENT_TIMESTAMP WHERE "organization_id" = ${reservation.organizationId}::uuid AND "product_code" = ${reservation.productCode} AND "quota_code" = ${reservation.quotaCode} AND "period_key" = ${reservation.periodKey} AND "reserved_value" >= ${reservation.amount}`)
      : await tx.$executeRaw(Prisma.sql`UPDATE "organization_quota_usages" SET "reserved_value" = "reserved_value" - ${reservation.amount}, "updated_at" = CURRENT_TIMESTAMP WHERE "organization_id" = ${reservation.organizationId}::uuid AND "product_code" = ${reservation.productCode} AND "quota_code" = ${reservation.quotaCode} AND "period_key" = ${reservation.periodKey} AND "reserved_value" >= ${reservation.amount}`);
    if (changed !== 1) throw new ConflictException('Quota reservation state is inconsistent');
    const updated = await tx.quotaReservation.update({ where: { id, productCode }, data: { status: nextStatus } });
    const action = nextStatus === 'COMMITTED' ? 'QUOTA_COMMITTED' : 'QUOTA_RELEASED';
    const eventType = nextStatus === 'COMMITTED' ? 'quota.committed' : 'quota.released';
    await this.recordMutation(tx, action, eventType, updated, context, {});
    return this.result(updated);
  }

  private async recordMutation(tx: Prisma.TransactionClient, action: 'QUOTA_RESERVED' | 'QUOTA_COMMITTED' | 'QUOTA_RELEASED', eventType: string, reservation: { id: string; organizationId: string; productCode: string; quotaCode: string; periodKey: string; amount: bigint }, context: EventContext, extra: Record<string, string>): Promise<void> {
    await tx.quotaLedger.create({ data: { id: randomUUID(), organizationId: reservation.organizationId, productCode: reservation.productCode, quotaCode: reservation.quotaCode, periodKey: reservation.periodKey, reservationId: reservation.id, operation: action === 'QUOTA_RESERVED' ? 'RESERVED' : action === 'QUOTA_COMMITTED' ? 'COMMITTED' : 'RELEASED', amount: reservation.amount, metadataJson: extra } });
    await tx.auditEvent.create({ data: { id: randomUUID(), action, organizationId: reservation.organizationId, targetType: 'QuotaReservation', targetId: reservation.id, requestId: context.requestId ?? null, correlationId: context.correlationId, metadataJson: { ...(reservation.productCode === LEGACY_PRODUCT_CODE ? {} : { productCode: reservation.productCode }), quotaCode: reservation.quotaCode, periodKey: reservation.periodKey, amount: reservation.amount.toString(), ...extra } } });
    await this.outbox.enqueue(tx, createDomainEvent({ eventType: reservation.productCode === LEGACY_PRODUCT_CODE ? eventType : `product.${eventType}`, eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'SYSTEM' }, aggregate: { type: 'QuotaReservation', id: reservation.id }, organizationId: reservation.organizationId, correlationId: context.correlationId, ...(context.requestId ? { requestId: context.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'product-entitlements-quota', payload: { ...(reservation.productCode === LEGACY_PRODUCT_CODE ? {} : { productCode: reservation.productCode }), quotaCode: reservation.quotaCode, periodKey: reservation.periodKey, amount: reservation.amount.toString(), ...extra } }));
  }

  private result(reservation: { id: string; organizationId: string; quotaCode: string; periodKey: string; amount: bigint; limitValue: bigint; status: 'HELD' | 'COMMITTED' | 'RELEASED' }): QuotaReservationResult {
    return { id: reservation.id, organizationId: reservation.organizationId, quotaCode: reservation.quotaCode, periodKey: reservation.periodKey, amount: reservation.amount, limit: reservation.limitValue, status: reservation.status };
  }

  private assertInput(input: ReserveQuotaInput): void {
    if (!/^[A-Z][A-Z0-9_]{1,79}$/.test(input.quotaCode)) throw new BadRequestException('Quota code is invalid');
    if (input.amount <= 0n) throw new BadRequestException('Quota amount must be positive');
    if (!input.idempotencyKey.trim() || input.idempotencyKey.length > 200) throw new BadRequestException('Quota idempotency key is invalid');
  }

  private async effectiveLimit(client: PrismaService | Prisma.TransactionClient, organizationId: string, productCode: ProductCode, quotaCode: string, baseLimit: bigint, at: Date): Promise<bigint> {
    if (productCode === 'MONARQUE_CONNECT' && quotaCode === 'MAX_ESTABLISHMENTS') {
      const subscription = await client.subscription.findFirst({ where: { organizationId, productCode, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] }, startsAt: { lte: at }, OR: [{ endsAt: null }, { endsAt: { gt: at } }] }, orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }], select: { planVersion: { select: { planCode: true } } } });
      if (subscription && await this.hasVerifiedFairScaleCustomer(client, organizationId)) {
        const price = await client.priceVersion.findFirst({ where: { productCode, planCode: subscription.planVersion.planCode, billingPeriod: 'MONTHLY', currency: 'USD', status: 'ACTIVE', startsAt: { lte: at }, OR: [{ retiredAt: null }, { retiredAt: { gt: at } }] }, orderBy: [{ version: 'desc' }, { startsAt: 'desc' }], select: { includedEstablishments: true } });
        if (price) {
          const addons = await client.billingSubscriptionAddon.findMany({ where: { organizationId, status: 'ACTIVE', startsAt: { lte: at }, OR: [{ endsAt: null }, { endsAt: { gt: at } }], subscriptionTerm: { productCode, status: { in: ['ACTIVE', 'PAST_DUE'] }, currentPeriodStart: { lte: at }, OR: [{ currentPeriodEnd: { gt: at } }, { currentPeriodEnd: at }] } }, select: { quantity: true } });
          return BigInt(price.includedEstablishments + addons.reduce((total, addon) => total + addon.quantity, 0));
        }
      }
    }
    const overrides = await client.organizationEntitlement.findMany({ where: { organizationId, productCode, moduleCode: this.quotaModuleCode(quotaCode), effect: 'LIMIT_OVERRIDE', startsAt: { lte: at }, OR: [{ endsAt: null }, { endsAt: { gt: at } }] }, orderBy: [{ createdAt: 'desc' }, { startsAt: 'desc' }], select: { limitsJson: true } });
    for (const override of overrides) {
      const value = override.limitsJson && typeof override.limitsJson === 'object' && !Array.isArray(override.limitsJson) ? (override.limitsJson as Record<string, unknown>)[quotaCode] : undefined;
      if ((typeof value === 'string' && /^\d+$/.test(value)) || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) return BigInt(value);
    }
    return baseLimit;
  }

  private async effectiveLimits(client: PrismaService | Prisma.TransactionClient, organizationId: string, productCode: ProductCode, quotas: Array<QuotaDefinition>, at: Date): Promise<Map<string, bigint>> {
    const result = new Map<string, bigint>();
    for (const quota of quotas) result.set(quota.quotaCode, await this.effectiveLimit(client, organizationId, productCode, quota.quotaCode, quota.limitValue, at));
    return result;
  }

  private quotaModuleCode(quotaCode: string): string {
    if (quotaCode === 'MAX_USERS') return 'MEMBERSHIPS';
    if (quotaCode === 'MAX_ESTABLISHMENTS') return 'ESTABLISHMENTS';
    return quotaCode;
  }

  private async hasVerifiedFairScaleCustomer(client: PrismaService | Prisma.TransactionClient, organizationId: string): Promise<boolean> {
    const link = await client.billingCustomerOrganization.findFirst({
      where: { organizationId, billingCustomer: { status: 'VERIFIED' } },
      select: { billingCustomerId: true },
    });
    return Boolean(link);
  }

  private unlimitedResult(input: { organizationId: string; quotaCode: string; amount: bigint }): QuotaReservationResult {
    return { id: randomUUID(), organizationId: input.organizationId, quotaCode: input.quotaCode, periodKey: 'CURRENT', amount: input.amount, limit: 9223372036854775807n, status: 'COMMITTED' };
  }
}
