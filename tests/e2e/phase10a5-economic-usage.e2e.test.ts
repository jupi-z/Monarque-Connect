import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportPKCS8, exportSPKI } from 'jose';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ProblemDetailsFilter } from '../../src/http/problem-details.filter.js';
import { seedReferenceData } from '../../prisma/seed.js';

describe('platform economic usage report', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let reviewerToken: string;
  let secondReviewerToken: string;
  let ownerToken: string;
  let organizationId: string;
  let otherOrganizationId: string;
  let costOrganizationId: string;
  let ownerUserId: string;
  let platformAdminUserId: string;
  const from = '2026-12-01T00:00:00.000Z';
  const to = '2027-01-01T00:00:00.000Z';

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_economic_usage_e2e';
    process.env.JWT_ISSUER = 'monarque-connect-economic-usage-e2e';
    process.env.JWT_AUDIENCE = 'monarque-connect-api';
    process.env.JWT_KEY_ID = 'economic-usage-e2e';
    process.env.JWT_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
    process.env.JWT_PUBLIC_KEY_PEM = await exportSPKI(publicKey);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    prisma = app.get(PrismaService);
    await seedReferenceData(prisma);

    const server = app.getHttpServer() as Server;
    const admin = await registerAndLogin(server, `economic-admin-${randomUUID()}@example.test`);
    adminToken = admin.token;
    platformAdminUserId = (await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: admin.email }, select: { id: true } })).id;
    const reviewer = await registerAndLogin(server, `economic-reviewer-${randomUUID()}@example.test`);
    reviewerToken = reviewer.token;
    const reviewerUserId = (await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: reviewer.email }, select: { id: true } })).id;
    const secondReviewer = await registerAndLogin(server, `economic-reviewer-two-${randomUUID()}@example.test`);
    secondReviewerToken = secondReviewer.token;
    const secondReviewerId = (await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: secondReviewer.email }, select: { id: true } })).id;
    app.get(ConfigService).set('PLATFORM_ADMIN_USER_IDS', [platformAdminUserId, reviewerUserId, secondReviewerId]);

    const owner = await registerAndLogin(server, `economic-owner-${randomUUID()}@example.test`);
    ownerToken = owner.token;
    ownerUserId = (await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: owner.email }, select: { id: true } })).id;
    const created = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Economic usage tenant', handle: `economic-${randomUUID().slice(0, 10)}`,
      defaultCurrency: 'CDF', establishmentName: 'Siège',
    }).expect(201));
    organizationId = created.id;

    const currentConnectSubscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId, productCode: 'MONARQUE_CONNECT' }, select: { planVersionId: true } });
    await expect(prisma.planVersionQuota.findMany({ where: { planVersionId: currentConnectSubscription.planVersionId }, orderBy: { quotaCode: 'asc' }, select: { quotaCode: true, limitValue: true } })).resolves.toEqual(expect.arrayContaining([
      { quotaCode: 'MAX_CATALOG_REFERENCES', limitValue: 25n },
      { quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', limitValue: 0n },
      { quotaCode: 'MAX_DOCUMENT_FILE_BYTES', limitValue: 2_000_000n },
    ]));
    const quotaMonth = new Date().toISOString().slice(0, 7);
    await prisma.organizationQuotaUsage.createMany({ data: [
      { id: randomUUID(), organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: 'MAX_CATALOG_REFERENCES', periodKey: 'CURRENT', limitValue: 25n, usedValue: 7n, reservedValue: 2n },
      { id: randomUUID(), organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', periodKey: quotaMonth, limitValue: 1000n, usedValue: 12n, reservedValue: 3n },
    ] });

    await createAvailableDocument(prisma, organizationId, ownerUserId, 'MONARQUE_CONNECT', 1234n);
    await createAvailableDocument(prisma, organizationId, ownerUserId, 'ZAMUREK', 5432n);
    const establishment = await prisma.establishment.findFirstOrThrow({ where: { organizationId }, select: { id: true } });
    const activityAt = new Date(from);
    const createOrder = (targetOrganizationId: string, productCode: string, createdAt: Date) => prisma.salesOrder.create({ data: {
      id: randomUUID(), organizationId: targetOrganizationId, establishmentId: establishment.id, productCode,
      number: `EU-${randomUUID().slice(0, 12)}`, currency: 'CDF', totalNet: '0', totalTax: '0', totalGross: '0', createdAt,
    } });
    const createInvoice = async (targetOrganizationId: string, productCode: string, createdAt: Date) => {
      const invoice = await prisma.invoice.create({ data: {
        id: randomUUID(), organizationId: targetOrganizationId, establishmentId: establishment.id, productCode,
        number: `EI-${randomUUID().slice(0, 12)}`, currency: 'CDF', totalNet: '0', totalTax: '0', totalGross: '0', createdAt,
      } });
      await prisma.paymentRecord.create({ data: {
        id: randomUUID(), organizationId: targetOrganizationId, establishmentId: establishment.id,
        productCode, invoiceId: invoice.id, amount: '0', currency: 'CDF', methodCode: 'CASH', recordedAt: createdAt,
      } });
    };
    await createOrder(organizationId, 'MONARQUE_CONNECT', activityAt);
    await createInvoice(organizationId, 'MONARQUE_CONNECT', activityAt);
    await createInvoice(organizationId, 'ZAMUREK', activityAt);
    await createOrder(organizationId, 'MONARQUE_CONNECT', new Date('2026-11-30T23:59:59.999Z'));
    const other = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Other economic tenant', handle: `economic-other-${randomUUID().slice(0, 10)}`,
      defaultCurrency: 'CDF', establishmentName: 'Siège',
    }).expect(201));
    otherOrganizationId = other.id;
    await createAvailableDocument(prisma, otherOrganizationId, ownerUserId, 'MONARQUE_CONNECT', 9876n);
    const otherEstablishment = await prisma.establishment.findFirstOrThrow({ where: { organizationId: otherOrganizationId }, select: { id: true } });
    await prisma.salesOrder.create({ data: {
      id: randomUUID(), organizationId: otherOrganizationId, establishmentId: otherEstablishment.id,
      productCode: 'MONARQUE_CONNECT', number: `EO-${randomUUID().slice(0, 12)}`, currency: 'CDF',
      totalNet: '0', totalTax: '0', totalGross: '0', createdAt: activityAt,
    } });
    const costOrganization = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Cost ledger synthetic tenant', handle: `economic-cost-${randomUUID().slice(0, 10)}`,
      defaultCurrency: 'CDF', establishmentName: 'Siège',
    }).expect(201));
    costOrganizationId = costOrganization.id;
  });

  afterAll(async () => { if (app) await app.close(); });

  it('restricts the report to a configured platform administrator', async () => {
    const server = app.getHttpServer() as Server;
    const url = `/api/v1/platform/economics/organizations/${organizationId}/usage?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    await request(server).get(url).expect(401);
    await request(server).get(url).set('Authorization', `Bearer ${ownerToken}`).expect(403);
  });

  it('exposes only a bounded minimal organization directory to platform administrators', async () => {
    const server = app.getHttpServer() as Server;
    const base = '/api/v1/platform/organizations';
    await request(server).get(base).expect(401);
    await request(server).get(base).set('Authorization', `Bearer ${ownerToken}`).expect(403);
    await request(server).get(base).set('Authorization', `Bearer ${adminToken}`).query({ q: 'E', limit: 101 }).expect(400);
    await request(server).get(base).set('Authorization', `Bearer ${adminToken}`).query({ q: ' ' }).expect(400);

    const first = bodyOf<{
      organizations: Array<{ id: string; name: string; handle: string; status: string; createdAt: string }>;
      limit: number; nextCursor: string | null;
    }>(await request(server).get(base).set('Authorization', `Bearer ${adminToken}`).query({ q: 'economic', limit: 1 }).expect(200));
    expect(first).toMatchObject({ limit: 1 });
    expect(first.organizations).toHaveLength(1);
    const firstOrganization = first.organizations[0];
    if (!firstOrganization) throw new Error('Expected the first organization page to contain an item.');
    expect(firstOrganization.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(firstOrganization.name.length).toBeGreaterThan(0);
    expect(typeof firstOrganization.handle).toBe('string');
    expect(firstOrganization.handle).toContain('economic');
    expect(firstOrganization.status).toBe('ACTIVE');
    expect(Object.keys(firstOrganization).sort()).toEqual(['createdAt', 'handle', 'id', 'name', 'status']);
    expect(first.nextCursor).toBe(firstOrganization.id);

    const second = bodyOf<{ organizations: Array<{ id: string }>; nextCursor: string | null }>(await request(server)
      .get(base).set('Authorization', `Bearer ${adminToken}`).query({ q: 'economic', after: first.nextCursor, limit: 1 }).expect(200));
    expect(second.organizations).toHaveLength(1);
    const secondOrganization = second.organizations[0];
    if (!secondOrganization) throw new Error('Expected the second organization page to contain an item.');
    expect(secondOrganization.id).not.toBe(firstOrganization.id);
  });

  it('returns tenant-scoped resource measurements and explicitly leaves costs unmeasured', async () => {
    const server = app.getHttpServer() as Server;
    const response = await request(server).get(`/api/v1/platform/economics/organizations/${organizationId}/usage`)
      .query({ from, to }).set('Authorization', `Bearer ${adminToken}`).expect(200);
    const report = bodyOf<{
      schemaVersion: number;
      organizationId: string;
      measuredAt: string;
      sharedOrganizationResources: {
        attribution: string; activeMembers: number; activeEstablishments: number;
        currentEffectiveCapacityLimits: { attribution: string; quotas: Array<{ quotaCode: string; unit: string; limit: string; used: string; available: string }>; interpretation: string };
      };
      byProduct: Array<{
        productCode: string;
        currentAvailableDocumentStorage: { objectCount: number; bytes: string };
        effectiveQuotaUsage: {
          asOf: string; attribution: string;
          trackedQuotas: Array<{ quotaCode: string; limit: string; used: string; reserved: string; available: string }>;
          perFileLimits: Array<{ quotaCode: string; maximum: string }>;
          interpretation: string;
        };
        businessActivityRecordsInPeriod: {
          salesOrdersCreated: number; invoicesCreated: number; paymentsRecorded: number;
          posSalesConfirmed: number; cashMovementsOccurred: number; inventoryMovementsOccurred: number;
          attribution: string; interpretation: string;
        };
        providerCosts?: unknown;
      }>;
      providerCosts: { status: string };
      contributionMargin: { status: string };
      measurementCoverage: Array<{
        metricCode: string; status: string; scope: string; measurementWindow: string; source: string; limitation: string;
      }>;
      unmeasuredResources: string[];
    }>(response);
    expect(report.schemaVersion).toBe(6);
    expect(report.organizationId).toBe(organizationId);
    expect(report.sharedOrganizationResources).toMatchObject({ attribution: 'ORGANIZATION_SHARED', activeMembers: 1, activeEstablishments: 1 });
    expect(report.sharedOrganizationResources.currentEffectiveCapacityLimits.attribution).toBe('ORGANIZATION_SHARED_EFFECTIVE_CAPACITY');
    expect(report.sharedOrganizationResources.currentEffectiveCapacityLimits.quotas).toEqual([
      { quotaCode: 'MAX_ESTABLISHMENTS', unit: 'COUNT', limit: '1', used: '1', available: '0' },
      { quotaCode: 'MAX_USERS', unit: 'COUNT', limit: '2', used: '1', available: '1' },
    ]);
    expect(report.byProduct.find(({ productCode }) => productCode === 'MONARQUE_CONNECT')?.currentAvailableDocumentStorage).toEqual({ objectCount: 1, bytes: '1234', unit: 'BYTE_SI' });
    expect(report.byProduct.find(({ productCode }) => productCode === 'ZAMUREK')?.currentAvailableDocumentStorage).toEqual({ objectCount: 1, bytes: '5432', unit: 'BYTE_SI' });
    expect(report.byProduct.find(({ productCode }) => productCode === 'MONARQUE_CONNECT')?.businessActivityRecordsInPeriod).toEqual({
      salesOrdersCreated: 1, invoicesCreated: 1, paymentsRecorded: 1, posSalesConfirmed: 0,
      cashMovementsOccurred: 0, inventoryMovementsOccurred: 0, attribution: 'PRODUCT_SCOPED_CANONICAL_ROWS',
      interpretation: 'Entity counts are separate workload indicators; do not sum them into unique operations or infer revenue or provider cost.',
    });
    expect(report.byProduct.find(({ productCode }) => productCode === 'ZAMUREK')?.businessActivityRecordsInPeriod).toMatchObject({
      salesOrdersCreated: 0, invoicesCreated: 1, paymentsRecorded: 1,
    });
    const connectQuotaUsage = report.byProduct.find(({ productCode }) => productCode === 'MONARQUE_CONNECT')?.effectiveQuotaUsage;
    expect(connectQuotaUsage).toMatchObject({ attribution: 'CURRENT_EFFECTIVE_PRODUCT_SUBSCRIPTION' });
    expect(connectQuotaUsage?.asOf).toBe(report.measuredAt);
    expect(connectQuotaUsage?.trackedQuotas).toEqual(expect.arrayContaining([
      { quotaCode: 'MAX_CATALOG_REFERENCES', unit: 'COUNT', mode: 'CAPACITY', limit: '25', used: '7', reserved: '2', available: '16', periodKey: 'CURRENT' },
      { quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', unit: 'COUNT', mode: 'PERIODIC', limit: '0', used: '12', reserved: '3', available: '-15', periodKey: new Date().toISOString().slice(0, 7) },
    ]));
    expect(connectQuotaUsage?.perFileLimits).toEqual([{ quotaCode: 'MAX_DOCUMENT_FILE_BYTES', unit: 'BYTES', maximum: '2000000' }]);
    expect(report.byProduct.find(({ productCode }) => productCode === 'ZAMUREK')?.effectiveQuotaUsage).toMatchObject({
      attribution: 'CURRENT_EFFECTIVE_PRODUCT_SUBSCRIPTION', trackedQuotas: [], perFileLimits: [],
    });
    expect(report.providerCosts.status).toBe('NOT_MEASURED');
    expect(report.contributionMargin.status).toBe('NOT_MEASURED');
    expect(report.measurementCoverage).toEqual(expect.arrayContaining([
      expect.objectContaining({ metricCode: 'EFFECTIVE_QUOTA_CONSUMPTION', status: 'MEASURED', scope: 'PRODUCT_AND_ORGANIZATION_SHARED', measurementWindow: 'AS_OF_MEASURED_AT' }),
      expect.objectContaining({ metricCode: 'LOGICAL_DOCUMENT_STORAGE', status: 'MEASURED', scope: 'PRODUCT' }),
      expect.objectContaining({ metricCode: 'VERIFIED_PROVIDER_COST_EVIDENCE', status: 'NOT_MEASURED', scope: 'PRODUCT_AND_ORGANIZATION_SHARED' }),
      expect.objectContaining({ metricCode: 'THIRD_PARTY_API_REQUESTS', status: 'NOT_MEASURED', measurementWindow: 'NOT_AVAILABLE' }),
      expect.objectContaining({ metricCode: 'PROVIDER_BILLED_STORAGE', status: 'NOT_MEASURED' }),
    ]));
    expect(report.unmeasuredResources).toEqual(report.measurementCoverage.filter(({ status }) => status === 'NOT_MEASURED').map(({ metricCode }) =>
      metricCode === 'THIRD_PARTY_API_REQUESTS' ? 'API_REQUESTS' : metricCode));
    expect(JSON.stringify(report)).not.toContain('synthetic.pdf');
    expect(JSON.stringify(report)).not.toContain(ownerUserId);

    const other = bodyOf<typeof report>(await request(server).get(`/api/v1/platform/economics/organizations/${otherOrganizationId}/usage`)
      .query({ from, to }).set('Authorization', `Bearer ${adminToken}`).expect(200));
    expect(other.byProduct.find(({ productCode }) => productCode === 'MONARQUE_CONNECT')?.currentAvailableDocumentStorage).toEqual({ objectCount: 1, bytes: '9876', unit: 'BYTE_SI' });
    expect(other.byProduct.find(({ productCode }) => productCode === 'MONARQUE_CONNECT')?.businessActivityRecordsInPeriod?.salesOrdersCreated).toBe(1);
    expect(other.byProduct.find(({ productCode }) => productCode === 'ZAMUREK')?.businessActivityRecordsInPeriod).toMatchObject({
      salesOrdersCreated: 0, invoicesCreated: 0, paymentsRecorded: 0,
    });
  });

  it('rejects invalid, reversed, and excessive UTC measurement periods', async () => {
    const server = app.getHttpServer() as Server;
    const base = `/api/v1/platform/economics/organizations/${organizationId}/usage`;
    const auth = { Authorization: `Bearer ${adminToken}` };
    await request(server).get(base).set(auth).query({ from: '2026-12-01T00:00:00+02:00', to }).expect(400);
    await request(server).get(base).set(auth).query({ from: to, to: from }).expect(400);
    await request(server).get(base).set(auth).query({ from: '2025-01-01T00:00:00.000Z', to }).expect(400);
  });

  it('does not return an empty report for an unknown tenant', async () => {
    const server = app.getHttpServer() as Server;
    await request(server).get(`/api/v1/platform/economics/organizations/${randomUUID()}/usage`)
      .set('Authorization', `Bearer ${adminToken}`).query({ from, to }).expect(404);
  });

  it('records provider cost evidence, enforces independent review, deduplicates, and reports only verified direct costs', async () => {
    const server = app.getHttpServer() as Server;
    const base = '/api/v1/platform/economics/cost-records';
    const auth = { Authorization: `Bearer ${adminToken}` };
    const sourceHash = 'b'.repeat(64);
    const evidenceHash = 'c'.repeat(64);
    await request(server).post(base).set({ ...auth, 'Idempotency-Key': 'cost-category-null' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: 'a'.repeat(64), periodStart: from, periodEnd: to,
      amount: '1.000000', currency: 'USD', allocationScope: 'PLATFORM_OVERHEAD', costCategory: null,
      evidenceSha256: 'd'.repeat(64), evidenceReference: 'vault-record/economic-test-null-category',
    }).expect(400);
    const record = bodyOf<{ id: string; amount: string; status: string; costCategory: string; createdByUserId: string }>(await request(server).post(base).set({ ...auth, 'Idempotency-Key': 'cost-record-create-1' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: sourceHash, periodStart: from, periodEnd: to,
      amount: '125.340000', currency: 'USD', allocationScope: 'DIRECT_ORG_PRODUCT', costCategory: 'COMPUTE',
      organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', evidenceSha256: evidenceHash,
      evidenceReference: 'vault-record/economic-test-001',
    }).expect(201));
    expect(record).toMatchObject({ amount: '125.340000', currency: 'USD', costCategory: 'COMPUTE', status: 'PENDING_REVIEW' });
    expect(typeof record.createdByUserId).toBe('string');
    await request(server).post(`${base}/${record.id}/review`).set({ ...auth, 'Idempotency-Key': 'cost-review-self' }).send({ decision: 'VERIFIED', reason: 'Self review must be refused' }).expect(409);
    const replay = bodyOf<{ id: string }>(await request(server).post(base).set({ ...auth, 'Idempotency-Key': 'cost-record-create-1' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: sourceHash, periodStart: from, periodEnd: to,
      amount: '125.340000', currency: 'USD', allocationScope: 'DIRECT_ORG_PRODUCT', costCategory: 'COMPUTE',
      organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', evidenceSha256: evidenceHash,
      evidenceReference: 'vault-record/economic-test-001',
    }).expect(201));
    expect(replay.id).toBe(record.id);
    await request(server).post(base).set({ ...auth, 'Idempotency-Key': 'cost-record-conflict-1' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: sourceHash, periodStart: from, periodEnd: to,
      amount: '126.000000', currency: 'USD', allocationScope: 'DIRECT_ORG_PRODUCT',
      organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', evidenceSha256: evidenceHash,
      evidenceReference: 'vault-record/economic-test-001',
    }).expect(409);
    await request(server).post(base).set({ ...auth, 'Idempotency-Key': 'cost-record-create-1' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: sourceHash, periodStart: from, periodEnd: to,
      amount: '125.340000', currency: 'USD', allocationScope: 'DIRECT_ORG_PRODUCT', costCategory: 'OBJECT_STORAGE',
      organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', evidenceSha256: evidenceHash,
      evidenceReference: 'vault-record/economic-test-001',
    }).expect(409);

    const reviews = await Promise.all([
      request(server).post(`${base}/${record.id}/review`).set({ Authorization: `Bearer ${reviewerToken}`, 'Idempotency-Key': 'cost-review-a' }).send({ decision: 'VERIFIED', reason: 'Evidence checked independently' }),
      request(server).post(`${base}/${record.id}/review`).set({ Authorization: `Bearer ${secondReviewerToken}`, 'Idempotency-Key': 'cost-review-b' }).send({ decision: 'VERIFIED', reason: 'Evidence checked independently' }),
    ]);
    expect(reviews.map((response) => response.status).sort()).toEqual([200, 409]);
    const winnerIndex = reviews.findIndex((response) => response.status === 200);
    const winningToken = winnerIndex === 0 ? reviewerToken : secondReviewerToken;
    const winningKey = winnerIndex === 0 ? 'cost-review-a' : 'cost-review-b';
    await request(server).post(`${base}/${record.id}/review`).set({ Authorization: `Bearer ${winningToken}`, 'Idempotency-Key': winningKey }).send({ decision: 'VERIFIED', reason: 'Evidence checked independently' }).expect(200);

    const list = bodyOf<{ records: Array<{ id: string; status: string; costCategory: string }> }>(await request(server).get(base).set(auth).query({ from, to, status: 'VERIFIED' }).expect(200));
    expect(list.records.some((entry) => entry.id === record.id && entry.status === 'VERIFIED' && entry.costCategory === 'COMPUTE')).toBe(true);
    const report = bodyOf<{ providerCosts: { status: string; verifiedDirectCosts: Array<{ productCode: string; costCategory: string; currency: string; amount: string }> }; contributionMargin: { status: string } }>(
      await request(server).get(`/api/v1/platform/economics/organizations/${costOrganizationId}/usage`).set(auth).query({ from, to }).expect(200),
    );
    expect(report.providerCosts.status).toBe('PARTIALLY_MEASURED');
    expect(report.providerCosts.verifiedDirectCosts).toContainEqual({ productCode: 'MONARQUE_CONNECT', costCategory: 'COMPUTE', currency: 'USD', amount: '125.340000' });
    expect(report.contributionMargin.status).toBe('NOT_MEASURED');
    expect(await prisma.auditEvent.count({ where: { targetType: 'EconomicCostRecord', targetId: record.id } })).toBe(2);
    expect(await prisma.outboxEvent.count({ where: { aggregateType: 'EconomicCostRecord', aggregateId: record.id } })).toBe(2);
    await expect(prisma.economicCostRecord.update({ where: { id: record.id }, data: { amount: '1.000000' } })).rejects.toThrow();
    await expect(prisma.economicCostRecord.update({ where: { id: record.id }, data: { costCategory: 'DATABASE' } })).rejects.toThrow();
    await expect(prisma.economicCostRecord.delete({ where: { id: record.id } })).rejects.toThrow();

    const rejected = bodyOf<{ id: string; costCategory: string }>(await request(server).post(base).set({ ...auth, 'Idempotency-Key': 'cost-record-reject' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: 'f'.repeat(64), periodStart: from, periodEnd: to,
      amount: '-2.000000', currency: 'CDF', allocationScope: 'DIRECT_ORG_PRODUCT',
      organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', evidenceSha256: '9'.repeat(64),
      evidenceReference: 'vault-record/economic-test-rejected',
    }).expect(201));
    expect(rejected.costCategory).toBe('UNSPECIFIED');
    const rejectedResult = bodyOf<{ status: string }>(await request(server).post(`${base}/${rejected.id}/review`)
      .set({ Authorization: `Bearer ${reviewerToken}`, 'Idempotency-Key': 'cost-review-reject' })
      .send({ decision: 'REJECTED', reason: 'Evidence does not support this line' }).expect(200));
    expect(rejectedResult.status).toBe('REJECTED');

    await request(server).post(`${base}/${rejected.id}/review`)
      .set({ Authorization: `Bearer ${winningToken}`, 'Idempotency-Key': winningKey })
      .send({ decision: 'REJECTED', reason: 'Reuse another record review key' }).expect(409);
    expect((await prisma.economicCostRecord.findUniqueOrThrow({ where: { id: rejected.id } })).status).toBe('REJECTED');
  });

  it('summarizes only fully contained verified cost evidence by scope and currency', async () => {
    const server = app.getHttpServer() as Server;
    const base = '/api/v1/platform/economics/cost-records';
    const summaryUrl = '/api/v1/platform/economics/cost-summary';
    const auth = { Authorization: `Bearer ${adminToken}` };
    const periodStart = new Date(Date.UTC(2030, 0, 1) + Math.floor(Math.random() * 365 * 24 * 60 * 60 * 1000));
    const periodEnd = new Date(periodStart.getTime() + 60 * 60 * 1000);
    const fromAt = new Date(periodStart.getTime() - 60 * 60 * 1000).toISOString();
    const toAt = new Date(periodEnd.getTime() + 60 * 60 * 1000).toISOString();
    let sequence = 0;

    const record = async (scope: 'DIRECT_ORG_PRODUCT' | 'SHARED_UNALLOCATED' | 'PLATFORM_OVERHEAD', currency: string, amount: string, start = periodStart, end = periodEnd, verify = true, costCategory: 'COMPUTE' | 'DATABASE' | 'OBJECT_STORAGE' | 'NETWORK_EGRESS' | 'UNSPECIFIED' = 'UNSPECIFIED') => {
      sequence += 1;
      const uniqueHash = randomUUID().replaceAll('-', '').padEnd(64, '0');
      const created = bodyOf<{ id: string }>(await request(server).post(base)
        .set({ ...auth, 'Idempotency-Key': `cost-summary-create-${uniqueHash}` })
        .send({
          providerCode: 'SUMMARY_FIXTURE', sourceKeySha256: uniqueHash,
          periodStart: start.toISOString(), periodEnd: end.toISOString(), amount, currency,
          allocationScope: scope, costCategory,
          ...(scope === 'DIRECT_ORG_PRODUCT' ? { organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT' } : {}),
          evidenceSha256: uniqueHash, evidenceReference: `synthetic-summary/${sequence}`,
        }).expect(201));
      if (verify) {
        await request(server).post(`${base}/${created.id}/review`)
          .set({ Authorization: `Bearer ${reviewerToken}`, 'Idempotency-Key': `cost-summary-review-${uniqueHash}` })
          .send({ decision: 'VERIFIED', reason: 'Synthetic evidence verified' }).expect(200);
      }
    };

    await record('DIRECT_ORG_PRODUCT', 'USD', '100.250000', periodStart, periodEnd, true, 'COMPUTE');
    await record('DIRECT_ORG_PRODUCT', 'USD', '1.250000', periodStart, periodEnd, true, 'COMPUTE');
    await record('DIRECT_ORG_PRODUCT', 'USD', '5.000000', periodStart, periodEnd, true, 'OBJECT_STORAGE');
    await record('SHARED_UNALLOCATED', 'USD', '25.000000', periodStart, periodEnd, true, 'NETWORK_EGRESS');
    await record('PLATFORM_OVERHEAD', 'CDF', '10.000000', periodStart, periodEnd, true, 'DATABASE');
    await record('DIRECT_ORG_PRODUCT', 'USD', '7.000000', periodStart, periodEnd, false, 'COMPUTE');
    await record('DIRECT_ORG_PRODUCT', 'EUR', '50.000000', new Date(periodStart.getTime() - 2 * 60 * 60 * 1000), periodEnd, true, 'COMPUTE');

    const summary = bodyOf<{
      coverage: string;
      schemaVersion: number;
      verifiedCostsByScopeAndCurrency: Array<{ allocationScope: string; costCategory: string; currency: string; amount: string; recordCount: number }>;
      pendingReviewRecordCount: number;
      rejectedRecordCount: number;
      excludedPartialPeriodRecordCount: number;
      contributionMargin: { status: string };
    }>(await request(server).get(summaryUrl).set(auth).query({ from: fromAt, to: toAt }).expect(200));
    expect(summary.schemaVersion).toBe(3);
    expect(summary.coverage).toBe('MANUALLY_ENTERED_EVIDENCE_ONLY');
    expect(summary.verifiedCostsByScopeAndCurrency).toEqual(expect.arrayContaining([
      { allocationScope: 'DIRECT_ORG_PRODUCT', costCategory: 'COMPUTE', currency: 'USD', amount: '101.500000', recordCount: 2 },
      { allocationScope: 'DIRECT_ORG_PRODUCT', costCategory: 'OBJECT_STORAGE', currency: 'USD', amount: '5.000000', recordCount: 1 },
      { allocationScope: 'SHARED_UNALLOCATED', costCategory: 'NETWORK_EGRESS', currency: 'USD', amount: '25.000000', recordCount: 1 },
      { allocationScope: 'PLATFORM_OVERHEAD', costCategory: 'DATABASE', currency: 'CDF', amount: '10.000000', recordCount: 1 },
    ]));
    expect(summary.verifiedCostsByScopeAndCurrency).toHaveLength(4);
    expect(summary.pendingReviewRecordCount).toBe(1);
    expect(summary.rejectedRecordCount).toBe(0);
    expect(summary.excludedPartialPeriodRecordCount).toBe(1);
    expect(summary.contributionMargin.status).toBe('NOT_MEASURED');
    await request(server).get(summaryUrl).set('Authorization', `Bearer ${ownerToken}`).query({ from: fromAt, to: toAt }).expect(403);
    await request(server).get(summaryUrl).set(auth).query({ from: '2026-12-01T00:00:00+02:00', to: toAt }).expect(400);
  });

  it('allocates verified shared costs with independent review and reports the residual exactly', async () => {
    const server = app.getHttpServer() as Server;
    const costs = '/api/v1/platform/economics/cost-records';
    const allocations = '/api/v1/platform/economics/cost-allocations';
    const sourceStart = new Date(Date.UTC(2031, 0, 2, 10));
    const sourceEnd = new Date(sourceStart.getTime() + 60 * 60 * 1000);
    const fromAt = new Date(sourceStart.getTime() - 60 * 60 * 1000).toISOString();
    const toAt = new Date(sourceEnd.getTime() + 60 * 60 * 1000).toISOString();
    const sourceHash = randomUUID().replaceAll('-', '').padEnd(64, '0');
    const source = bodyOf<{ id: string; status: string }>(await request(server).post(costs)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `shared-source-${sourceHash}` })
      .send({
        providerCode: 'SHARED_ALLOC_FIXTURE', sourceKeySha256: sourceHash,
        periodStart: sourceStart.toISOString(), periodEnd: sourceEnd.toISOString(), amount: '30.000000',
        currency: 'USD', allocationScope: 'SHARED_UNALLOCATED', costCategory: 'NETWORK_EGRESS',
        evidenceSha256: sourceHash, evidenceReference: 'synthetic/shared-allocation-source',
      }).expect(201));
    expect(source.status).toBe('PENDING_REVIEW');
    await request(server).post(`${costs}/${source.id}/review`)
      .set({ Authorization: `Bearer ${reviewerToken}`, 'Idempotency-Key': `verify-shared-${sourceHash}` })
      .send({ decision: 'VERIFIED', reason: 'Synthetic source evidence verified' }).expect(200);

    const requestBody = {
      amount: '20.000000', organizationId: costOrganizationId,
      productCode: 'MONARQUE_CONNECT', rationale: 'Allocated using documented synthetic usage evidence',
    };
    await request(server).post(`${costs}/${source.id}/allocations`)
      .set({ Authorization: `Bearer ${ownerToken}`, 'Idempotency-Key': `shared-allocation-tenant-denied-${sourceHash}` })
      .send(requestBody).expect(403);
    await request(server).post(`${costs}/${source.id}/allocations`)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `shared-allocation-zero-${sourceHash}` })
      .send({ ...requestBody, amount: '0.000000' }).expect(400);
    const allocation = bodyOf<{ id: string; status: string; currency: string; amount: string }>(await request(server)
      .post(`${costs}/${source.id}/allocations`)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `shared-allocation-${sourceHash}` })
      .send(requestBody).expect(201));
    expect(allocation).toMatchObject({ status: 'PENDING_REVIEW', currency: 'USD', amount: '20.000000' });
    const replay = bodyOf<{ id: string }>(await request(server).post(`${costs}/${source.id}/allocations`)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `shared-allocation-${sourceHash}` })
      .send(requestBody).expect(201));
    expect(replay.id).toBe(allocation.id);
    await request(server).post(`${costs}/${source.id}/allocations`)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `shared-allocation-conflict-${sourceHash}` })
      .send({ ...requestBody, amount: '30.000000' }).expect(409);
    await request(server).post(`${allocations}/${allocation.id}/review`)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `shared-allocation-self-review-${sourceHash}` })
      .send({ decision: 'VERIFIED', reason: 'Self review is forbidden' }).expect(409);
    await request(server).post(`${allocations}/${allocation.id}/review`)
      .set({ Authorization: `Bearer ${secondReviewerToken}`, 'Idempotency-Key': `verify-allocation-${sourceHash}` })
      .send({ decision: 'VERIFIED', reason: 'Allocation evidence independently reviewed' }).expect(200);

    const summary = bodyOf<{
      schemaVersion: number;
      verifiedCostsByScopeAndCurrency: Array<{ allocationScope: string; costCategory: string; currency: string; amount: string }>;
      verifiedSharedCostAllocationsByOrganizationProduct: Array<{ organizationId: string; productCode: string; costCategory: string; currency: string; amount: string }>;
      contributionMargin: { status: string };
    }>(await request(server).get('/api/v1/platform/economics/cost-summary')
      .set({ Authorization: `Bearer ${adminToken}` }).query({ from: fromAt, to: toAt }).expect(200));
    expect(summary.schemaVersion).toBe(3);
    expect(summary.verifiedCostsByScopeAndCurrency).toEqual(expect.arrayContaining([expect.objectContaining({
      allocationScope: 'SHARED_UNALLOCATED', costCategory: 'NETWORK_EGRESS', currency: 'USD', amount: '10.000000',
    })]));
    expect(summary.verifiedSharedCostAllocationsByOrganizationProduct).toEqual(expect.arrayContaining([expect.objectContaining({
      organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', costCategory: 'NETWORK_EGRESS', currency: 'USD', amount: '20.000000',
    })]));
    expect(summary.contributionMargin.status).toBe('NOT_MEASURED');

    const usage = bodyOf<{
      schemaVersion: number;
      providerCosts: { verifiedAllocatedSharedCosts: Array<{ productCode: string; costCategory: string; currency: string; amount: string }> };
      measurementCoverage: Array<{ metricCode: string; status: string }>;
    }>(
      await request(server).get(`/api/v1/platform/economics/organizations/${costOrganizationId}/usage`)
        .set({ Authorization: `Bearer ${adminToken}` }).query({ from: fromAt, to: toAt }).expect(200),
    );
    expect(usage.schemaVersion).toBe(6);
    expect(usage.measurementCoverage.find(({ metricCode }) => metricCode === 'VERIFIED_PROVIDER_COST_EVIDENCE')?.status).toBe('PARTIALLY_MEASURED');
    expect(usage.providerCosts.verifiedAllocatedSharedCosts).toContainEqual({
      productCode: 'MONARQUE_CONNECT', costCategory: 'NETWORK_EGRESS', currency: 'USD', amount: '20.000000',
    });
    await expect(prisma.economicCostAllocation.update({ where: { id: allocation.id }, data: { amount: '1.000000' } })).rejects.toThrow();
    await expect(prisma.economicCostAllocation.delete({ where: { id: allocation.id } })).rejects.toThrow();
  });

  it('serializes concurrent shared-cost allocations and prevents over-allocation', async () => {
    const server = app.getHttpServer() as Server;
    const costs = '/api/v1/platform/economics/cost-records';
    const sourceHash = randomUUID().replaceAll('-', '').padEnd(64, '0');
    const source = bodyOf<{ id: string }>(await request(server).post(costs)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `shared-race-source-${sourceHash}` })
      .send({
        providerCode: 'SHARED_ALLOC_RACE', sourceKeySha256: sourceHash,
        periodStart: from, periodEnd: to, amount: '10.000000', currency: 'USD',
        allocationScope: 'SHARED_UNALLOCATED', costCategory: 'DATABASE',
        evidenceSha256: sourceHash, evidenceReference: 'synthetic/shared-allocation-race',
      }).expect(201));
    await request(server).post(`${costs}/${source.id}/review`)
      .set({ Authorization: `Bearer ${reviewerToken}`, 'Idempotency-Key': `verify-race-source-${sourceHash}` })
      .send({ decision: 'VERIFIED', reason: 'Synthetic source evidence verified' }).expect(200);

    const createAllocation = (suffix: string) => request(server).post(`${costs}/${source.id}/allocations`)
      .set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': `race-allocation-${suffix}-${sourceHash}` })
      .send({ amount: '7.000000', organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', rationale: 'Concurrent synthetic allocation request' });
    const results = await Promise.all([createAllocation('a'), createAllocation('b')]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const reserved = await prisma.economicCostAllocation.aggregate({ where: { sourceCostRecordId: source.id, status: 'PENDING_REVIEW' }, _sum: { amount: true } });
    expect(reserved._sum.amount?.toFixed(6)).toBe('7.000000');
  });

  it('paginates cost records without skipping or repeating entries', async () => {
    const server = app.getHttpServer() as Server;
    const base = '/api/v1/platform/economics/cost-records';
    const fixtureIds = Array.from({ length: 101 }, () => randomUUID());
    await prisma.economicCostRecord.createMany({
      data: fixtureIds.map((id, index) => ({
        id, providerCode: 'PAGINATION_FIXTURE', sourceKeySha256: index.toString(16).padStart(64, '0'),
        periodStart: new Date(from), periodEnd: new Date(to), amount: '1.000000', currency: 'USD',
        allocationScope: 'PLATFORM_OVERHEAD' as const, organizationId: null, productCode: null,
        evidenceSha256: 'a'.repeat(64), evidenceReference: `pagination-fixture/${index}`,
        idempotencyKey: `pagination-fixture-${index}`, status: 'PENDING_REVIEW' as const, createdByUserId: platformAdminUserId,
        createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, index)),
      })),
    });
    const first = bodyOf<{ records: Array<{ id: string }>; nextCursor: string | null }>(await request(server).get(base)
      .set('Authorization', `Bearer ${adminToken}`).query({ from, to, status: 'PENDING_REVIEW', limit: 100 }).expect(200));
    expect(first.records).toHaveLength(100);
    expect(first.nextCursor).toBeTruthy();
    const second = bodyOf<{ records: Array<{ id: string }>; nextCursor: string | null }>(await request(server).get(base)
      .set('Authorization', `Bearer ${adminToken}`).query({ from, to, status: 'PENDING_REVIEW', limit: 100, after: first.nextCursor }).expect(200));
    const listedIds = [...first.records, ...second.records].map(({ id }) => id);
    expect(second.records).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(new Set(listedIds).size).toBe(101);
    expect(listedIds).toEqual(expect.arrayContaining(fixtureIds));
  });

  it('rejects non-platform access and prevents arbitrary allocation of shared costs', async () => {
    const server = app.getHttpServer() as Server;
    const base = '/api/v1/platform/economics/cost-records';
    await request(server).get(base).set('Authorization', `Bearer ${ownerToken}`).expect(403);
    await request(server).post(base).set({ Authorization: `Bearer ${ownerToken}`, 'Idempotency-Key': 'non-platform-cost-create' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: 'a'.repeat(64), periodStart: from, periodEnd: to,
      amount: '12.50', currency: 'USD', allocationScope: 'DIRECT_ORG_PRODUCT',
      organizationId: costOrganizationId, productCode: 'MONARQUE_CONNECT', evidenceSha256: 'b'.repeat(64),
      evidenceReference: 'vault-record/non-platform-test',
    }).expect(403);
    await request(server).post(base).set({ Authorization: `Bearer ${adminToken}`, 'Idempotency-Key': 'cost-shared-invalid' }).send({
      providerCode: 'HOSTING_PROVIDER', sourceKeySha256: 'd'.repeat(64), periodStart: from, periodEnd: to,
      amount: '12.50', currency: 'USD', allocationScope: 'SHARED_UNALLOCATED', organizationId: costOrganizationId,
      evidenceSha256: 'e'.repeat(64), evidenceReference: 'vault-record/shared-cost-test',
    }).expect(400);
  });
});

async function registerAndLogin(server: Parameters<typeof request>[0], email: string): Promise<{ token: string; email: string }> {
  const password = 'correct horse battery staple';
  const registration = bodyOf<{ email: string }>(await request(server).post('/api/v1/auth/register').send({ email, password, firstName: 'Economic', lastName: 'Test' }).expect(201));
  const login = bodyOf<{ accessToken: string }>(await request(server).post('/api/v1/auth/login').send({ identifier: registration.email, password }).expect(200));
  return { token: login.accessToken, email: registration.email };
}

function bodyOf<T>(response: Response): T { return response.body as T; }

async function createAvailableDocument(prisma: PrismaService, organizationId: string, uploadedByUserId: string, productCode: string, byteSize: bigint): Promise<void> {
  await prisma.document.create({ data: {
    id: randomUUID(), organizationId, productCode, establishmentId: null,
    originalFilename: 'synthetic.pdf', mediaType: 'application/pdf', byteSize,
    checksumSha256: 'a'.repeat(64), storageKey: `economic-usage/${randomUUID()}`,
    status: 'AVAILABLE', classification: 'INTERNAL', uploadedByUserId,
  } });
}
