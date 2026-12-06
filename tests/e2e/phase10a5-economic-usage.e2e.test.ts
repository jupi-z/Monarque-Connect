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

describe('platform economic usage report', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let ownerToken: string;
  let organizationId: string;
  let otherOrganizationId: string;
  let ownerUserId: string;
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

    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const admin = await registerAndLogin(server, `economic-admin-${randomUUID()}@example.test`);
    adminToken = admin.token;
    const adminUserId = (await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: admin.email }, select: { id: true } })).id;
    app.get(ConfigService).set('PLATFORM_ADMIN_USER_IDS', [adminUserId]);

    const owner = await registerAndLogin(server, `economic-owner-${randomUUID()}@example.test`);
    ownerToken = owner.token;
    ownerUserId = (await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: owner.email }, select: { id: true } })).id;
    const created = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Economic usage tenant', handle: `economic-${randomUUID().slice(0, 10)}`,
      defaultCurrency: 'CDF', establishmentName: 'Siège',
    }).expect(201));
    organizationId = created.id;

    await createAvailableDocument(prisma, organizationId, ownerUserId, 'MONARQUE_CONNECT', 1234n);
    await createAvailableDocument(prisma, organizationId, ownerUserId, 'ZAMUREK', 5432n);
    const other = bodyOf<{ id: string }>(await request(server).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Other economic tenant', handle: `economic-other-${randomUUID().slice(0, 10)}`,
      defaultCurrency: 'CDF', establishmentName: 'Siège',
    }).expect(201));
    otherOrganizationId = other.id;
    await createAvailableDocument(prisma, otherOrganizationId, ownerUserId, 'MONARQUE_CONNECT', 9876n);
  });

  afterAll(async () => { if (app) await app.close(); });

  it('restricts the report to a configured platform administrator', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const url = `/api/v1/platform/economics/organizations/${organizationId}/usage?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    await request(server).get(url).expect(401);
    await request(server).get(url).set('Authorization', `Bearer ${ownerToken}`).expect(403);
  });

  it('returns tenant-scoped resource measurements and explicitly leaves costs unmeasured', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const response = await request(server).get(`/api/v1/platform/economics/organizations/${organizationId}/usage`)
      .query({ from, to }).set('Authorization', `Bearer ${adminToken}`).expect(200);
    const report = bodyOf<{
      organizationId: string;
      sharedOrganizationResources: { attribution: string; activeMembers: number; activeEstablishments: number };
      byProduct: Array<{ productCode: string; currentAvailableDocumentStorage: { objectCount: number; bytes: string }; providerCosts?: unknown }>;
      providerCosts: { status: string };
      contributionMargin: { status: string };
    }>(response);
    expect(report.organizationId).toBe(organizationId);
    expect(report.sharedOrganizationResources).toMatchObject({ attribution: 'ORGANIZATION_SHARED', activeMembers: 1, activeEstablishments: 1 });
    expect(report.byProduct.find(({ productCode }) => productCode === 'MONARQUE_CONNECT')?.currentAvailableDocumentStorage).toEqual({ objectCount: 1, bytes: '1234', unit: 'BYTE_SI' });
    expect(report.byProduct.find(({ productCode }) => productCode === 'ZAMUREK')?.currentAvailableDocumentStorage).toEqual({ objectCount: 1, bytes: '5432', unit: 'BYTE_SI' });
    expect(report.providerCosts.status).toBe('NOT_MEASURED');
    expect(report.contributionMargin.status).toBe('NOT_MEASURED');
    expect(JSON.stringify(report)).not.toContain('synthetic.pdf');
    expect(JSON.stringify(report)).not.toContain(ownerUserId);

    const other = bodyOf<typeof report>(await request(server).get(`/api/v1/platform/economics/organizations/${otherOrganizationId}/usage`)
      .query({ from, to }).set('Authorization', `Bearer ${adminToken}`).expect(200));
    expect(other.byProduct.find(({ productCode }) => productCode === 'MONARQUE_CONNECT')?.currentAvailableDocumentStorage).toEqual({ objectCount: 1, bytes: '9876', unit: 'BYTE_SI' });
  });

  it('rejects invalid, reversed, and excessive UTC measurement periods', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const base = `/api/v1/platform/economics/organizations/${organizationId}/usage`;
    const auth = { Authorization: `Bearer ${adminToken}` };
    await request(server).get(base).set(auth).query({ from: '2026-12-01T00:00:00+02:00', to }).expect(400);
    await request(server).get(base).set(auth).query({ from: to, to: from }).expect(400);
    await request(server).get(base).set(auth).query({ from: '2025-01-01T00:00:00.000Z', to }).expect(400);
  });

  it('does not return an empty report for an unknown tenant', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    await request(server).get(`/api/v1/platform/economics/organizations/${randomUUID()}/usage`)
      .set('Authorization', `Bearer ${adminToken}`).query({ from, to }).expect(404);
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
