import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createTestPool } from '../events/test-database.js';
import { seedReferenceData } from '../../prisma/seed.js';
import { PrismaOutboxWriter } from '../../src/events/prisma-outbox.writer.js';
import { SubscriptionService } from '../../src/entitlements/subscription.service.js';
import { MAX_CATALOG_REFERENCES, MAX_COMMERCIAL_DOCUMENTS_MONTHLY, MAX_DOCUMENT_FILE_BYTES, MAX_STORAGE_BYTES, QuotaService } from '../../src/entitlements/quota.service.js';

describe('Organization quota reservations', () => {
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_test';
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const outbox = new PrismaOutboxWriter();
  const subscriptions = new SubscriptionService(prisma as never, outbox);
  const quotas = new QuotaService(prisma as never, subscriptions, outbox);
  let organizationId: string;

  beforeAll(async () => prisma.$connect());

  beforeEach(async () => {
    const pool = createTestPool();
    await pool.query('TRUNCATE TABLE quota_ledgers, quota_reservations, organization_quota_usages, subscriptions, audit_events, organizations, business_types, outbox_events RESTART IDENTITY CASCADE');
    await pool.end();
    await seedReferenceData(prisma);
    organizationId = crypto.randomUUID();
    await prisma.organization.create({ data: { id: organizationId, businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Quota tenant', handle: `quota-${organizationId.slice(0, 8)}`, defaultCurrency: 'EUR' } });
    const planVersion = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'CONNECT', version: 1 } } });
    await subscriptions.create({ organizationId, planVersionId: planVersion.id, startsAt: new Date('2026-10-01T00:00:00.000Z') });
  });

  afterAll(async () => prisma.$disconnect());

  it('reserves atomically against the persisted plan limit and makes retries idempotent', async () => {
    const first = await quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 3n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'invite-batch-1' });
    const retry = await quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 3n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'invite-batch-1' });

    expect(retry).toMatchObject({ id: first.id, status: 'HELD', amount: 3n, limit: 5n });
    await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { productCode: 'MONARQUE_CONNECT', organizationId, quotaCode: 'MAX_USERS', periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 0n, reservedValue: 3n, limitValue: 5n });
    await expect(prisma.quotaLedger.count({ where: { organizationId, quotaCode: 'MAX_USERS' } })).resolves.toBe(1);
  });

  it('allows only capacity-fitting concurrent reservations', async () => {
    const results = await Promise.allSettled([
      quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 2n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'concurrent-1' }),
      quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 2n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'concurrent-2' }),
      quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 2n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'concurrent-3' }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { productCode: 'MONARQUE_CONNECT', organizationId, quotaCode: 'MAX_USERS', periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 0n, reservedValue: 4n, limitValue: 5n });
  });

  it('commits and releases reservations exactly once with auditable events', async () => {
    const held = await quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 2n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'commit-1' });
    await expect(quotas.commit(held.id)).resolves.toMatchObject({ id: held.id, status: 'COMMITTED' });
    await expect(quotas.commit(held.id)).resolves.toMatchObject({ id: held.id, status: 'COMMITTED' });
    const released = await quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 1n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'release-1' });
    await expect(quotas.release(released.id)).resolves.toMatchObject({ id: released.id, status: 'RELEASED' });
    await expect(quotas.release(released.id)).resolves.toMatchObject({ id: released.id, status: 'RELEASED' });

    await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { productCode: 'MONARQUE_CONNECT', organizationId, quotaCode: 'MAX_USERS', periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 2n, reservedValue: 0n });
    await expect(prisma.auditEvent.count({ where: { organizationId, action: { in: ['QUOTA_RESERVED', 'QUOTA_COMMITTED', 'QUOTA_RELEASED'] } } })).resolves.toBe(4);
    await expect(prisma.outboxEvent.count({ where: { organizationId, eventType: { in: ['quota.reserved', 'quota.committed', 'quota.released'] } } })).resolves.toBe(4);
  });

  it('does not let the Connect quota service finish a reservation owned by another product', async () => {
    const reservationId = crypto.randomUUID();
    await prisma.organizationQuotaUsage.create({ data: { id: crypto.randomUUID(), organizationId, productCode: 'ZAMUREK', quotaCode: 'MAX_USERS', periodKey: 'CURRENT', limitValue: 10n, reservedValue: 2n } });
    await prisma.quotaReservation.create({ data: { id: reservationId, organizationId, productCode: 'ZAMUREK', quotaCode: 'MAX_USERS', periodKey: 'CURRENT', amount: 2n, limitValue: 10n, status: 'HELD', idempotencyKey: 'zamurek-held-reservation' } });

    await expect(quotas.commit(reservationId)).rejects.toThrow();
    await expect(prisma.quotaReservation.findUnique({ where: { id: reservationId } })).resolves.toMatchObject({ productCode: 'ZAMUREK', status: 'HELD' });
    await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode: 'ZAMUREK', quotaCode: 'MAX_USERS', periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 0n, reservedValue: 2n });
    await expect(prisma.quotaLedger.count({ where: { reservationId } })).resolves.toBe(0);
  });

  it('derives the period on the server and applies an entitlement limit override', async () => {
    await prisma.organizationEntitlement.create({ data: { id: crypto.randomUUID(), organizationId, moduleCode: 'MEMBERSHIPS', effect: 'LIMIT_OVERRIDE', startsAt: new Date('2026-10-01T00:00:00.000Z'), reason: 'Temporary cap', limitsJson: { MAX_USERS: '2' }, createdByActor: 'PLATFORM:test' } });
    await expect(quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 3n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'override-cap' })).rejects.toThrow('Quota capacity exceeded');
    await expect(quotas.list(organizationId, new Date('2026-10-15T00:00:00.000Z'))).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', mode: 'CAPACITY', limit: '2', periodKey: 'CURRENT' })]));
    await expect(quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 1n, at: new Date('2026-11-15T00:00:00.000Z'), idempotencyKey: 'canonical-november' })).resolves.toMatchObject({ periodKey: 'CURRENT' });
    await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { productCode: 'MONARQUE_CONNECT', organizationId, quotaCode: 'MAX_USERS', periodKey: 'CURRENT' } } })).resolves.toMatchObject({ reservedValue: 1n });
  });

  it('ignores a limit override attached to an unrelated module', async () => {
    await prisma.organizationEntitlement.create({ data: { id: crypto.randomUUID(), organizationId, moduleCode: 'CATALOG', effect: 'LIMIT_OVERRIDE', startsAt: new Date('2026-10-01T00:00:00.000Z'), reason: 'Unrelated cap', limitsJson: { MAX_USERS: '2' }, createdByActor: 'PLATFORM:test' } });

    await expect(quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 3n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'unrelated-override' })).resolves.toMatchObject({ limit: 5n });
    await expect(quotas.list(organizationId, new Date('2026-10-15T00:00:00.000Z'))).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', mode: 'CAPACITY', limit: '5', periodKey: 'CURRENT' })]));
  });

  it('does not reset capacity quotas when the billing period changes', async () => {
    const held = await quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 5n, at: new Date('2026-10-15T00:00:00.000Z'), idempotencyKey: 'capacity-october' });
    await quotas.commit(held.id);

    await expect(quotas.reserve({ organizationId, quotaCode: 'MAX_USERS', amount: 1n, at: new Date('2026-11-15T00:00:00.000Z'), idempotencyKey: 'capacity-november' })).rejects.toThrow('Quota capacity exceeded');
    await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { productCode: 'MONARQUE_CONNECT', organizationId, quotaCode: 'MAX_USERS', periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 5n, reservedValue: 0n });
  });

  it('keeps unconfigured resource capacity quotas inert for existing plan versions', async () => {
    await expect(prisma.$transaction((tx) => quotas.consumeCapacityIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
      organizationId, quotaCode: MAX_CATALOG_REFERENCES, amount: 1n, idempotencyKey: 'catalog-unconfigured-v1', resourceType: 'CommercialOffer', resourceId: crypto.randomUUID(),
    }))).resolves.toBeNull();
    await expect(prisma.organizationQuotaUsage.count({ where: { organizationId, quotaCode: MAX_CATALOG_REFERENCES } })).resolves.toBe(0);
  });

  it('enforces versioned resource quotas and uses UTC calendar months for annual document plans', async () => {
    const testPlanCode = `QUOTA_POLICY_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const testPlan = await prisma.plan.create({ data: { code: testPlanCode, productCode: 'MONARQUE_CONNECT', name: testPlanCode } });
    const yearlyOperationsId = crypto.randomUUID();
    await prisma.planVersion.create({ data: { id: yearlyOperationsId, productCode: 'MONARQUE_CONNECT', planCode: testPlan.code, version: 1, status: 'DRAFT', currency: 'USD', billingPeriod: 'YEARLY' } });
    await prisma.planVersionQuota.createMany({ data: [
      { id: crypto.randomUUID(), planVersionId: yearlyOperationsId, quotaCode: MAX_CATALOG_REFERENCES, unit: 'COUNT', mode: 'CAPACITY', limitValue: 1_000n },
      { id: crypto.randomUUID(), planVersionId: yearlyOperationsId, quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, unit: 'COUNT', mode: 'PERIODIC', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: 500n },
    ] });
    const subscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' }, select: { id: true } });
    const currentPlanVersionId = (await prisma.subscription.findUniqueOrThrow({ where: { id: subscription.id }, select: { planVersionId: true } })).planVersionId;
    await prisma.planVersion.update({ where: { id: yearlyOperationsId }, data: { status: 'ACTIVE', publishedAt: new Date('2026-12-06T00:00:00.000Z') } });

    try {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: yearlyOperationsId } });
      const at = new Date('2026-12-31T23:59:59.000Z');
      const configured = await quotas.list(organizationId, at);
      expect(configured).toEqual(expect.arrayContaining([
        expect.objectContaining({ quotaCode: MAX_CATALOG_REFERENCES, mode: 'CAPACITY', limit: '1000', periodKey: 'CURRENT' }),
        expect.objectContaining({ quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, mode: 'PERIODIC', limit: '500', periodKey: '2026-12' }),
      ]));

      const reservation = await prisma.$transaction((tx) => quotas.reserveIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, amount: 1n,
        idempotencyKey: 'quota-policy-doc-december', at,
      }, 'PERIODIC', 'COUNT', 'UTC_CALENDAR_MONTH'));
      expect(reservation).toMatchObject({ status: 'HELD', limit: 500n, periodKey: '2026-12' });
      if (!reservation) throw new Error('Expected the configured document quota to reserve capacity');
      await quotas.commitForProduct(reservation.id, 'MONARQUE_CONNECT');

      await expect(prisma.$transaction((tx) => quotas.reserveIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, amount: 500n,
        idempotencyKey: 'quota-policy-doc-over-limit', at,
      }, 'PERIODIC', 'COUNT', 'UTC_CALENDAR_MONTH'))).rejects.toThrow('Quota capacity exceeded');
      await expect(prisma.organizationQuotaUsage.findUnique({
        where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, periodKey: '2026-12' } },
      })).resolves.toMatchObject({ usedValue: 1n, reservedValue: 0n, limitValue: 500n });
    } finally {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: currentPlanVersionId } });
      await prisma.planVersion.update({ where: { id: yearlyOperationsId }, data: { status: 'DRAFT' } });
      await prisma.planVersion.delete({ where: { id: yearlyOperationsId } });
      await prisma.plan.delete({ where: { code: testPlan.code } });
    }
  });

  it('enforces a configured product capacity atomically and releases it on deactivation', async () => {
    const subscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' }, select: { id: true, planVersionId: true } });
    const testPlanCode = `QUOTA_CAPACITY_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const testPlan = await prisma.plan.create({ data: { code: testPlanCode, productCode: 'MONARQUE_CONNECT', name: testPlanCode } });
    const testPlanVersionId = crypto.randomUUID();
    await prisma.planVersion.create({ data: { id: testPlanVersionId, productCode: 'MONARQUE_CONNECT', planCode: testPlan.code, version: 1, status: 'DRAFT', currency: 'USD', billingPeriod: 'MONTHLY' } });
    await prisma.planVersionQuota.create({ data: { id: crypto.randomUUID(), planVersionId: testPlanVersionId, quotaCode: MAX_CATALOG_REFERENCES, unit: 'COUNT', mode: 'CAPACITY', limitValue: 1n } });
    await prisma.planVersion.update({ where: { id: testPlanVersionId }, data: { status: 'ACTIVE', publishedAt: new Date() } });
    await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: testPlanVersionId } });
    try {
      const firstResourceId = crypto.randomUUID();
      const firstInput = { organizationId, quotaCode: MAX_CATALOG_REFERENCES, amount: 1n, idempotencyKey: 'catalog-offer-first-active-v1', resourceType: 'CommercialOffer', resourceId: firstResourceId };
      const first = await prisma.$transaction((tx) => quotas.consumeCapacityIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', firstInput));
      const replay = await prisma.$transaction((tx) => quotas.consumeCapacityIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', firstInput));
      expect(first).toMatchObject({ status: 'COMMITTED', limit: 1n });
      expect(replay?.id).toBe(first?.id);

      await prisma.$transaction((tx) => quotas.releaseCapacityIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_CATALOG_REFERENCES, amount: 1n, idempotencyKey: 'catalog-offer-first-inactive-v2', resourceType: 'CommercialOffer', resourceId: firstResourceId, direction: 'DECREASE',
      }));

      const concurrentInputs = [1, 2].map((index) => ({ organizationId, quotaCode: MAX_CATALOG_REFERENCES, amount: 1n, idempotencyKey: `catalog-offer-concurrent-${index}`, resourceType: 'CommercialOffer', resourceId: crypto.randomUUID() }));
      const concurrent = await Promise.allSettled(concurrentInputs.map((input) => prisma.$transaction((tx) => quotas.consumeCapacityIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', input))));
      expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(concurrent.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const winningIndex = concurrent.findIndex((result) => result.status === 'fulfilled');
      const winner = concurrentInputs[winningIndex];
      if (!winner) throw new Error('Expected one concurrent quota reservation to succeed');
      await prisma.$transaction((tx) => quotas.releaseCapacityIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        ...winner, idempotencyKey: `${winner.idempotencyKey}:inactive`, direction: 'DECREASE',
      }));

      const next = await prisma.$transaction((tx) => quotas.consumeCapacityIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_CATALOG_REFERENCES, amount: 1n, idempotencyKey: 'catalog-offer-next-active-v1', resourceType: 'CommercialOffer', resourceId: crypto.randomUUID(),
      }));
      expect(next).toMatchObject({ status: 'COMMITTED', limit: 1n });
      await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_CATALOG_REFERENCES, periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 1n, reservedValue: 0n, limitValue: 1n });
    } finally {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: subscription.planVersionId } });
      await prisma.planVersion.update({ where: { id: testPlanVersionId }, data: { status: 'DRAFT' } });
      await prisma.planVersion.delete({ where: { id: testPlanVersionId } });
      await prisma.plan.delete({ where: { code: testPlan.code } });
    }
  });

  it('reserves configured monthly commercial-document quota and commits it only after successful rendering', async () => {
    const subscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' }, select: { id: true, planVersionId: true } });
    const planCode = `DOC_QUOTA_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const plan = await prisma.plan.create({ data: { code: planCode, productCode: 'MONARQUE_CONNECT', name: planCode } });
    const versionId = crypto.randomUUID();
    await prisma.planVersion.create({ data: { id: versionId, productCode: 'MONARQUE_CONNECT', planCode: plan.code, version: 1, status: 'DRAFT', currency: 'USD', billingPeriod: 'YEARLY' } });
    await prisma.planVersionQuota.create({ data: { id: crypto.randomUUID(), planVersionId: versionId, quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, unit: 'COUNT', mode: 'PERIODIC', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: 1n } });
    await prisma.planVersion.update({ where: { id: versionId }, data: { status: 'ACTIVE', publishedAt: new Date() } });
    await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: versionId } });
    try {
      const jobId = crypto.randomUUID();
      const reserve = () => prisma.$transaction((tx) => quotas.reserveIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, amount: 1n,
        idempotencyKey: `commercial-document-render:${jobId}`,
      }, 'PERIODIC', 'COUNT', 'UTC_CALENDAR_MONTH'));
      const held = await reserve();
      const replay = await reserve();
      expect(held).toMatchObject({ status: 'HELD', periodKey: '2026-12', limit: 1n });
      expect(replay?.id).toBe(held?.id);
      await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, periodKey: '2026-12' } } })).resolves.toMatchObject({ usedValue: 0n, reservedValue: 1n });

      await expect(prisma.$transaction((tx) => quotas.reserveIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, amount: 1n,
        idempotencyKey: `commercial-document-render:${crypto.randomUUID()}`,
      }, 'PERIODIC', 'COUNT', 'UTC_CALENDAR_MONTH'))).rejects.toThrow('Quota capacity exceeded');

      await prisma.$transaction((tx) => quotas.commitForProductInTransaction(tx, held!.id, 'MONARQUE_CONNECT'));
      await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, periodKey: '2026-12' } } })).resolves.toMatchObject({ usedValue: 1n, reservedValue: 0n });
      const nextMonth = await prisma.$transaction((tx) => quotas.reserveIfConfiguredForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_COMMERCIAL_DOCUMENTS_MONTHLY, amount: 1n,
        idempotencyKey: `commercial-document-render:${crypto.randomUUID()}`, at: new Date('2027-01-01T00:00:00.000Z'),
      }, 'PERIODIC', 'COUNT', 'UTC_CALENDAR_MONTH'));
      expect(nextMonth).toMatchObject({ status: 'HELD', periodKey: '2027-01' });
      await prisma.$transaction((tx) => quotas.releaseForProductInTransaction(tx, nextMonth!.id, 'MONARQUE_CONNECT'));
    } finally {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: subscription.planVersionId } });
      await prisma.planVersion.update({ where: { id: versionId }, data: { status: 'DRAFT' } });
      await prisma.planVersion.delete({ where: { id: versionId } });
      await prisma.plan.delete({ where: { code: plan.code } });
    }
  });

  it('enforces byte capacity from the persisted baseline under concurrent reservations and releases held uploads', async () => {
    const subscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' }, select: { id: true, planVersionId: true } });
    const planCode = `STORAGE_QUOTA_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const plan = await prisma.plan.create({ data: { code: planCode, productCode: 'MONARQUE_CONNECT', name: planCode } });
    const versionId = crypto.randomUUID();
    await prisma.planVersion.create({ data: { id: versionId, productCode: 'MONARQUE_CONNECT', planCode: plan.code, version: 1, status: 'DRAFT', currency: 'USD', billingPeriod: 'MONTHLY' } });
    await prisma.planVersionQuota.createMany({ data: [
      { id: crypto.randomUUID(), planVersionId: versionId, quotaCode: MAX_STORAGE_BYTES, unit: 'BYTES', mode: 'CAPACITY', limitValue: 100n },
      { id: crypto.randomUUID(), planVersionId: versionId, quotaCode: MAX_DOCUMENT_FILE_BYTES, unit: 'BYTES', mode: 'CAPACITY', limitValue: 60n },
    ] });
    await prisma.planVersion.update({ where: { id: versionId }, data: { status: 'ACTIVE', publishedAt: new Date() } });
    await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: versionId } });
    try {
      await expect(prisma.$transaction((tx) => quotas.assertConfiguredAmountWithinLimitForProduct(tx, 'MONARQUE_CONNECT', {
        organizationId, quotaCode: MAX_DOCUMENT_FILE_BYTES, amount: 61n,
      }, 'BYTES'))).rejects.toThrow('Quota capacity exceeded');

      const inputs = [1, 2].map((index) => ({ organizationId, quotaCode: MAX_STORAGE_BYTES, amount: 30n, idempotencyKey: `storage-concurrent-${index}` }));
      const concurrent = await Promise.allSettled(inputs.map((input) => prisma.$transaction((tx) => quotas.reserveIfConfiguredForProduct(
        tx, 'MONARQUE_CONNECT', input, 'CAPACITY', 'BYTES', undefined, 60n,
      ))));
      expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(concurrent.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const winnerResult = concurrent.find((result) => result.status === 'fulfilled');
      if (!winnerResult || winnerResult.status !== 'fulfilled' || !winnerResult.value) throw new Error('Expected one storage reservation to fit the remaining capacity');
      const winner = winnerResult.value;
      await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_STORAGE_BYTES, periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 60n, reservedValue: 30n, limitValue: 100n });

      await prisma.$transaction((tx) => quotas.releaseForProductInTransaction(tx, winner.id, 'MONARQUE_CONNECT'));
      await expect(prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_STORAGE_BYTES, periodKey: 'CURRENT' } } })).resolves.toMatchObject({ usedValue: 60n, reservedValue: 0n });
    } finally {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { planVersionId: subscription.planVersionId } });
      await prisma.planVersion.update({ where: { id: versionId }, data: { status: 'DRAFT' } });
      await prisma.planVersion.delete({ where: { id: versionId } });
      await prisma.plan.delete({ where: { code: plan.code } });
    }
  });

  it('does not apply a commercial MAX_USERS limit to paid FairScale plans', async () => {
    await prisma.billingCustomer.create({
      data: {
        id: crypto.randomUUID(),
        displayName: 'Verified FairScale customer',
        status: 'VERIFIED',
        verifiedAt: new Date(),
        organizations: { create: { organizationId, role: 'OWNER', evidenceJson: { source: 'test' }, verifiedAt: new Date() } },
      },
    });
    const paidPlan = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'OPERATIONS', version: 1 } } });
    await prisma.subscription.updateMany({ where: { organizationId }, data: { planVersionId: paidPlan.id, startsAt: new Date('2020-01-01T00:00:00.000Z') } });

    await expect(prisma.$transaction((tx) => quotas.consume(tx, { organizationId, quotaCode: 'MAX_USERS', amount: 1000n, idempotencyKey: 'paid-user-capacity', resourceType: 'Membership', resourceId: crypto.randomUUID() }))).resolves.toMatchObject({ amount: 1000n, status: 'COMMITTED' });
    await expect(prisma.organizationQuotaUsage.findFirst({ where: { organizationId, quotaCode: 'MAX_USERS' } })).resolves.toBeNull();
    await expect(quotas.list(organizationId)).resolves.not.toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS' })]));
  });

  it('enforces the approved member capacity on new published versions despite a verified FairScale link', async () => {
    await prisma.billingCustomer.create({
      data: {
        id: crypto.randomUUID(),
        displayName: 'Verified FairScale customer with versioned quotas',
        status: 'VERIFIED',
        verifiedAt: new Date(),
        organizations: { create: { organizationId, role: 'OWNER', evidenceJson: { source: 'test' }, verifiedAt: new Date() } },
      },
    });
    const newPlan = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'OPERATIONS', version: 8 } } });
    await prisma.subscription.updateMany({ where: { organizationId }, data: { planVersionId: newPlan.id, startsAt: new Date('2020-01-01T00:00:00.000Z') } });

    await expect(prisma.$transaction((tx) => quotas.consume(tx, { organizationId, quotaCode: 'MAX_USERS', amount: 3n, idempotencyKey: 'versioned-paid-user-capacity', resourceType: 'Membership', resourceId: crypto.randomUUID() }))).resolves.toMatchObject({ amount: 3n, limit: 3n, status: 'COMMITTED' });
    await expect(prisma.$transaction((tx) => quotas.consume(tx, { organizationId, quotaCode: 'MAX_USERS', amount: 1n, idempotencyKey: 'versioned-paid-user-capacity-over', resourceType: 'Membership', resourceId: crypto.randomUUID() }))).rejects.toThrow('Quota capacity exceeded');
    await expect(quotas.list(organizationId)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', limit: '3' })]));
  });

  it('uses the FairScale included establishment capacity for paid plans', async () => {
    await prisma.billingCustomer.create({
      data: {
        id: crypto.randomUUID(),
        displayName: 'Verified FairScale customer',
        status: 'VERIFIED',
        verifiedAt: new Date(),
        organizations: { create: { organizationId, role: 'OWNER', evidenceJson: { source: 'test' }, verifiedAt: new Date() } },
      },
    });
    const paidPlan = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'BUSINESS', version: 1 } } });
    await prisma.subscription.updateMany({ where: { organizationId }, data: { planVersionId: paidPlan.id, startsAt: new Date('2020-01-01T00:00:00.000Z') } });

    await expect(prisma.$transaction((tx) => quotas.consume(tx, { organizationId, quotaCode: 'MAX_ESTABLISHMENTS', amount: 3n, idempotencyKey: 'paid-establishments-3', resourceType: 'Establishment', resourceId: crypto.randomUUID() }))).resolves.toMatchObject({ amount: 3n, limit: 3n, status: 'COMMITTED' });
    await expect(prisma.$transaction((tx) => quotas.consume(tx, { organizationId, quotaCode: 'MAX_ESTABLISHMENTS', amount: 1n, idempotencyKey: 'paid-establishments-over', resourceType: 'Establishment', resourceId: crypto.randomUUID() }))).rejects.toThrow('Quota capacity exceeded');
  });
});
