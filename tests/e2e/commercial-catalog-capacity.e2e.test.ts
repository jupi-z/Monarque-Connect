import { generateKeyPair, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportPKCS8, exportSPKI } from 'jose';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { MAX_CATALOG_REFERENCES, QuotaService } from '../../src/entitlements/quota.service.js';
import { SubscriptionService } from '../../src/entitlements/subscription.service.js';
import { ProblemDetailsFilter } from '../../src/http/problem-details.filter.js';
import { seedReferenceData } from '../../prisma/seed.js';

const generateKeyPairAsync = promisify(generateKeyPair);
const ROOT = '/api/v1';

describe('product-scoped commercial catalog capacity', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let subscriptions: SubscriptionService;
  let quotas: QuotaService;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_commercial_quota_e2e';
    process.env.CORS_ORIGINS = '';
    process.env.JWT_ISSUER = 'monarque-connect-commercial-quota-e2e';
    process.env.JWT_AUDIENCE = 'monarque-connect-commercial-quota-api';
    process.env.JWT_KEY_ID = 'commercial-quota-e2e';
    process.env.JWT_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
    process.env.JWT_PUBLIC_KEY_PEM = await exportSPKI(publicKey);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    prisma = app.get(PrismaService);
    subscriptions = app.get(SubscriptionService);
    quotas = app.get(QuotaService);
    await seedReferenceData(prisma);
  });

  afterAll(async () => { if (app) await app.close(); });

  it('enforces active-offer capacity atomically, idempotently and independently per product', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const tenant = await createTenant(server, prisma);
    const connectSubscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId: tenant.organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' } });
    const connectPlan = await createCapacityPlan(prisma, 'MONARQUE_CONNECT', 1n);
    const zamurekPlan = await createCapacityPlan(prisma, 'ZAMUREK', 1n);
    let otherTenant: { organizationId: string; token: string } | undefined;
    try {
      await prisma.subscription.update({ where: { id: connectSubscription.id }, data: { planVersionId: connectPlan.versionId } });
      await subscriptions.createForProduct('ZAMUREK', { organizationId: tenant.organizationId, planVersionId: zamurekPlan.versionId, startsAt: new Date(Date.now() - 60_000) });

      const firstItem = await createItem(server, tenant);
      const firstKey = `catalog-capacity-first-${randomUUID()}`;
      const first = await createOffer(server, tenant, firstItem, 'MONARQUE_CONNECT', firstKey);
      const replay = await createOffer(server, tenant, firstItem, 'MONARQUE_CONNECT', firstKey);
      expect(replay.id).toBe(first.id);
      await expect(usage(prisma, tenant.organizationId, 'MONARQUE_CONNECT')).resolves.toMatchObject({ usedValue: 1n, limitValue: 1n });

      otherTenant = await createTenant(server, prisma);
      const otherSubscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId: otherTenant.organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' } });
      await prisma.subscription.update({ where: { id: otherSubscription.id }, data: { planVersionId: connectPlan.versionId } });
      const otherItem = await createItem(server, otherTenant);
      await createOffer(server, otherTenant, otherItem, 'MONARQUE_CONNECT', `catalog-capacity-other-tenant-${randomUUID()}`);
      await expect(usage(prisma, otherTenant.organizationId, 'MONARQUE_CONNECT')).resolves.toMatchObject({ usedValue: 1n, limitValue: 1n });

      await prisma.$transaction((tx) => quotas.consumeCapacityIfConfiguredForProduct(tx, 'ZAMUREK', {
        organizationId: tenant.organizationId, quotaCode: MAX_CATALOG_REFERENCES, amount: 1n,
        idempotencyKey: `catalog-capacity-zam-${randomUUID()}`, resourceType: 'CommercialOffer', resourceId: randomUUID(),
      }));
      await expect(usage(prisma, tenant.organizationId, 'ZAMUREK')).resolves.toMatchObject({ usedValue: 1n, limitValue: 1n });
      await expect(usage(prisma, tenant.organizationId, 'MONARQUE_CONNECT')).resolves.toMatchObject({ usedValue: 1n, limitValue: 1n });

      await request(server).patch(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${first.id}`)
        .set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `catalog-capacity-free-slot-${randomUUID()}`)
        .send({ expectedVersion: first.version, status: 'INACTIVE' }).expect(200);
      await expect(usage(prisma, tenant.organizationId, 'MONARQUE_CONNECT')).resolves.toMatchObject({ usedValue: 0n, limitValue: 1n });

      const thirdItem = await createItem(server, tenant);
      const fourthItem = await createItem(server, tenant);
      const concurrent = await Promise.all([
        submitOffer(server, tenant, thirdItem, 'MONARQUE_CONNECT', `catalog-capacity-race-a-${randomUUID()}`),
        submitOffer(server, tenant, fourthItem, 'MONARQUE_CONNECT', `catalog-capacity-race-b-${randomUUID()}`),
      ]);
      expect(concurrent.map((response) => response.status).sort()).toEqual([201, 409]);
      await expect(usage(prisma, tenant.organizationId, 'MONARQUE_CONNECT')).resolves.toMatchObject({ usedValue: 1n, limitValue: 1n });
      await expect(prisma.commercialOffer.count({ where: { organizationId: tenant.organizationId, productCode: 'MONARQUE_CONNECT' } })).resolves.toBe(2);

      const winnerResponse = concurrent.find((response) => response.status === 201);
      if (!winnerResponse) throw new Error('Expected one capacity-limited offer to be created');
      const winner = bodyOf<{ id: string; version: number }>(winnerResponse);
      await request(server).patch(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${winner.id}`)
        .set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `catalog-capacity-winner-inactive-${randomUUID()}`)
        .send({ expectedVersion: winner.version, status: 'INACTIVE' }).expect(200);

      await request(server).patch(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${first.id}`)
        .set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `catalog-capacity-reactivate-${randomUUID()}`)
        .send({ expectedVersion: first.version + 1, status: 'ACTIVE' }).expect(200);
      await expect(usage(prisma, tenant.organizationId, 'MONARQUE_CONNECT')).resolves.toMatchObject({ usedValue: 1n, limitValue: 1n });
      await expect(usage(prisma, tenant.organizationId, 'ZAMUREK')).resolves.toMatchObject({ usedValue: 1n, limitValue: 1n });
    } finally {
      if (otherTenant) await prisma.organization.deleteMany({ where: { id: otherTenant.organizationId } });
      await prisma.organization.deleteMany({ where: { id: tenant.organizationId } });
      await prisma.planVersion.updateMany({ where: { id: { in: [connectPlan.versionId, zamurekPlan.versionId] } }, data: { status: 'DRAFT' } });
      await prisma.planVersion.deleteMany({ where: { id: { in: [connectPlan.versionId, zamurekPlan.versionId] } } });
      await prisma.plan.deleteMany({ where: { code: { in: [connectPlan.code, zamurekPlan.code] } } });
    }
  });
});

async function createTenant(server: Parameters<typeof request>[0], prisma: PrismaService): Promise<{ organizationId: string; token: string }> {
  const email = `commercial-quota-${randomUUID()}@example.test`;
  const password = 'correct horse battery staple';
  const registration = bodyOf<{ email: string }>(await request(server).post(`${ROOT}/auth/register`).send({ email, password, firstName: 'Quota', lastName: 'Test' }).expect(201));
  const login = bodyOf<{ accessToken: string }>(await request(server).post(`${ROOT}/auth/login`).send({ identifier: registration.email, password }).expect(200));
  const organization = bodyOf<{ id: string }>(await request(server).post(`${ROOT}/organizations`).set('Authorization', `Bearer ${login.accessToken}`)
    .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: `Quota tenant ${randomUUID().slice(0, 8)}`, handle: `quota-${randomUUID().replaceAll('-', '').slice(0, 20)}`, defaultCurrency: 'USD', establishmentName: 'Main office' }).expect(201));
  await prisma.organization.findUniqueOrThrow({ where: { id: organization.id }, select: { id: true } });
  return { organizationId: organization.id, token: login.accessToken };
}

async function createCapacityPlan(prisma: PrismaService, productCode: 'MONARQUE_CONNECT' | 'ZAMUREK', limit: bigint): Promise<{ code: string; versionId: string }> {
  const code = `QUOTA_TEST_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const plan = await prisma.plan.create({ data: { code, productCode, name: code } });
  const versionId = randomUUID();
  try {
    await prisma.planVersion.create({
      data: {
        id: versionId, productCode, planCode: plan.code, version: 1, status: 'ACTIVE', currency: 'USD', billingPeriod: 'MONTHLY',
        ...(productCode === 'MONARQUE_CONNECT' ? { modules: { create: [{ productModule: { connect: { productCode_moduleCode: { productCode, moduleCode: 'CATALOG' } } }, defaultEnabled: true }] } } : {}),
        quotas: { create: [{ id: randomUUID(), quotaCode: 'MAX_CATALOG_REFERENCES', unit: 'COUNT', mode: 'CAPACITY', limitValue: limit }] },
      },
    });
    return { code, versionId };
  } catch (error) {
    await prisma.plan.delete({ where: { code } });
    throw error;
  }
}

async function createItem(server: Parameters<typeof request>[0], tenant: { organizationId: string; token: string }): Promise<string> {
  return bodyOf<{ id: string }>(await request(server).post(`${ROOT}/organizations/${tenant.organizationId}/items`).set('Authorization', `Bearer ${tenant.token}`)
    .send({ type: 'PRODUCT', name: `Quota test item ${randomUUID()}`, unit: 'ea', referencePrice: '1', currency: 'USD' }).expect(201)).id;
}

async function createOffer(server: Parameters<typeof request>[0], tenant: { organizationId: string; token: string }, itemId: string, productCode: string, key: string): Promise<{ id: string; version: number }> {
  return bodyOf<{ id: string; version: number }>(await submitOffer(server, tenant, itemId, productCode, key).expect(201));
}

function submitOffer(server: Parameters<typeof request>[0], tenant: { organizationId: string; token: string }, itemId: string, productCode: string, key: string) {
  return request(server).post(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers`).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', key)
    .send({ productCode, itemId, sellUnitCode: 'EA', displayName: 'Quota limited offer' });
}

async function usage(prisma: PrismaService, organizationId: string, productCode: 'MONARQUE_CONNECT' | 'ZAMUREK') {
  return prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId, productCode, quotaCode: 'MAX_CATALOG_REFERENCES', periodKey: 'CURRENT' } } });
}

function bodyOf<T>(response: Response): T { return response.body as T; }
