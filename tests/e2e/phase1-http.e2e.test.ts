import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateKeyPair } from 'node:crypto';
import { promisify } from 'node:util';
import { exportPKCS8, exportSPKI } from 'jose';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ProblemDetailsFilter } from '../../src/http/problem-details.filter.js';
import { seedReferenceData } from '../../prisma/seed.js';
import { expectHttpStatusWithDiagnostics } from '../setup/http-diagnostics.js';
import { authorizationSnapshot } from '../setup/authorization-snapshot.js';

const generateKeyPairAsync = promisify(generateKeyPair);

describe('Identity, tenancy and Phase 2 HTTP flows', () => {
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_test';
  let app: INestApplication;
  let ownerToken = '';
  let organizationId = '';
  let prisma: PrismaService;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = connectionString;
    process.env.CORS_ORIGINS = '';
    process.env.JWT_ISSUER = 'monarque-connect-test';
    process.env.JWT_AUDIENCE = 'monarque-connect-api-test';
    process.env.JWT_KEY_ID = 'e2e-key-1';
    process.env.JWT_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
    process.env.JWT_PUBLIC_KEY_PEM = await exportSPKI(publicKey);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.businessType.upsert({ where: { code: 'COMMERCE_DISTRIBUTION' }, update: { active: true }, create: { code: 'COMMERCE_DISTRIBUTION', name: 'Commerce & distribution', sortOrder: 10 } });
    await prisma.opportunity.deleteMany();
    await prisma.lead.deleteMany();
    await prisma.paymentRecord.deleteMany();
    await prisma.invoiceLine.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.salesOrderLine.deleteMany();
    await prisma.salesOrder.deleteMany();
    await prisma.quoteLine.deleteMany();
    await prisma.quote.deleteMany();
    await prisma.warehouse.deleteMany();
    await prisma.item.deleteMany();
    await prisma.businessParty.deleteMany();
    await prisma.auditEvent.deleteMany();
    await prisma.membershipEstablishmentScope.deleteMany();
    await prisma.invitationEstablishmentScope.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.establishment.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.refreshSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.loginRateLimitBucket.deleteMany();
    await prisma.eventConsumerReceipt.deleteMany();
    await prisma.outboxEvent.deleteMany();
    await seedReferenceData(prisma);
  });

  afterAll(async () => { if (app) await app.close(); });

  it('proves current-user organization entry, caller-owned creation and cross-tenant denial', async () => {
    const server = app.getHttpServer() as unknown as Parameters<typeof request>[0];
    const anonymousHandle = `anonymous-tenant-${Date.now()}`;
    const anonymousOrganization = await request(server).post('/api/v1/organizations').send({
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Anonymous tenant', handle: anonymousHandle,
      defaultCurrency: 'EUR', establishmentName: 'Main office',
    }).expect(401);
    expect(anonymousOrganization.body).toHaveProperty('type');
    const registration = await request(server).post('/api/v1/auth/register').send({ email: 'http-owner@example.com', password: 'correct horse battery staple', firstName: 'HTTP', lastName: 'Owner' }).expect(201);
    const registrationBody = bodyOf<{ email: string; id: string }>(registration);
    expect(registrationBody.email).toBe('http-owner@example.com');
    const login = await request(server).post('/api/v1/auth/login').send({ identifier: 'http-owner@example.com', password: 'correct horse battery staple' }).expect(200);
    ownerToken = bodyOf<{ accessToken: string }>(login).accessToken;
    const me = await request(server).get('/api/v1/auth/me').set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<{ email: string }>(me).email).toBe('http-owner@example.com');
    for (const [path, expectedKeys, versionPrefix] of [
      ['/api/v1/catalog/currencies', ['code', 'minorUnitDigits', 'registryVersion', 'sourceRevision'], 'currencies-v'],
      ['/api/v1/catalog/measure-units', ['code', 'displayName', 'dimension', 'baseUnitCode', 'numerator', 'denominator', 'registryVersion', 'sourceRevision'], 'measure-units-v'],
    ] as const) {
      await request(server).get(path).expect(401);
      const registry = bodyOf<{ version: string; items: Array<Record<string, unknown>> }>(await request(server)
        .get(path).set('Authorization', `Bearer ${ownerToken}`).expect(200));
      expect(registry.version).toMatch(new RegExp(`^${versionPrefix}\\d+$`));
      expect(registry.items.length).toBeGreaterThan(0);
      for (const item of registry.items) {
        expect(Object.keys(item).sort()).toEqual([...expectedKeys].sort());
        expect(item).not.toHaveProperty('organizationId');
        expect(item).not.toHaveProperty('establishmentId');
      }
    }
    await request(server).get('/api/v1/organizations').expect(401);
    await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Enterprise attempt', handle: 'enterprise-attempt', defaultCurrency: 'EUR', establishmentName: 'Main office', planCode: 'ENTERPRISE' }).expect(400);
    await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Forged owner attempt', handle: 'forged-owner-attempt', defaultCurrency: 'EUR', establishmentName: 'Main office', ownerUserId: registrationBody.id }).expect(400);
    expect(await prisma.organization.count({ where: { handle: { in: [anonymousHandle, 'forged-owner-attempt'] } } })).toBe(0);
    const organizationResponse = await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'HTTP Tenant', handle: 'http-tenant', defaultCurrency: 'EUR', establishmentName: 'Main office' });
    const organization = await expectHttpStatusWithDiagnostics(organizationResponse, 201, 'Phase 1 HTTP E2E', 'create organization', async () => {
      const [existing, owner, connectPlan] = await Promise.all([
        prisma.organization.findMany({ where: { handle: 'http-tenant' }, select: { status: true, businessTypeCode: true } }),
        prisma.user.findUnique({ where: { normalizedEmail: 'http-owner@example.com' }, select: { status: true, memberships: { select: { status: true, role: true } } } }),
        prisma.planVersion.findUnique({ where: { planCode_version: { planCode: 'CONNECT', version: 1 } }, select: { status: true, planCode: true, version: true, modules: { select: { moduleCode: true, defaultEnabled: true } }, quotas: { select: { quotaCode: true, mode: true, limitValue: true } } } }),
      ]);
      return { existingOrganizationsWithHandle: existing, ownerAccount: owner, connectPlan };
    });
    const organizationBody = bodyOf<{ id: string; establishment: { isPrimary: boolean } }>(organization);
    organizationId = organizationBody.id;
    expect(organizationBody.establishment.isPrimary).toBe(true);
    await expect(prisma.membership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId, userId: registrationBody.id } } }))
      .resolves.toMatchObject({ role: 'OWNER', status: 'ACTIVE', scopeMode: 'ALL_ESTABLISHMENTS' });
    const organizations = await request(server).get('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<unknown[]>(organizations)).toHaveLength(1);
    const establishments = await request(server).get(`/api/v1/organizations/${organizationId}/establishments`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<unknown[]>(establishments)).toHaveLength(1);
    const establishment = bodyOf<Array<{ id: string }>>(establishments)[0]!;
    const detail = await request(server).get(`/api/v1/organizations/${organizationId}/establishments/${establishment.id}`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<{ id: string }>(detail).id).toBe(establishment.id);
    const updated = await request(server).patch(`/api/v1/organizations/${organizationId}/establishments/${establishment.id}`).set('Authorization', `Bearer ${ownerToken}`).send({ name: 'Renamed main office' }).expect(200);
    expect(bodyOf<{ name: string }>(updated).name).toBe('Renamed main office');
    const capabilities = await request(server).get(`/api/v1/organizations/${organizationId}/capabilities?establishmentId=${establishment.id}`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<{ role: string; activeEstablishmentId: string; establishments: unknown[] }>(capabilities)).toMatchObject({ role: 'OWNER', activeEstablishmentId: establishment.id });
    expect(bodyOf<{ role: string; establishments: unknown[] }>(capabilities).establishments).toHaveLength(1);
    const modules = await request(server).get(`/api/v1/organizations/${organizationId}/modules`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<Array<{ code: string; entitled: boolean; active: boolean }>>(modules).find((module) => module.code === 'CATALOG')).toMatchObject({ entitled: true, active: true });
    await request(server).patch(`/api/v1/organizations/${organizationId}/modules/CATALOG`).set('Authorization', `Bearer ${ownerToken}`).send({ enabled: false, reason: 'HTTP E2E deactivation proof' }).expect(200);
    const deactivatedCapabilities = await request(server).get(`/api/v1/organizations/${organizationId}/capabilities`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const catalogDecision = bodyOf<{ modules: Array<{ code: string; allowed: boolean; reason: string }> }>(deactivatedCapabilities).modules.find((module) => module.code === 'CATALOG');
    if (catalogDecision?.reason !== 'MODULE_DEACTIVATED') {
      console.error(`[phase1-entitlement-test-diagnostic] ${JSON.stringify({ decision: catalogDecision, sqlSnapshot: await authorizationSnapshot(prisma, organizationId) })}`);
    }
    expect(catalogDecision).toMatchObject({ allowed: false, reason: 'MODULE_DEACTIVATED' });
    const reactivationResponse = await request(server).patch(`/api/v1/organizations/${organizationId}/modules/CATALOG`).set('Authorization', `Bearer ${ownerToken}`).send({ enabled: true, reason: 'HTTP E2E reactivation proof' });
    await expectHttpStatusWithDiagnostics(reactivationResponse, 200, 'Phase 1 HTTP E2E', 'reactivate CATALOG', () => authorizationSnapshot(prisma, organizationId));
    const quotas = await request(server).get(`/api/v1/organizations/${organizationId}/quotas`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<Array<{ quotaCode: string; mode: string; limit: string; used: string; reserved: string }>>(quotas)).toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', mode: 'CAPACITY', limit: '2', used: '1', reserved: '0' })]));
    const otherRegistration = await request(server).post('/api/v1/auth/register').send({ email: 'http-other@example.com', password: 'correct horse battery staple', firstName: 'HTTP', lastName: 'Other' }).expect(201);
    const otherRegistrationBody = bodyOf<{ email: string }>(otherRegistration);
    const otherLogin = await request(server).post('/api/v1/auth/login').send({ identifier: otherRegistrationBody.email, password: 'correct horse battery staple' }).expect(200);
    const outsiderToken = bodyOf<{ accessToken: string }>(otherLogin).accessToken;
    const outsiderOrganizations = await request(server).get('/api/v1/organizations').set('Authorization', `Bearer ${outsiderToken}`).expect(200);
    expect(bodyOf<Array<{ id: string }>>(outsiderOrganizations)).toEqual([]);
    const forbidden = await request(server).get(`/api/v1/organizations/${organizationId}`).set('Authorization', `Bearer ${outsiderToken}`).expect('Content-Type', /application\/problem\+json/).expect(403);
    expect(bodyOf<{ type: string; requestId: string }>(forbidden).type).toContain('/problems/403');
    expect(bodyOf<{ type: string; requestId: string }>(forbidden).requestId).toBeTruthy();
  });

  it('exposes owner transfer only to the initiating owner and authenticated recipient', async () => {
    const server = app.getHttpServer() as unknown as Parameters<typeof request>[0];
    const suffix = `${Date.now()}`;
    const ownerEmail = `owner-transfer-owner-${suffix}@example.com`;
    const ownerRegistration = await request(server).post('/api/v1/auth/register')
      .send({ email: ownerEmail, password: 'correct horse battery staple', firstName: 'Transfer', lastName: 'Owner' }).expect(201);
    const ownerLogin = await request(server).post('/api/v1/auth/login')
      .send({ identifier: bodyOf<{ email: string }>(ownerRegistration).email, password: 'correct horse battery staple' }).expect(200);
    const transferOwnerToken = bodyOf<{ accessToken: string }>(ownerLogin).accessToken;
    const transferOrganization = await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${transferOwnerToken}`)
      .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Owner transfer E2E', handle: `owner-transfer-${suffix}`, defaultCurrency: 'CDF', establishmentName: 'Head office' }).expect(201);
    const transferOrganizationId = bodyOf<{ id: string }>(transferOrganization).id;
    const recipientEmail = `owner-transfer-recipient-${suffix}@example.com`;
    const invitation = await request(server).post(`/api/v1/organizations/${transferOrganizationId}/invitations`)
      .set('Authorization', `Bearer ${transferOwnerToken}`)
      .send({ email: recipientEmail, role: 'ADMIN', scopeMode: 'ALL_ESTABLISHMENTS' })
      .expect(201);
    const invitationBody = bodyOf<{ token: string }>(invitation);
    await request(server).post(`/api/v1/invitations/${invitationBody.token}/accept`)
      .set('Idempotency-Key', `unauthenticated-invitation-${suffix}`).expect(401);
    const wrongUserRegistration = await request(server).post('/api/v1/auth/register')
      .send({ email: `owner-transfer-wrong-${suffix}@example.com`, password: 'correct horse battery staple', firstName: 'Wrong', lastName: 'Invitee' }).expect(201);
    const wrongUserLogin = await request(server).post('/api/v1/auth/login')
      .send({ identifier: bodyOf<{ email: string }>(wrongUserRegistration).email, password: 'correct horse battery staple' }).expect(200);
    const wrongUserToken = bodyOf<{ accessToken: string }>(wrongUserLogin).accessToken;
    await request(server).post(`/api/v1/invitations/${invitationBody.token}/accept`)
      .set('Authorization', `Bearer ${wrongUserToken}`).set('Idempotency-Key', `wrong-invitee-${suffix}`).expect(404);
    const pendingInvitation = await prisma.invitation.findFirstOrThrow({ where: { organizationId: transferOrganizationId, normalizedEmail: recipientEmail.toLowerCase() } });
    expect(pendingInvitation.status).toBe('PENDING');
    expect(await prisma.membership.count({ where: { organizationId: transferOrganizationId, user: { normalizedEmail: `owner-transfer-wrong-${suffix}@example.com` } } })).toBe(0);
    const recipientRegistration = await request(server).post('/api/v1/auth/register')
      .send({ email: recipientEmail, password: 'correct horse battery staple', firstName: 'Transfer', lastName: 'Recipient' })
      .expect(201);
    const recipientLogin = await request(server).post('/api/v1/auth/login')
      .send({ identifier: bodyOf<{ email: string }>(recipientRegistration).email, password: 'correct horse battery staple' })
      .expect(200);
    const recipientToken = bodyOf<{ accessToken: string }>(recipientLogin).accessToken;
    const acceptedInvitation = await request(server).post(`/api/v1/invitations/${invitationBody.token}/accept`)
      .set('Authorization', `Bearer ${recipientToken}`).set('Idempotency-Key', `owner-transfer-invite-${suffix}`).expect(201);
    const recipientMembershipId = bodyOf<{ membershipId: string }>(acceptedInvitation).membershipId;
    const transferPath = `/api/v1/organizations/${transferOrganizationId}/owner-transfer`;

    await request(server).get(transferPath).expect(401);
    await request(server).get(transferPath).set('Authorization', `Bearer ${transferOwnerToken}`).expect(200).expect((response) => expect(bodyOf<{ transfer: unknown }>(response).transfer).toBeNull());
    const transferResponse = await request(server).post(transferPath).set('Authorization', `Bearer ${transferOwnerToken}`)
      .send({ targetMembershipId: recipientMembershipId, reason: 'Owner handover HTTP E2E' }).expect(201);
    const transfer = bodyOf<{ id: string; status: string; targetMembershipId: string }>(transferResponse);
    expect(transfer).toMatchObject({ status: 'PENDING', targetMembershipId: recipientMembershipId });
    await request(server).get(transferPath).set('Authorization', `Bearer ${recipientToken}`).expect(200).expect((response) => expect(bodyOf<{ transfer: { id: string } }>(response).transfer.id).toBe(transfer.id));

    const outsiderRegistration = await request(server).post('/api/v1/auth/register')
      .send({ email: `owner-transfer-outsider-${suffix}@example.com`, password: 'correct horse battery staple', firstName: 'Outside', lastName: 'User' }).expect(201);
    const outsiderLogin = await request(server).post('/api/v1/auth/login')
      .send({ identifier: bodyOf<{ email: string }>(outsiderRegistration).email, password: 'correct horse battery staple' }).expect(200);
    const outsiderToken = bodyOf<{ accessToken: string }>(outsiderLogin).accessToken;
    const outsiderInvite = await request(server).post(`/api/v1/organizations/${transferOrganizationId}/invitations`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ email: `owner-transfer-outsider-invite-${suffix}@example.com`, role: 'VIEWER', scopeMode: 'ALL_ESTABLISHMENTS' })
      .expect(403);
    expect(outsiderInvite.body).toHaveProperty('type');
    expect(await prisma.invitation.count({ where: { organizationId: transferOrganizationId, normalizedEmail: `owner-transfer-outsider-invite-${suffix}@example.com` } })).toBe(0);
    await request(server).post(`${transferPath}/${transfer.id}/accept`).set('Authorization', `Bearer ${outsiderToken}`).expect(403);
    await request(server).post(`${transferPath}/${transfer.id}/accept`).set('Authorization', `Bearer ${transferOwnerToken}`).expect(404);
    const currentOwnerMembership = await prisma.membership.findFirstOrThrow({ where: { organizationId: transferOrganizationId, role: 'OWNER', status: 'ACTIVE' } });
    await request(server).patch(`/api/v1/organizations/${transferOrganizationId}/members/${currentOwnerMembership.id}`)
      .set('Authorization', `Bearer ${transferOwnerToken}`).send({ role: 'ADMIN' }).expect(409);

    await request(server).post(`${transferPath}/${transfer.id}/accept`).set('Authorization', `Bearer ${recipientToken}`).expect(200).expect((response) => expect(bodyOf<{ status: string }>(response).status).toBe('ACCEPTED'));
    await request(server).post(`${transferPath}/${transfer.id}/accept`).set('Authorization', `Bearer ${recipientToken}`).expect(200).expect((response) => expect(bodyOf<{ status: string }>(response).status).toBe('ACCEPTED'));
    await request(server).get(transferPath).set('Authorization', `Bearer ${transferOwnerToken}`).expect(200).expect((response) => expect(bodyOf<{ transfer: unknown }>(response).transfer).toBeNull());
    const memberships = await request(server).get(`/api/v1/organizations/${transferOrganizationId}/members`).set('Authorization', `Bearer ${recipientToken}`).expect(200);
    const membershipRows = bodyOf<Array<{ id: string; role: string; user: { email: string } }>>(memberships);
    expect(membershipRows.find((member) => member.id === recipientMembershipId)?.role).toBe('OWNER');
    expect(membershipRows.find((member) => member.user.email === recipientEmail)?.role).toBe('OWNER');
  });

  it('rate-limits repeated failed login attempts without revealing account existence', async () => {
    const server = app.getHttpServer() as unknown as Parameters<typeof request>[0];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(server).post('/api/v1/auth/login').send({ identifier: 'unknown-rate-limited@example.com', password: 'wrong password' }).expect(401);
    }
    await request(server).post('/api/v1/auth/login').send({ identifier: 'unknown-rate-limited@example.com', password: 'wrong password' }).expect(429);
  });

  it('rejects unauthenticated requests on every runtime route guarded by AuthGuard', async () => {
    const server = app.getHttpServer() as unknown as Parameters<typeof request>[0];
    const manifest = JSON.parse(readFileSync(new URL('../../Docs/164_C2_ACCESS_POLICY_MANIFEST.json', import.meta.url), 'utf8')) as {
      routes: Array<{ method: string; path: string; runtimeStatus: string; localAuthGuards: string[] }>;
    };
    const protectedRoutes = manifest.routes.filter((route) => route.runtimeStatus === 'implemented' && route.localAuthGuards.includes('AuthGuard'));
    expect(protectedRoutes.length).toBeGreaterThan(0);

    for (const route of protectedRoutes) {
      const path = `/api/v1${route.path.replace(/\\{([^}]+)\\}/g, (_match, name: string) => {
        if (name === 'productCode') return 'MONARQUE_CONNECT';
        if (name === 'moduleCode') return 'CRM';
        if (name === 'provider') return 'TEST';
        if (name === 'token') return 'synthetic-invalid-token';
        return '00000000-0000-4000-8000-000000000001';
      })}`;
      let response: Response;
      switch (route.method) {
        case 'GET': response = await request(server).get(path); break;
        case 'POST': response = await request(server).post(path); break;
        case 'PUT': response = await request(server).put(path); break;
        case 'PATCH': response = await request(server).patch(path); break;
        case 'DELETE': response = await request(server).delete(path); break;
        default: throw new Error(`Unsupported route method in C2 manifest: ${route.method}`);
      }
      expect(response.status, `Unauthenticated ${route.method} ${route.path}`).toBe(401);
    }
  });

});

function bodyOf<T>(response: Response): T {
  return response.body as T;
}
