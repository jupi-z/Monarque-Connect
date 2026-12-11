import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createTestPool } from '../events/test-database.js';
import { seedReferenceData } from '../../prisma/seed.js';

type PriceRow = {
  plan_code: string;
  billing_period: 'MONTHLY' | 'YEARLY';
  currency: string;
  base_amount_minor: bigint;
  welcome_amount_minor: bigint;
  annual_discount_amount_minor: bigint;
  included_establishments: number;
  status: string;
  version: number;
};

describe('FairScale Phase 9.5 catalog schema', () => {
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_test';
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  beforeAll(async () => prisma.$connect());

  beforeEach(async () => {
    const pool = createTestPool();
    await pool.query('TRUNCATE TABLE billing_promotion_redemptions, billing_promotion_eligibilities, billing_quote_lines, billing_quotes, billing_customer_organizations, billing_customers, price_components, price_versions RESTART IDENTITY CASCADE');
    await pool.end();
  });

  afterAll(async () => prisma.$disconnect());

  it('seeds immutable USD price versions without changing historical EUR plan versions', async () => {
    await seedReferenceData(prisma);
    await seedReferenceData(prisma);

    const prices = await prisma.$queryRaw<PriceRow[]>`
      SELECT plan_code, billing_period, currency, base_amount_minor, welcome_amount_minor,
             annual_discount_amount_minor, included_establishments, status, version
      FROM price_versions
      ORDER BY plan_code, billing_period, version
    `;

    expect(prices).toHaveLength(24);
    expect(prices).toEqual(expect.arrayContaining([
      expect.objectContaining({ plan_code: 'CONNECT', billing_period: 'MONTHLY', version: 1, currency: 'USD', base_amount_minor: 0n, welcome_amount_minor: 0n, annual_discount_amount_minor: 0n, included_establishments: 1, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'CONNECT', billing_period: 'YEARLY', version: 2, currency: 'USD', base_amount_minor: 0n, welcome_amount_minor: 0n, annual_discount_amount_minor: 0n, included_establishments: 1, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'OPERATIONS', billing_period: 'MONTHLY', currency: 'USD', base_amount_minor: 1500n, welcome_amount_minor: 1275n, annual_discount_amount_minor: 0n, included_establishments: 1, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'OPERATIONS', billing_period: 'YEARLY', currency: 'USD', base_amount_minor: 18000n, welcome_amount_minor: 14400n, annual_discount_amount_minor: 3600n, included_establishments: 1, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'OPERATIONS', billing_period: 'MONTHLY', version: 2, currency: 'USD', base_amount_minor: 2500n, welcome_amount_minor: 2500n, annual_discount_amount_minor: 0n, included_establishments: 1, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'OPERATIONS', billing_period: 'YEARLY', version: 2, currency: 'USD', base_amount_minor: 30000n, welcome_amount_minor: 30000n, annual_discount_amount_minor: 0n, included_establishments: 1, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'BUSINESS', billing_period: 'MONTHLY', version: 1, currency: 'USD', base_amount_minor: 4500n, welcome_amount_minor: 3825n, annual_discount_amount_minor: 0n, included_establishments: 3, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'BUSINESS', billing_period: 'YEARLY', version: 1, currency: 'USD', base_amount_minor: 54000n, welcome_amount_minor: 43200n, annual_discount_amount_minor: 10800n, included_establishments: 3, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'BUSINESS', billing_period: 'MONTHLY', version: 2, currency: 'USD', base_amount_minor: 5500n, welcome_amount_minor: 5500n, annual_discount_amount_minor: 0n, included_establishments: 3, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'BUSINESS', billing_period: 'YEARLY', version: 2, currency: 'USD', base_amount_minor: 66000n, welcome_amount_minor: 66000n, annual_discount_amount_minor: 0n, included_establishments: 3, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'ENTERPRISE', billing_period: 'MONTHLY', version: 1, currency: 'USD', base_amount_minor: 18000n, welcome_amount_minor: 15300n, annual_discount_amount_minor: 0n, included_establishments: 10, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'ENTERPRISE', billing_period: 'YEARLY', version: 1, currency: 'USD', base_amount_minor: 216000n, welcome_amount_minor: 172800n, annual_discount_amount_minor: 43200n, included_establishments: 10, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'ENTERPRISE', billing_period: 'MONTHLY', version: 2, currency: 'USD', base_amount_minor: 15000n, welcome_amount_minor: 15000n, annual_discount_amount_minor: 0n, included_establishments: 5, status: 'ACTIVE' }),
      expect.objectContaining({ plan_code: 'ENTERPRISE', billing_period: 'YEARLY', version: 2, currency: 'USD', base_amount_minor: 180000n, welcome_amount_minor: 180000n, annual_discount_amount_minor: 0n, included_establishments: 5, status: 'ACTIVE' }),
    ]));

    const historical = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count FROM plan_versions WHERE currency = 'EUR'`;
    expect(historical[0]?.count).toBe(4n);
  }, 60000);

  it('publishes an establishment add-on for both billing cycles', async () => {
    await seedReferenceData(prisma);
    const addons = await prisma.$queryRaw<Array<{ billing_period: string; amount_minor: bigint; capacity_units: number; version: number }>>`
      SELECT pv.billing_period, pc.amount_minor, pc.capacity_units, pv.version
      FROM price_components pc
      JOIN price_versions pv ON pv.id = pc.price_version_id
      WHERE pc.code = 'ESTABLISHMENT' AND pv.plan_code = 'BUSINESS'
      ORDER BY pv.billing_period, pv.version
    `;
    expect(addons).toEqual([
      { billing_period: 'MONTHLY', amount_minor: 1000n, capacity_units: 1, version: 1 },
      { billing_period: 'MONTHLY', amount_minor: 800n, capacity_units: 1, version: 2 },
      { billing_period: 'MONTHLY', amount_minor: 800n, capacity_units: 1, version: 3 },
      { billing_period: 'YEARLY', amount_minor: 12000n, capacity_units: 1, version: 1 },
      { billing_period: 'YEARLY', amount_minor: 9600n, capacity_units: 1, version: 2 },
      { billing_period: 'YEARLY', amount_minor: 9600n, capacity_units: 1, version: 3 },
    ]);
  });

  it('seeds the approved add-on price grid as immutable unpublished drafts with quota mappings', async () => {
    await seedReferenceData(prisma);
    const drafts = await prisma.priceVersion.findMany({
      where: { version: 3 },
      include: { components: { orderBy: { code: 'asc' } } },
      orderBy: [{ planCode: 'asc' }, { billingPeriod: 'asc' }],
    });
    expect(drafts).toHaveLength(8);
    expect(drafts.every(({ status, publishedAt }) => status === 'DRAFT' && publishedAt === null)).toBe(true);
    expect(drafts.filter(({ planCode }) => planCode === 'CONNECT').every(({ components }) => components.length === 0)).toBe(true);
    for (const draft of drafts.filter(({ planCode }) => planCode !== 'CONNECT')) {
      const annualFactor = draft.billingPeriod === 'YEARLY' ? 12n : 1n;
      expect(draft.components).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'MEMBER', kind: 'QUOTA_ADDON', quotaCode: 'MAX_USERS', quotaAmount: 1n, amountMinor: 300n * annualFactor }),
        expect.objectContaining({ code: 'ESTABLISHMENT', kind: 'QUOTA_ADDON', quotaCode: 'MAX_ESTABLISHMENTS', quotaAmount: 1n, amountMinor: 800n * annualFactor }),
        expect.objectContaining({ code: 'STORAGE_5GB', kind: 'QUOTA_ADDON', quotaCode: 'MAX_STORAGE_BYTES', quotaAmount: 5_000_000_000n, amountMinor: 500n * annualFactor }),
        expect.objectContaining({ code: 'COMMERCIAL_DOCUMENTS_1000', kind: 'QUOTA_ADDON', quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', quotaAmount: 1_000n, amountMinor: 300n * annualFactor }),
        expect.objectContaining({ code: 'CATALOG_REFERENCES_10000', kind: 'QUOTA_ADDON', quotaCode: 'MAX_CATALOG_REFERENCES', quotaAmount: 10_000n, amountMinor: 500n * annualFactor }),
      ]));
    }
    const apiExtension = await prisma.priceComponent.findMany({ where: { code: { startsWith: 'API_' } } });
    expect(apiExtension).toHaveLength(0);
  }, 60000);

  it('enforces quota metadata for new add-on kinds without requiring it on historical price components', async () => {
    await seedReferenceData(prisma);
    const pool = createTestPool();
    try {
      const price = await prisma.priceVersion.findUniqueOrThrow({ where: { planCode_version_billingPeriod: { planCode: 'BUSINESS', version: 3, billingPeriod: 'MONTHLY' } }, select: { id: true } });
      const legacy = await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM price_components WHERE quota_code IS NULL AND quota_amount IS NULL");
      expect(legacy.rows[0]?.count).toBeGreaterThan(0);
      await expect(pool.query(
        `INSERT INTO price_components (id, price_version_id, code, kind, currency, amount_minor, capacity_units)
         VALUES ($1, $2, 'INVALID_QUOTA_ADDON', 'QUOTA_ADDON', 'USD', 100, 1)`,
        [randomUUID(), price.id],
      )).rejects.toMatchObject({ code: '23514' });
    } finally {
      await pool.end();
    }
  }, 60000);

  it('seeds USD plan versions matching every FairScale billing period', async () => {
    await seedReferenceData(prisma);
    const planVersions = await prisma.planVersion.findMany({ where: { currency: 'USD' }, select: { planCode: true, version: true, billingPeriod: true }, orderBy: [{ planCode: 'asc' }, { billingPeriod: 'asc' }, { version: 'asc' }] });
    expect(planVersions).toHaveLength(32);
    expect(planVersions).toEqual(expect.arrayContaining([
      { planCode: 'BUSINESS', version: 2, billingPeriod: 'MONTHLY' },
      { planCode: 'BUSINESS', version: 3, billingPeriod: 'YEARLY' },
      { planCode: 'BUSINESS', version: 6, billingPeriod: 'MONTHLY' },
      { planCode: 'BUSINESS', version: 7, billingPeriod: 'YEARLY' },
      { planCode: 'BUSINESS', version: 8, billingPeriod: 'MONTHLY' },
      { planCode: 'BUSINESS', version: 9, billingPeriod: 'YEARLY' },
      { planCode: 'ENTERPRISE', version: 2, billingPeriod: 'MONTHLY' },
      { planCode: 'ENTERPRISE', version: 3, billingPeriod: 'YEARLY' },
      { planCode: 'ENTERPRISE', version: 6, billingPeriod: 'MONTHLY' },
      { planCode: 'ENTERPRISE', version: 7, billingPeriod: 'YEARLY' },
      { planCode: 'ENTERPRISE', version: 8, billingPeriod: 'MONTHLY' },
      { planCode: 'ENTERPRISE', version: 9, billingPeriod: 'YEARLY' },
    ]));
    const publishedQuotaVersions = await prisma.planVersion.findMany({
      where: { productCode: 'MONARQUE_CONNECT', version: { in: [8, 9] } },
      include: { quotas: true },
      orderBy: [{ planCode: 'asc' }, { version: 'asc' }],
    });
    expect(publishedQuotaVersions).toHaveLength(8);
    expect(publishedQuotaVersions.every((version) => version.status === 'ACTIVE' && version.publishedAt?.toISOString() === '2026-12-07T00:00:00.000Z' && version.quotas.length === 6)).toBe(true);
  });

  it('preserves catalogue quota drafts while adding separate storage quota versions', async () => {
    await seedReferenceData(prisma);
    const connectMonthly = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'CONNECT', version: 6 } },
      include: { quotas: true },
    });
    expect(connectMonthly.status).toBe('DRAFT');
    expect(connectMonthly.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', unit: 'COUNT', mode: 'CAPACITY', limitValue: 2n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', unit: 'COUNT', mode: 'CAPACITY', limitValue: 1n }),
    ]));

    const operationsMonthly = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'OPERATIONS', version: 6 } },
      include: { quotas: true },
    });
    expect(operationsMonthly.status).toBe('DRAFT');
    expect(operationsMonthly.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', unit: 'COUNT', mode: 'CAPACITY', limitValue: 3n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', unit: 'COUNT', mode: 'CAPACITY', limitValue: 1n }),
      expect.objectContaining({ quotaCode: 'MAX_CATALOG_REFERENCES', unit: 'COUNT', mode: 'CAPACITY', limitValue: 1_000n }),
      expect.objectContaining({ quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', unit: 'COUNT', mode: 'PERIODIC', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: 500n }),
      expect.objectContaining({ quotaCode: 'MAX_STORAGE_BYTES', unit: 'BYTES', mode: 'CAPACITY', limitValue: 1_000_000_000n }),
      expect.objectContaining({ quotaCode: 'MAX_DOCUMENT_FILE_BYTES', unit: 'BYTES', mode: 'CAPACITY', limitValue: 10_000_000n }),
    ]));

    const businessMonthly = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'BUSINESS', version: 6 } },
      include: { quotas: true },
    });
    expect(businessMonthly.status).toBe('DRAFT');
    expect(businessMonthly.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', limitValue: 8n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', limitValue: 3n }),
    ]));
    const enterpriseAnnual = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'ENTERPRISE', version: 7 } },
      include: { quotas: true },
    });
    expect(enterpriseAnnual.status).toBe('DRAFT');
    expect(enterpriseAnnual.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', unit: 'COUNT', mode: 'CAPACITY', limitValue: 20n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', unit: 'COUNT', mode: 'CAPACITY', limitValue: 5n }),
      expect.objectContaining({ quotaCode: 'MAX_CATALOG_REFERENCES', limitValue: 50_000n }),
      expect.objectContaining({ quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: 15_000n }),
      expect.objectContaining({ quotaCode: 'MAX_STORAGE_BYTES', unit: 'BYTES', limitValue: 20_000_000_000n }),
      expect.objectContaining({ quotaCode: 'MAX_DOCUMENT_FILE_BYTES', unit: 'BYTES', limitValue: 50_000_000n }),
    ]));
    const operationsCompleteMonthly = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'OPERATIONS', version: 8 } },
      include: { quotas: true },
    });
    const operationsCompleteAnnual = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'OPERATIONS', version: 9 } },
      include: { quotas: true },
    });
    expect(operationsCompleteMonthly).toMatchObject({ status: 'ACTIVE', publishedAt: new Date('2026-12-07T00:00:00.000Z') });
    expect(operationsCompleteAnnual).toMatchObject({ status: 'ACTIVE', publishedAt: new Date('2026-12-07T00:00:00.000Z') });
    expect(operationsCompleteMonthly.quotas).toHaveLength(6);
    expect(operationsCompleteAnnual.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_STORAGE_BYTES', limitValue: 1_000_000_000n }),
      expect.objectContaining({ quotaCode: 'MAX_DOCUMENT_FILE_BYTES', limitValue: 10_000_000n }),
    ]));
    const operationsLegacyDraft = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'OPERATIONS', version: 4 } },
      include: { quotas: true },
    });
    expect(operationsLegacyDraft.status).toBe('DRAFT');
    expect(operationsLegacyDraft.billingPeriod).toBe('MONTHLY');
    expect(operationsLegacyDraft.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', limitValue: 3n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', limitValue: 1n }),
      expect.objectContaining({ quotaCode: 'MAX_CATALOG_REFERENCES', limitValue: 1_000n }),
      expect.objectContaining({ quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: 500n }),
    ]));
    expect(operationsLegacyDraft.quotas.some(({ quotaCode }) => quotaCode === 'MAX_STORAGE_BYTES' || quotaCode === 'MAX_DOCUMENT_FILE_BYTES')).toBe(false);

    const operationsLegacyAnnualDraft = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'OPERATIONS', version: 5 } },
      include: { quotas: true },
    });
    expect(operationsLegacyAnnualDraft.status).toBe('DRAFT');
    expect(operationsLegacyAnnualDraft.billingPeriod).toBe('YEARLY');
    expect(operationsLegacyAnnualDraft.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', limitValue: 3n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', limitValue: 1n }),
      expect.objectContaining({ quotaCode: 'MAX_CATALOG_REFERENCES', limitValue: 1_000n }),
      expect.objectContaining({ quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: 500n }),
    ]));
    expect(operationsLegacyAnnualDraft.quotas.some(({ quotaCode }) => quotaCode === 'MAX_STORAGE_BYTES' || quotaCode === 'MAX_DOCUMENT_FILE_BYTES')).toBe(false);

    const legacyBusiness = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'BUSINESS', version: 2 } },
      include: { quotas: true },
    });
    expect(legacyBusiness.quotas.some(({ quotaCode }) => quotaCode === 'MAX_CATALOG_REFERENCES')).toBe(false);
    expect(legacyBusiness.quotas.some(({ quotaCode }) => quotaCode === 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY')).toBe(false);
    expect(legacyBusiness.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', limitValue: 50n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', limitValue: 10n }),
    ]));

    const legacyConnect = await prisma.planVersion.findUniqueOrThrow({
      where: { planCode_version: { planCode: 'CONNECT', version: 2 } },
      include: { quotas: true },
    });
    expect(legacyConnect.quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', limitValue: 5n }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', limitValue: 1n }),
    ]));
  });

  it('seeds the approved member and establishment capacities across every future Connect draft', async () => {
    await seedReferenceData(prisma);
    const expected = [
      { planCode: 'CONNECT', members: 2n, establishments: 1n },
      { planCode: 'OPERATIONS', members: 3n, establishments: 1n },
      { planCode: 'BUSINESS', members: 8n, establishments: 3n },
      { planCode: 'ENTERPRISE', members: 20n, establishments: 5n },
    ] as const;
    const versions = [4, 5, 6, 7] as const;

    for (const { planCode, members, establishments } of expected) {
      for (const version of versions) {
        const plan = await prisma.planVersion.findUniqueOrThrow({
          where: { planCode_version: { planCode, version } },
          include: { quotas: true },
        });
        expect(plan.status).toBe('DRAFT');
        expect(plan.productCode).toBe('MONARQUE_CONNECT');
        expect(plan.quotas).toEqual(expect.arrayContaining([
          expect.objectContaining({ quotaCode: 'MAX_USERS', unit: 'COUNT', mode: 'CAPACITY', limitValue: members }),
          expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', unit: 'COUNT', mode: 'CAPACITY', limitValue: establishments }),
        ]));
      }
    }
  });

  it('fails safely rather than overwriting a conflicting versioned quota', async () => {
    await seedReferenceData(prisma);
    const plan = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'BUSINESS', version: 6 } }, select: { id: true } });
    await prisma.planVersionQuota.update({
      where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: 'MAX_CATALOG_REFERENCES' } },
      data: { limitValue: 999n },
    });

    try {
      await expect(seedReferenceData(prisma)).rejects.toThrow('Seeded quota MAX_CATALOG_REFERENCES conflicts with the approved CAPACITY');
      await expect(prisma.planVersionQuota.findUniqueOrThrow({ where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: 'MAX_CATALOG_REFERENCES' } } })).resolves.toMatchObject({ limitValue: 999n });
    } finally {
      await prisma.planVersionQuota.update({
        where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode: 'MAX_CATALOG_REFERENCES' } },
        data: { limitValue: 10_000n },
      });
    }
  }, 60000);

  it.each([
    { quotaCode: 'MAX_USERS', approvedLimit: 2n, conflictingLimit: 9n },
    { quotaCode: 'MAX_ESTABLISHMENTS', approvedLimit: 1n, conflictingLimit: 9n },
  ])('does not overwrite a conflicting $quotaCode capacity in a future Connect draft', async ({ quotaCode, approvedLimit, conflictingLimit }) => {
    await seedReferenceData(prisma);
    const plan = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'CONNECT', version: 6 } }, select: { id: true } });
    await prisma.planVersionQuota.update({
      where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode } },
      data: { limitValue: conflictingLimit },
    });

    try {
      await expect(seedReferenceData(prisma)).rejects.toThrow(`Seeded quota ${quotaCode} conflicts with the approved CAPACITY`);
      await expect(prisma.planVersionQuota.findUniqueOrThrow({ where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode } } })).resolves.toMatchObject({ limitValue: conflictingLimit });
    } finally {
      await prisma.planVersionQuota.update({
        where: { planVersionId_quotaCode: { planVersionId: plan.id, quotaCode } },
        data: { limitValue: approvedLimit },
      });
    }
  }, 60000);

  it('does not rewrite a published FairScale price when the seed is replayed', async () => {
    await seedReferenceData(prisma);
    const price = await prisma.priceVersion.findUniqueOrThrow({ where: { planCode_version_billingPeriod: { planCode: 'BUSINESS', version: 1, billingPeriod: 'MONTHLY' } } });
    await prisma.priceVersion.update({ where: { id: price.id }, data: { baseAmountMinor: 9999n } });
    await seedReferenceData(prisma);
    await expect(prisma.priceVersion.findUniqueOrThrow({ where: { id: price.id } })).resolves.toMatchObject({ baseAmountMinor: 9999n });
  }, 60000);

  it('fails safely when an existing v2 row conflicts with the approved tariff', async () => {
    await seedReferenceData(prisma);
    const price = await prisma.priceVersion.findUniqueOrThrow({ where: { planCode_version_billingPeriod: { planCode: 'BUSINESS', version: 2, billingPeriod: 'MONTHLY' } } });
    await prisma.priceVersion.update({ where: { id: price.id }, data: { baseAmountMinor: 9999n } });

    await expect(seedReferenceData(prisma)).rejects.toThrow('conflicts with the approved BUSINESS/MONTHLY tariff');
    await expect(prisma.priceVersion.findUniqueOrThrow({ where: { id: price.id } })).resolves.toMatchObject({ baseAmountMinor: 9999n });
  }, 60000);
});
