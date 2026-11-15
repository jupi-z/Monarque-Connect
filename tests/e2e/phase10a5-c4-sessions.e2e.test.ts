import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const password = 'correct horse battery staple';
const generateKeyPairAsync = promisify(generateKeyPair);

describe('C4.3 POS terminal and cash-session HTTP E2E', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token = '';
  let otherToken = '';
  let organizationId = '';
  let otherOrganizationId = '';
  let establishmentId = '';
  let otherEstablishmentId = '';
  let cashAccountId = '';
  let terminalId = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_c4_sessions_e2e';
    process.env.CORS_ORIGINS = '';
    process.env.JWT_ISSUER = 'monarque-connect-c4-sessions-e2e';
    process.env.JWT_AUDIENCE = 'monarque-connect-c4-sessions-api';
    process.env.JWT_KEY_ID = 'c4-sessions-e2e';
    process.env.JWT_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
    process.env.JWT_PUBLIC_KEY_PEM = await exportSPKI(publicKey);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    appRef = app;
    prisma = app.get(PrismaService);
    await seedReferenceData(prisma);

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    token = await registerAndLogin(`c4-pos-${suffix}@example.com`, 'POS Operator');
    const organization = await createOrganization(token, `c4-pos-${suffix}`);
    organizationId = organization.id;
    establishmentId = organization.establishmentId;
    await upgradeToBusiness(organizationId);

    otherToken = await registerAndLogin(`c4-pos-other-${suffix}@example.com`, 'Other Operator');
    const other = await createOrganization(otherToken, `c4-pos-other-${suffix}`);
    otherOrganizationId = other.id;
    otherEstablishmentId = other.establishmentId;
    await upgradeToBusiness(otherOrganizationId);

    const account = await request(server()).post(`/api/v1/organizations/${organizationId}/cash-accounts`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-cash-account-main-01')
      .send({ establishmentId, code: 'POS-CASH', name: 'POS cash drawer', currency: 'CDF' }).expect(201);
    cashAccountId = bodyOf<{ id: string }>(account).id;
  }, 60000);

  afterAll(async () => {
    if (!app) return;
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId].filter(Boolean) } } });
    await app.close();
  });

  it('registers scoped terminals with idempotency and hides them from other tenants', async () => {
    const path = `/api/v1/organizations/${organizationId}/pos/terminals`;
    await request(server()).get(path).query({ productCode: 'MONARQUE_CONNECT', establishmentId }).expect(401);
    const input = { productCode: 'MONARQUE_CONNECT', establishmentId, code: 'FRONT-01', name: 'Front counter' };
    const first = await request(server()).post(path).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-terminal-create-01').send(input).expect(201);
    terminalId = bodyOf<{ id: string }>(first).id;
    expect(bodyOf<{ productCode: string; status: string }>(first)).toMatchObject({ productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' });
    const replay = await request(server()).post(path).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-terminal-create-01').send(input).expect(201);
    expect(bodyOf<{ id: string }>(replay).id).toBe(terminalId);
    await request(server()).post(path).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-terminal-create-01').send({ ...input, name: 'Changed name' }).expect(409);
    await request(server()).get(`${path}/${terminalId}`).set('Authorization', `Bearer ${otherToken}`).expect(403);
    await request(server()).get(`/api/v1/organizations/${otherOrganizationId}/pos/terminals/${terminalId}`).set('Authorization', `Bearer ${otherToken}`).expect(404);
    await request(server()).post(path).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-foreign-est-create').send({ ...input, establishmentId: otherEstablishmentId, code: 'FOREIGN-01' }).expect(403);
    const listed = await request(server()).get(path).query({ productCode: 'MONARQUE_CONNECT', establishmentId }).set('Authorization', `Bearer ${token}`).expect(200);
    expect(bodyOf<{ items: Array<{ id: string }> }>(listed).items.map((item) => item.id)).toContain(terminalId);

    const ownerMembership = await prisma.membership.findFirstOrThrow({ where: { organizationId, role: 'OWNER', status: 'ACTIVE' }, select: { id: true } });
    await prisma.membership.update({ where: { id: ownerMembership.id }, data: { role: 'SALES' } });
    try {
      await request(server()).post(path).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-terminal-create-01').send(input).expect(403);
    } finally {
      await prisma.membership.update({ where: { id: ownerMembership.id }, data: { role: 'OWNER' } });
    }
  });

  it('serializes open-session races, blocks unscoped drawer writes and closes from ledger-derived totals', async () => {
    const sessionsPath = `/api/v1/organizations/${organizationId}/pos/sessions`;
    const openInput = { productCode: 'MONARQUE_CONNECT', establishmentId, terminalId, cashAccountId, openingCount: '100.0000' };
    const openRequests = await Promise.all([
      request(server()).post(sessionsPath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-open-session-first').send(openInput),
      request(server()).post(sessionsPath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-open-session-second').send(openInput),
    ]);
    expect(openRequests.map((response) => response.status).sort()).toEqual([201, 409]);
    const opened = bodyOf<{ id: string; openingCount: string; status: string }>(openRequests.find((response) => response.status === 201)!);
    expect(opened).toMatchObject({ openingCount: '100.0000', status: 'OPEN' });
    const sessionId = opened.id;
    await request(server()).get(`${sessionsPath}/${sessionId}`).set('Authorization', `Bearer ${token}`).expect(200);
    await request(server()).get(`/api/v1/organizations/${otherOrganizationId}/pos/sessions/${sessionId}`).set('Authorization', `Bearer ${otherToken}`).expect(404);
    await request(server()).get(sessionsPath).query({ productCode: 'MONARQUE_CONNECT', establishmentId: otherEstablishmentId }).set('Authorization', `Bearer ${token}`).expect(403);

    await request(server()).post(`/api/v1/organizations/${organizationId}/cash-movements`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-unscoped-cash-write')
      .send({ establishmentId, cashAccountId, direction: 'IN', amount: '10.0000', occurredAt: new Date().toISOString(), reason: 'Must use POS session' })
      .expect(409);
    await request(server()).post(`/api/v1/organizations/${organizationId}/pos/terminals/${terminalId}/deactivate`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-deactivate-open-terminal').send({}).expect(409);

    const closePath = `${sessionsPath}/${sessionId}/close`;
    const closeInput = { countedAmount: '100.0000', reasonCode: 'BALANCED' };
    const closed = await request(server()).post(closePath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-close-session-key-01').send(closeInput).expect(200);
    expect(bodyOf<{ expectedAmount: string; countedAmount: string; varianceAmount: string; status: string }>(closed)).toMatchObject({ expectedAmount: '100.0000', countedAmount: '100.0000', varianceAmount: '0.0000', status: 'CLOSED' });
    const replay = await request(server()).post(closePath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-close-session-key-01').send(closeInput).expect(200);
    expect(bodyOf<{ id: string }>(replay).id).toBe(sessionId);
    await request(server()).post(closePath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-close-session-key-01').send({ countedAmount: '101.0000', reasonCode: 'CASH_VARIANCE' }).expect(409);

    const session = await prisma.cashSession.findUniqueOrThrow({ where: { id: sessionId }, select: { status: true, expectedClosingAmount: true, closingVariance: true } });
    expect(session.status).toBe('CLOSED');
    expect(session.expectedClosingAmount?.toFixed(4)).toBe('100.0000');
    expect(session.closingVariance?.toFixed(4)).toBe('0.0000');
    expect(await prisma.cashMovement.count({ where: { organizationId, cashSessionId: sessionId } })).toBe(0);

    const varianceSession = bodyOf<{ id: string }>(await request(server()).post(sessionsPath)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-open-variance-session').send(openInput).expect(201));
    const varianceClosePath = `${sessionsPath}/${varianceSession.id}/close`;
    await request(server()).post(varianceClosePath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-variance-close-key')
      .send({ countedAmount: '101.0000', reasonCode: 'CASH_VARIANCE' }).expect(400);
    const varianceClose = await request(server()).post(varianceClosePath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-variance-close-key')
      .send({ countedAmount: '101.0000', reasonCode: 'CASH_VARIANCE', note: 'Drawer count exceeded expected amount' }).expect(200);
    expect(bodyOf<{ varianceAmount: string; closingReasonCode: string; closingNote: string }>(varianceClose)).toMatchObject({
      varianceAmount: '1.0000', closingReasonCode: 'CASH_VARIANCE', closingNote: 'Drawer count exceeded expected amount',
    });
    const varianceRow = await prisma.cashSession.findUniqueOrThrow({ where: { id: varianceSession.id }, select: { closingReasonCode: true, closingNote: true } });
    expect(varianceRow).toEqual({ closingReasonCode: 'CASH_VARIANCE', closingNote: 'Drawer count exceeded expected amount' });

    await request(server()).post(`/api/v1/organizations/${organizationId}/pos/terminals/${terminalId}/deactivate`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-deactivate-terminal-closed').send({}).expect(200);
    await request(server()).post(`/api/v1/organizations/${organizationId}/pos/terminals/${terminalId}/activate`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-reactivate-terminal').send({}).expect(200);
  });

  async function registerAndLogin(email: string, name: string): Promise<string> {
    const [firstName, lastName] = name.split(' ');
    const registration = await request(server()).post('/api/v1/auth/register').send({ email, password, firstName, lastName }).expect(201);
    const login = await request(server()).post('/api/v1/auth/login').send({ identifier: bodyOf<{ email: string }>(registration).email, password }).expect(200);
    return bodyOf<{ accessToken: string }>(login).accessToken;
  }

  async function createOrganization(authToken: string, handle: string): Promise<{ id: string; establishmentId: string }> {
    const response = await request(server()).post('/api/v1/organizations').set('Authorization', `Bearer ${authToken}`)
      .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'C4 POS E2E organization', handle, defaultCurrency: 'CDF', establishmentName: 'Main site' }).expect(201);
    const body = bodyOf<{ id: string; establishment: { id: string } }>(response);
    return { id: body.id, establishmentId: body.establishment.id };
  }

  async function upgradeToBusiness(id: string): Promise<void> {
    const business = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'BUSINESS', version: 1 } }, select: { id: true } });
    await prisma.subscription.updateMany({ where: { organizationId: id }, data: { planVersionId: business.id, startsAt: new Date('2020-01-01T00:00:00.000Z') } });
  }
});

function bodyOf<T>(response: Response): T { return response.body as T; }
let appRef!: INestApplication;
function server(): Parameters<typeof request>[0] { return appRef.getHttpServer() as Parameters<typeof request>[0]; }
