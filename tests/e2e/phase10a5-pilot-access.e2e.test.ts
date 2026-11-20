import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportPKCS8, exportSPKI } from 'jose';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ProblemDetailsFilter } from '../../src/http/problem-details.filter.js';
import { seedReferenceData } from '../../prisma/seed.js';
import { EffectiveEntitlementsService } from '../../src/entitlements/effective-entitlements.service.js';

describe('C8 free pilot access provisioning', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let staffToken: string;
  let organizationId: string;
  const grantKey = `pilot-grant-${randomUUID()}`;
  const reason = 'Synthetic 90-day pilot verification';

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_pilot_e2e';
    process.env.JWT_ISSUER = 'monarque-connect-pilot-e2e';
    process.env.JWT_AUDIENCE = 'monarque-connect-api';
    process.env.JWT_KEY_ID = 'pilot-e2e';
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

    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const admin = await registerAndLogin(server, `pilot-admin-${randomUUID()}@example.test`);
    adminToken = admin.token;
    const adminUserId = (await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: admin.email }, select: { id: true } })).id;
    app.get(ConfigService).set('PLATFORM_ADMIN_USER_IDS', [adminUserId]);

    const staff = await registerAndLogin(server, `pilot-staff-${randomUUID()}@example.test`);
    staffToken = staff.token;
    const created = bodyOf<{ id: string }>(await request(server)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Synthetic Pilot', handle: `pilot-${randomUUID().slice(0, 10)}`, defaultCurrency: 'CDF', establishmentName: 'Siège' })
      .expect(201));
    organizationId = created.id;
  });

  afterAll(async () => { if (app) await app.close(); });

  it('keeps pilot provisioning restricted to an authenticated platform administrator', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access`).set('Idempotency-Key', grantKey).send({ reason }).expect(401);
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access`).set('Authorization', `Bearer ${staffToken}`).set('Idempotency-Key', grantKey).send({ reason }).expect(403);
  });

  it('grants Enterprise for 90 days, preserves Connect fallback, and creates no billing record', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const response = await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access`)
      .set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', grantKey).send({ reason }).expect(201);
    const grant = bodyOf<{ id: string; status: string; planCode: string; startsAt: string; endsAt: string; fallbackPlanCode: string; billing: string }>(response);
    expect(grant).toMatchObject({ status: 'GRANTED', planCode: 'ENTERPRISE', fallbackPlanCode: 'CONNECT', billing: 'NOT_CREATED' });
    expect(new Date(grant.endsAt).getTime() - new Date(grant.startsAt).getTime()).toBe(90 * 24 * 60 * 60 * 1000);

    const capabilities = bodyOf<{ plan: { code: string }; modules: Array<{ code: string; allowed: boolean }> }>(await request(server)
      .get(`/api/v1/organizations/${organizationId}/capabilities`).set('Authorization', `Bearer ${staffToken}`).expect(200));
    expect(capabilities.plan.code).toBe('ENTERPRISE');
    expect(capabilities.modules).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'PURCHASES', allowed: true }),
      expect.objectContaining({ code: 'INVENTORY', allowed: true }),
      expect.objectContaining({ code: 'CASH', allowed: true }),
      expect.objectContaining({ code: 'PROJECTS', allowed: true }),
    ]));

    const quotas = bodyOf<Array<{ quotaCode: string; limit: string }>>(await request(server)
      .get(`/api/v1/organizations/${organizationId}/quotas`).set('Authorization', `Bearer ${staffToken}`).expect(200));
    expect(quotas).toEqual(expect.arrayContaining([
      expect.objectContaining({ quotaCode: 'MAX_USERS', limit: '500' }),
      expect.objectContaining({ quotaCode: 'MAX_ESTABLISHMENTS', limit: '100' }),
    ]));
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/entitlements`)
      .set('Authorization', `Bearer ${adminToken}`).send({ moduleCode: 'CRM', effect: 'ALLOW', reason: 'Must not outlive the pilot', endsAt: new Date(new Date(grant.endsAt).getTime() + 1000).toISOString() }).expect(409);
    await expect(prisma.billingSubscriptionTerm.count({ where: { organizationId } })).resolves.toBe(0);
    await expect(prisma.billingCheckoutOrder.count({ where: { organizationId } })).resolves.toBe(0);
    await expect(prisma.auditEvent.count({ where: { organizationId, action: 'PILOT_ACCESS_GRANTED' } })).resolves.toBe(1);
    await expect(prisma.pilotAccessGrant.count({ where: { organizationId } })).resolves.toBe(1);
  });

  it('replays identical requests without extending the pilot and rejects divergent payloads', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const original = bodyOf<{ id: string; startsAt: string; endsAt: string }>(await request(server)
      .post(`/api/v1/platform/organizations/${organizationId}/pilot-access`).set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', grantKey).send({ reason }).expect(201));
    const replay = bodyOf<{ id: string; startsAt: string; endsAt: string }>(await request(server)
      .post(`/api/v1/platform/organizations/${organizationId}/pilot-access`).set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', grantKey).send({ reason }).expect(201));
    expect(replay).toMatchObject({ id: original.id, startsAt: original.startsAt, endsAt: original.endsAt });
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access`).set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', grantKey).send({ reason: `${reason} changed` }).expect(409);
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access`).set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', `pilot-other-${randomUUID()}`).send({ reason }).expect(409);
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access`).set('Authorization', `Bearer ${staffToken}`).set('Idempotency-Key', grantKey).send({ reason }).expect(403);
    await expect(prisma.pilotAccessGrant.count({ where: { organizationId } })).resolves.toBe(1);
  });

  it('refuses an existing allow or quota override that would outlive the pilot term', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const owner = await registerAndLogin(server, `pilot-override-${randomUUID()}@example.test`);
    const created = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${owner.token}`)
      .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Synthetic Override Pilot', handle: `po-${randomUUID().slice(0, 10)}`, defaultCurrency: 'CDF', establishmentName: 'Siège' }).expect(201));
    await request(server).post(`/api/v1/platform/organizations/${created.id}/entitlements`)
      .set('Authorization', `Bearer ${adminToken}`).send({ moduleCode: 'CRM', effect: 'ALLOW', reason: 'Synthetic prior override', endsAt: new Date(Date.now() + 91 * 24 * 60 * 60 * 1000).toISOString() }).expect(201);
    await request(server).post(`/api/v1/platform/organizations/${created.id}/pilot-access`)
      .set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', `pilot-override-${randomUUID()}`).send({ reason }).expect(409);
    await expect(prisma.pilotAccessGrant.count({ where: { organizationId: created.id } })).resolves.toBe(0);
    const effective = await app.get(EffectiveEntitlementsService).resolveForProduct(created.id, 'MONARQUE_CONNECT');
    expect(effective.plan?.code).toBe('CONNECT');
  });

  it('serializes concurrent identical grants and creates only one subscription chain', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const owner = await registerAndLogin(server, `pilot-concurrent-${randomUUID()}@example.test`);
    const created = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${owner.token}`)
      .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Synthetic Concurrent Pilot', handle: `pc-${randomUUID().slice(0, 10)}`, defaultCurrency: 'CDF', establishmentName: 'Siège' }).expect(201));
    const key = `pilot-concurrent-${randomUUID()}`;
    const command = () => request(server).post(`/api/v1/platform/organizations/${created.id}/pilot-access`)
      .set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', key).send({ reason });
    const [first, second] = await Promise.all([command(), command()]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(bodyOf<{ id: string }>(first).id).toBe(bodyOf<{ id: string }>(second).id);
    await expect(prisma.pilotAccessGrant.count({ where: { organizationId: created.id } })).resolves.toBe(1);
    await expect(prisma.subscription.count({ where: { organizationId: created.id, productCode: 'MONARQUE_CONNECT', status: { in: ['TRIALING', 'ACTIVE'] } } })).resolves.toBe(2);
  });

  it('falls back to Connect exactly at day 90 without initiating payment', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const owner = await registerAndLogin(server, `pilot-expiry-${randomUUID()}@example.test`);
    const created = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${owner.token}`)
      .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Synthetic Expiry Pilot', handle: `pe-${randomUUID().slice(0, 10)}`, defaultCurrency: 'CDF', establishmentName: 'Siège' }).expect(201));
    await request(server).post(`/api/v1/platform/organizations/${created.id}/pilot-access`)
      .set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', `pilot-expiry-${randomUUID()}`).send({ reason }).expect(201);
    const grant = await prisma.pilotAccessGrant.findUniqueOrThrow({ where: { organizationId_productCode: { organizationId: created.id, productCode: 'MONARQUE_CONNECT' } } });
    const entitlements = app.get(EffectiveEntitlementsService);
    const beforeExpiry = await entitlements.resolveForProduct(created.id, 'MONARQUE_CONNECT', new Date(grant.endsAt.getTime() - 1));
    const atExpiry = await entitlements.resolveForProduct(created.id, 'MONARQUE_CONNECT', grant.endsAt);
    expect(beforeExpiry.plan?.code).toBe('ENTERPRISE');
    expect(atExpiry.plan?.code).toBe('CONNECT');
    await expect(prisma.billingSubscriptionTerm.count({ where: { organizationId: created.id } })).resolves.toBe(0);
    await expect(prisma.billingPayment.count({ where: { organizationId: created.id } })).resolves.toBe(0);
  });

  it('revokes the free pilot and immediately restores Connect without charging', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const revokeKey = `pilot-revoke-${randomUUID()}`;
    const revokeReason = 'Synthetic pilot revocation test';
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access/revoke`)
      .set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', revokeKey).send({ reason: revokeReason }).expect(201);
    await request(server).post(`/api/v1/platform/organizations/${organizationId}/pilot-access/revoke`)
      .set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', revokeKey).send({ reason: revokeReason }).expect(201);
    const capabilities = bodyOf<{ plan: { code: string }; modules: Array<{ code: string; allowed: boolean }> }>(await request(server)
      .get(`/api/v1/organizations/${organizationId}/capabilities`).set('Authorization', `Bearer ${staffToken}`).expect(200));
    expect(capabilities.plan.code).toBe('CONNECT');
    expect(capabilities.modules).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'PROJECTS', allowed: false }),
    ]));
    await expect(prisma.billingSubscriptionTerm.count({ where: { organizationId } })).resolves.toBe(0);
    await expect(prisma.auditEvent.count({ where: { organizationId, action: 'PILOT_ACCESS_REVOKED' } })).resolves.toBe(1);
    await expect(prisma.subscription.count({ where: { organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE', startsAt: { lte: new Date() } } })).resolves.toBe(1);
  });
});

async function registerAndLogin(server: Parameters<typeof request>[0], email: string): Promise<{ token: string; email: string }> {
  const password = 'correct horse battery staple';
  const registration = bodyOf<{ email: string }>(await request(server).post('/api/v1/auth/register').send({ email, password, firstName: 'Pilot', lastName: 'Test' }).expect(201));
  const login = bodyOf<{ accessToken: string }>(await request(server).post('/api/v1/auth/login').send({ identifier: registration.email, password }).expect(200));
  return { token: login.accessToken, email: registration.email };
}

function bodyOf<T>(response: Response): T { return response.body as T; }
