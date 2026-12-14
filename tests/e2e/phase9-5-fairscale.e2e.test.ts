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
import { ProblemDetailsFilter } from '../../src/http/problem-details.filter.js';
import { seedReferenceData } from '../../prisma/seed.js';

const generateKeyPairAsync = promisify(generateKeyPair);

describe('Phase 9.5 FairScale HTTP flow', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownerToken = '';
  let otherToken = '';
  let organizationId = '';
  let quoteId = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:55433/monarque_connect_test';
    process.env.NODE_ENV = 'test'; process.env.DATABASE_URL = connectionString; process.env.CORS_ORIGINS = '';
    process.env.JWT_ISSUER = 'monarque-connect-test'; process.env.JWT_AUDIENCE = 'monarque-connect-api-test'; process.env.JWT_KEY_ID = 'phase95-e2e';
    process.env.JWT_PRIVATE_KEY_PEM = await exportPKCS8(privateKey); process.env.JWT_PUBLIC_KEY_PEM = await exportSPKI(publicKey);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication(); app.setGlobalPrefix('api/v1'); app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })); app.useGlobalFilters(new ProblemDetailsFilter()); await app.init();
    prisma = app.get(PrismaService);
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE price_components, price_versions, billing_promotion_redemptions, billing_promotion_eligibilities, billing_quote_lines, billing_quotes, billing_customer_organizations, billing_customers, outbox_events, event_consumer_receipts, refresh_sessions, login_rate_limit_buckets, organization_module_activations, organization_entitlements, organization_quota_usages, quota_reservations, quota_ledgers, memberships, establishments, subscriptions, audit_events, organizations, users RESTART IDENTITY CASCADE`);
    await seedReferenceData(prisma);
    const server = serverOf(app);
    const owner = await registerAndLogin(server, 'phase95-owner@example.test'); ownerToken = owner.token;
    const other = await registerAndLogin(server, 'phase95-other@example.test'); otherToken = other.token;
    organizationId = bodyOf<{ id: string }>(await request(serverOf(app)).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'FairScale tenant', handle: `fairscale-${randomUUID().slice(0, 8)}`, defaultCurrency: 'EUR', establishmentName: 'Head office' }).expect(201)).id;
  });

  afterAll(async () => { if (app) await app.close(); });

  it('publishes the approved no-discount catalog, creates exact quotes and isolates tenants', async () => {
    const server = serverOf(app);
    const catalog = bodyOf<{ plans: Array<{ planCode: string; catalogVersion: number; billingPeriod: string; baseAmountMinor: number; welcomeAmountMinor: number; annualDiscountAmountMinor: number }>; addons: Array<{ code: string; catalogVersion: number; billingPeriod: string; amountMinor: number; capacityUnits: number }>; currency: string }>(await request(server).get('/api/v1/billing/catalog').expect(200));
    expect(catalog).toMatchObject({ currency: 'USD' });
    expect(catalog.plans).toHaveLength(8);
    expect(catalog.addons).toHaveLength(2);
    expect(catalog.plans.map(({ planCode, catalogVersion, billingPeriod, baseAmountMinor, welcomeAmountMinor, annualDiscountAmountMinor }) => ({ planCode, catalogVersion, billingPeriod, baseAmountMinor, welcomeAmountMinor, annualDiscountAmountMinor }))).toEqual([
      { planCode: 'BUSINESS', catalogVersion: 2, billingPeriod: 'MONTHLY', baseAmountMinor: 5500, welcomeAmountMinor: 5500, annualDiscountAmountMinor: 0 },
      { planCode: 'BUSINESS', catalogVersion: 2, billingPeriod: 'YEARLY', baseAmountMinor: 66000, welcomeAmountMinor: 66000, annualDiscountAmountMinor: 0 },
      { planCode: 'CONNECT', catalogVersion: 2, billingPeriod: 'MONTHLY', baseAmountMinor: 0, welcomeAmountMinor: 0, annualDiscountAmountMinor: 0 },
      { planCode: 'CONNECT', catalogVersion: 2, billingPeriod: 'YEARLY', baseAmountMinor: 0, welcomeAmountMinor: 0, annualDiscountAmountMinor: 0 },
      { planCode: 'ENTERPRISE', catalogVersion: 2, billingPeriod: 'MONTHLY', baseAmountMinor: 15000, welcomeAmountMinor: 15000, annualDiscountAmountMinor: 0 },
      { planCode: 'ENTERPRISE', catalogVersion: 2, billingPeriod: 'YEARLY', baseAmountMinor: 180000, welcomeAmountMinor: 180000, annualDiscountAmountMinor: 0 },
      { planCode: 'OPERATIONS', catalogVersion: 2, billingPeriod: 'MONTHLY', baseAmountMinor: 2500, welcomeAmountMinor: 2500, annualDiscountAmountMinor: 0 },
      { planCode: 'OPERATIONS', catalogVersion: 2, billingPeriod: 'YEARLY', baseAmountMinor: 30000, welcomeAmountMinor: 30000, annualDiscountAmountMinor: 0 },
    ]);
    expect(catalog.addons).toEqual([
      { code: 'ESTABLISHMENT', catalogVersion: 2, billingPeriod: 'MONTHLY', currency: 'USD', amountMinor: 800, capacityUnits: 1 },
      { code: 'ESTABLISHMENT', catalogVersion: 2, billingPeriod: 'YEARLY', currency: 'USD', amountMinor: 9600, capacityUnits: 1 },
    ]);
    const operationsMonthlyPrice = await prisma.priceVersion.findFirstOrThrow({ where: { productCode: 'MONARQUE_CONNECT', planCode: 'OPERATIONS', version: 2, billingPeriod: 'MONTHLY' }, include: { components: true } });
    const operationsMonthlyAddon = operationsMonthlyPrice.components.find(({ code }) => code === 'ESTABLISHMENT');
    expect(operationsMonthlyAddon).toBeDefined();
    try {
      await prisma.priceComponent.update({ where: { id: operationsMonthlyAddon!.id }, data: { amountMinor: operationsMonthlyAddon!.amountMinor + 1n } });
      await request(server).get('/api/v1/billing/catalog').expect(409);
    } finally {
      await prisma.priceComponent.update({ where: { id: operationsMonthlyAddon!.id }, data: { amountMinor: operationsMonthlyAddon!.amountMinor } });
    }

    const first = bodyOf<{ id: string; totalAmountMinor: number; discountAmountMinor: number; promotionCode: string | null; addonEstablishments: number; catalogVersion: number }>(await request(server).post(`/api/v1/organizations/${organizationId}/billing/quotes`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', 'phase95-business-monthly-5').send({ planCode: 'BUSINESS', billingPeriod: 'MONTHLY', activeEstablishmentCount: 5 }).expect(201));
    quoteId = first.id;
    expect(first).toMatchObject({ catalogVersion: 2, totalAmountMinor: 7100, discountAmountMinor: 0, promotionCode: null, addonEstablishments: 2 });
    const replay = bodyOf<{ id: string }>(await request(server).post(`/api/v1/organizations/${organizationId}/billing/quotes`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', 'phase95-business-monthly-5').send({ planCode: 'BUSINESS', billingPeriod: 'MONTHLY', activeEstablishmentCount: 5 }).expect(201));
    expect(replay.id).toBe(quoteId);
    await request(server).post(`/api/v1/organizations/${organizationId}/billing/quotes`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', 'phase95-business-monthly-5').send({ planCode: 'BUSINESS', billingPeriod: 'MONTHLY', activeEstablishmentCount: 4 }).expect(409);
    const annual = bodyOf<{ totalAmountMinor: number; discountAmountMinor: number; addonAmountMinor: number; promotionCode: string }>(await request(server).post(`/api/v1/organizations/${organizationId}/billing/quotes`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', 'phase95-business-annual-3').send({ planCode: 'BUSINESS', billingPeriod: 'YEARLY', activeEstablishmentCount: 3 }).expect(201));
    expect(annual).toMatchObject({ totalAmountMinor: 66000, discountAmountMinor: 0, addonAmountMinor: 0, promotionCode: null });
    await request(server).post(`/api/v1/organizations/${organizationId}/billing/quotes`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', 'phase95-client-cannot-select-historical-price').send({ planCode: 'CONNECT', billingPeriod: 'MONTHLY', activeEstablishmentCount: 1, asOf: '2020-01-01T00:00:00.000Z' }).expect(201);
    await request(server).get(`/api/v1/organizations/${organizationId}/billing/quotes/${quoteId}`).set('Authorization', `Bearer ${otherToken}`).expect(403);

    const capacity = bodyOf<{ planCode: string; includedEstablishments: number; activeEstablishments: number }>(await request(server).get(`/api/v1/organizations/${organizationId}/billing/capacity`).set('Authorization', `Bearer ${ownerToken}`).expect(200));
    expect(capacity).toMatchObject({ planCode: 'CONNECT', includedEstablishments: 1, activeEstablishments: 1, currency: 'USD' });
    const estimate = bodyOf<{ effectiveEstablishments: number; overCapacity: boolean }>(await request(server).post(`/api/v1/organizations/${organizationId}/billing/capacity/estimate`).set('Authorization', `Bearer ${ownerToken}`).send({ activeEstablishmentCount: 2, addonEstablishmentCount: 1 }).expect(200));
    expect(estimate).toMatchObject({ effectiveEstablishments: 2, overCapacity: false });

    const customer = await prisma.billingCustomer.findFirstOrThrow({ where: { organizations: { some: { organizationId } } } });
    await prisma.billingCustomer.update({ where: { id: customer.id }, data: { status: 'VERIFIED', verifiedAt: new Date() } });
    const businessPlan = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'BUSINESS', version: 1 } } });
    await prisma.subscription.updateMany({ where: { organizationId }, data: { planVersionId: businessPlan.id, startsAt: new Date('2020-01-01T00:00:00.000Z') } });
    const businessTerm = await prisma.billingSubscriptionTerm.create({ data: { id: randomUUID(), billingCustomerId: customer.id, organizationId, subscriptionId: (await prisma.subscription.findFirstOrThrow({ where: { organizationId } })).id, status: 'ACTIVE', planCode: 'BUSINESS', billingPeriod: 'MONTHLY', currency: 'USD', catalogVersion: 1, baseAmountMinor: 4500n, discountAmountMinor: 0n, addonAmountMinor: 2000n, totalAmountMinor: 6500n, startsAt: new Date('2026-01-01T00:00:00.000Z'), currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'), currentPeriodEnd: new Date('2099-01-01T00:00:00.000Z'), nextRenewalAt: new Date('2099-01-01T00:00:00.000Z') } });
    await prisma.billingSubscriptionAddon.create({ data: { id: randomUUID(), subscriptionTermId: businessTerm.id, organizationId, code: 'ESTABLISHMENT', status: 'ACTIVE', quantity: 2, billingPeriod: 'MONTHLY', currency: 'USD', unitAmountMinor: 1000n, startsAt: new Date('2026-01-01T00:00:00.000Z') } });
    const verifiedCapacity = bodyOf<{ planCode: string; includedEstablishments: number; currency: string }>(await request(server).get(`/api/v1/organizations/${organizationId}/billing/capacity`).set('Authorization', `Bearer ${ownerToken}`).expect(200));
    expect(verifiedCapacity).toMatchObject({ planCode: 'BUSINESS', includedEstablishments: 3, addonEstablishments: 2, effectiveEstablishments: 5, currency: 'USD' });

    const concurrentQuotes = await Promise.all(Array.from({ length: 4 }, (_, index) => request(server).post(`/api/v1/organizations/${organizationId}/billing/quotes`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', `phase95-concurrent-${index}`).send({ planCode: 'BUSINESS', billingPeriod: 'MONTHLY', activeEstablishmentCount: 3 })));
    expect(concurrentQuotes.every((response) => response.status === 201)).toBe(true);
    const organizationScope = { billingCustomer: { organizations: { some: { organizationId } } } };
    await expect(prisma.billingPromotionRedemption.count({ where: organizationScope })).resolves.toBe(0);
  });

  it('fails closed for discounts and never falls back to historical promotional prices', async () => {
    const currentPrice = await prisma.priceVersion.findUniqueOrThrow({ where: { planCode_version_billingPeriod: { planCode: 'OPERATIONS', version: 2, billingPeriod: 'YEARLY' } } });
    const legacyPrice = await prisma.priceVersion.findUniqueOrThrow({ where: { planCode_version_billingPeriod: { planCode: 'OPERATIONS', version: 1, billingPeriod: 'YEARLY' } } });
    expect(legacyPrice.status).toBe('ACTIVE');

    try {
      await prisma.priceVersion.update({ where: { id: currentPrice.id }, data: { welcomeAmountMinor: currentPrice.baseAmountMinor - 100n, annualDiscountAmountMinor: 100n } });
      await request(serverOf(app)).get('/api/v1/billing/catalog').expect(409);
      await request(serverOf(app))
        .post(`/api/v1/organizations/${organizationId}/billing/quotes`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('Idempotency-Key', 'phase95-forward-discount-rejected')
        .send({ planCode: 'OPERATIONS', billingPeriod: 'YEARLY', activeEstablishmentCount: 1 })
        .expect(409);

      await prisma.priceVersion.update({ where: { id: currentPrice.id }, data: { status: 'RETIRED', retiredAt: new Date() } });
      await request(serverOf(app)).get('/api/v1/billing/catalog').expect(404);
      await request(serverOf(app))
        .post(`/api/v1/organizations/${organizationId}/billing/quotes`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('Idempotency-Key', 'phase95-no-legacy-price-fallback')
        .send({ planCode: 'OPERATIONS', billingPeriod: 'YEARLY', activeEstablishmentCount: 1 })
        .expect(409);
      await expect(prisma.priceVersion.findUniqueOrThrow({ where: { id: legacyPrice.id } })).resolves.toMatchObject({ status: 'ACTIVE', welcomeAmountMinor: 14400n, annualDiscountAmountMinor: 3600n });
    } finally {
      await prisma.priceVersion.update({ where: { id: currentPrice.id }, data: { status: 'ACTIVE', retiredAt: null, welcomeAmountMinor: currentPrice.welcomeAmountMinor, annualDiscountAmountMinor: currentPrice.annualDiscountAmountMinor } });
    }
  });

  it('serializes first-quote billing identity creation for a new organization', async () => {
    const server = serverOf(app);
    const newOrganization = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'First quote concurrency tenant', handle: `fairscale-concurrency-${randomUUID().slice(0, 8)}`, defaultCurrency: 'EUR', establishmentName: 'Head office' }).expect(201));

    const responses = await Promise.all(Array.from({ length: 4 }, (_, index) => request(server).post(`/api/v1/organizations/${newOrganization.id}/billing/quotes`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', `phase95-first-quote-${index}`).send({ planCode: 'BUSINESS', billingPeriod: 'MONTHLY', activeEstablishmentCount: 3 })));

    expect(responses.every((response) => response.status === 201)).toBe(true);
    await expect(prisma.billingCustomerOrganization.count({ where: { organizationId: newOrganization.id } })).resolves.toBe(1);
    await expect(prisma.billingPromotionRedemption.count({ where: { billingCustomer: { organizations: { some: { organizationId: newOrganization.id } } } } })).resolves.toBe(0);
  });
});

async function registerAndLogin(server: Parameters<typeof request>[0], email: string): Promise<{ token: string }> {
  const password = 'correct horse battery staple';
  const registration = bodyOf<{ email: string }>(await request(server).post('/api/v1/auth/register').send({ email, password, firstName: 'FairScale', lastName: 'Test' }).expect(201));
  const login = bodyOf<{ accessToken: string }>(await request(server).post('/api/v1/auth/login').send({ identifier: registration.email, password }).expect(200));
  return { token: login.accessToken };
}

function bodyOf<T>(response: Response): T { return response.body as T; }
function serverOf(application: INestApplication): Parameters<typeof request>[0] { return application.getHttpServer() as Parameters<typeof request>[0]; }
