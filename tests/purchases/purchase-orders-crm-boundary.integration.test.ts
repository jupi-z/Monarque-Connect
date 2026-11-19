import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPair, randomUUID } from 'node:crypto';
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

const generateKeyPairAsync = promisify(generateKeyPair);
const password = 'correct horse battery staple';
const productCode = 'MONARQUE_CONNECT';

describe('Purchase order supplier authorization boundary', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let buyerToken = '';
  let supplierToken = '';
  let buyerOrganizationId = '';
  let buyerEstablishmentId = '';
  let networkSupplierOrganizationId = '';
  let localSupplierPartyId = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_purchase_crm_boundary';
    process.env.CORS_ORIGINS = '';
    process.env.JWT_ISSUER = 'purchase-crm-boundary-test';
    process.env.JWT_AUDIENCE = 'purchase-crm-boundary-api';
    process.env.JWT_KEY_ID = 'purchase-crm-boundary';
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

    const buyer = await createUser(app, 'purchase-boundary-buyer');
    const networkSupplier = await createUser(app, 'purchase-boundary-network');
    buyerToken = buyer.token;
    supplierToken = networkSupplier.token;

    const buyerOrganization = await createOrganization(app, buyerToken, 'purchase-boundary-buyer');
    const networkSupplierOrganization = await createOrganization(app, supplierToken, 'purchase-boundary-network');
    buyerOrganizationId = buyerOrganization.id;
    buyerEstablishmentId = buyerOrganization.establishmentId;
    networkSupplierOrganizationId = networkSupplierOrganization.id;

    const business = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'BUSINESS', version: 1 } }, select: { id: true } });
    await prisma.subscription.updateMany({ where: { organizationId: { in: [buyerOrganizationId, networkSupplierOrganizationId] } }, data: { planVersionId: business.id, startsAt: new Date('2020-01-01T00:00:00.000Z') } });

    await request(serverOf(app)).patch(`/api/v1/organizations/${networkSupplierOrganizationId}/network-profile`).set('Authorization', `Bearer ${supplierToken}`).send({ isPublic: true, displayName: 'Network Supplier', categories: ['supplier'], publishedItemIds: [] }).expect(200);
    const connection = await request(serverOf(app)).post(`/api/v1/organizations/${buyerOrganizationId}/connection-requests`).set('Authorization', `Bearer ${buyerToken}`).send({ targetOrganizationId: networkSupplierOrganizationId }).expect(201);
    await request(serverOf(app)).patch(`/api/v1/organizations/${networkSupplierOrganizationId}/connection-requests/${bodyOf<{ id: string }>(connection).id}`).set('Authorization', `Bearer ${supplierToken}`).send({ status: 'ACCEPTED' }).expect(200);

    const party = await request(serverOf(app)).post(`/api/v1/organizations/${buyerOrganizationId}/parties`).set('Authorization', `Bearer ${buyerToken}`).send({ type: 'SUPPLIER', displayName: 'Local Supplier', email: 'local-supplier@example.com' }).expect(201);
    localSupplierPartyId = bodyOf<{ id: string }>(party).id;
  }, 60000);

  afterAll(async () => {
    if (app) await app.close();
  });

  it('rejects a local supplier without CRM before idempotency, order, audit, or outbox writes', async () => {
    await setCrmEnabled(false);
    try {
      const before = await mutationCounts();
      await request(serverOf(app)).post(purchaseOrdersPath()).set('Authorization', `Bearer ${buyerToken}`).set('Idempotency-Key', `crm-denied-${randomUUID()}`).send(localPayload()).expect(403);
      await expect(mutationCounts()).resolves.toEqual(before);
    } finally {
      await setCrmEnabled(true);
    }
  });

  it('creates a local-supplier order when CRM is enabled', async () => {
    await setCrmEnabled(true);
    const before = await mutationCounts();
    const response = await request(serverOf(app)).post(purchaseOrdersPath()).set('Authorization', `Bearer ${buyerToken}`).set('Idempotency-Key', `crm-allowed-${randomUUID()}`).send(localPayload()).expect(201);
    expect(bodyOf<{ supplierKind: string; supplierDisplayName: string }>(response)).toMatchObject({ supplierKind: 'LOCAL_PARTY', supplierDisplayName: 'Local Supplier' });
    await expect(mutationCounts()).resolves.toEqual({ orders: before.orders + 1, idempotency: before.idempotency + 1, audit: before.audit + 1, outbox: before.outbox + 1 });
  });

  it('keeps an RFQ-attributed order independent from the CRM module', async () => {
    const rfq = await request(serverOf(app)).post(`/api/v1/organizations/${buyerOrganizationId}/supplier-rfqs`).set('Authorization', `Bearer ${buyerToken}`).set('Idempotency-Key', `rfq-${randomUUID()}`).send({ establishmentId: buyerEstablishmentId, title: 'RFQ source', currency: 'EUR', lines: [{ descriptionSnapshot: 'Copper', unitSnapshot: 'KG', quantity: '2' }], recipients: [{ localPartyId: localSupplierPartyId }] }).expect(201);
    const rfqBody = bodyOf<{ id: string; recipients: Array<{ id: string }>; lines: Array<{ id: string }> }>(rfq);
    const recipient = rfqBody.recipients[0];
    const line = rfqBody.lines[0];
    if (!recipient || !line) throw new Error('RFQ fixture is incomplete');
    await request(serverOf(app)).post(`/api/v1/organizations/${buyerOrganizationId}/supplier-rfqs/${rfqBody.id}/send`).set('Authorization', `Bearer ${buyerToken}`).set('Idempotency-Key', `rfq-send-${randomUUID()}`).expect(200);

    await setCrmEnabled(false);
    try {
      const response = await request(serverOf(app)).post(purchaseOrdersPath()).set('Authorization', `Bearer ${buyerToken}`).set('Idempotency-Key', `rfq-order-${randomUUID()}`).send({ establishmentId: buyerEstablishmentId, sourceSupplierRfqId: rfqBody.id, sourceRecipientId: recipient.id, currency: 'EUR', lines: [{ sourceRfqLineId: line.id, descriptionSnapshot: 'ignored', unitSnapshot: 'ignored', quantity: '1', unitPrice: '10', taxMode: 'EXCLUSIVE', taxRate: '0' }] }).expect(201);
      expect(bodyOf<{ sourceSupplierRfqId: string; supplierKind: string }>(response)).toMatchObject({ sourceSupplierRfqId: rfqBody.id, supplierKind: 'LOCAL_PARTY' });
    } finally {
      await setCrmEnabled(true);
    }
  });

  it('keeps a Network-supplier order independent from the CRM module', async () => {
    await setCrmEnabled(false);
    try {
      const response = await request(serverOf(app)).post(purchaseOrdersPath()).set('Authorization', `Bearer ${buyerToken}`).set('Idempotency-Key', `network-order-${randomUUID()}`).send({ establishmentId: buyerEstablishmentId, supplierNetworkOrganizationId: networkSupplierOrganizationId, currency: 'EUR', lines: [{ descriptionSnapshot: 'Network item', unitSnapshot: 'EA', quantity: '1', unitPrice: '15', taxMode: 'EXCLUSIVE', taxRate: '0' }] }).expect(201);
      expect(bodyOf<{ supplierKind: string; supplierDisplayName: string }>(response)).toMatchObject({ supplierKind: 'NETWORK_ORGANIZATION', supplierDisplayName: 'Network Supplier' });
    } finally {
      await setCrmEnabled(true);
    }
  });

  async function setCrmEnabled(enabled: boolean): Promise<void> {
    await prisma.organizationModuleActivation.upsert({
      where: { organizationId_productCode_moduleCode: { organizationId: buyerOrganizationId, productCode, moduleCode: 'CRM' } },
      update: { enabled },
      create: { id: randomUUID(), organizationId: buyerOrganizationId, productCode, moduleCode: 'CRM', enabled },
    });
  }

  async function mutationCounts(): Promise<{ orders: number; idempotency: number; audit: number; outbox: number }> {
    const [orders, idempotency, audit, outbox] = await Promise.all([
      prisma.purchaseOrder.count({ where: { organizationId: buyerOrganizationId } }),
      prisma.purchaseIdempotencyKey.count({ where: { organizationId: buyerOrganizationId, operation: 'PURCHASE_ORDER_CREATE' } }),
      prisma.auditEvent.count({ where: { organizationId: buyerOrganizationId, targetType: 'PurchaseOrder' } }),
      prisma.outboxEvent.count({ where: { organizationId: buyerOrganizationId, eventType: 'purchases.purchase_order.created.v1' } }),
    ]);
    return { orders, idempotency, audit, outbox };
  }

  function purchaseOrdersPath(): string { return `/api/v1/organizations/${buyerOrganizationId}/purchase-orders`; }
  function localPayload(): Record<string, unknown> { return { establishmentId: buyerEstablishmentId, supplierPartyId: localSupplierPartyId, currency: 'EUR', lines: [{ descriptionSnapshot: 'Local item', unitSnapshot: 'EA', quantity: '1', unitPrice: '10', taxMode: 'EXCLUSIVE', taxRate: '0' }] }; }
});

async function createUser(app: INestApplication, slug: string): Promise<{ token: string }> {
  const email = `${slug}-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`;
  const registration = await request(serverOf(app)).post('/api/v1/auth/register').send({ email, password, firstName: slug, lastName: 'Owner' }).expect(201);
  const login = await request(serverOf(app)).post('/api/v1/auth/login').send({ identifier: bodyOf<{ email: string }>(registration).email, password }).expect(200);
  return { token: bodyOf<{ accessToken: string }>(login).accessToken };
}

async function createOrganization(app: INestApplication, token: string, slug: string): Promise<{ id: string; establishmentId: string }> {
  const response = await request(serverOf(app)).post('/api/v1/organizations').set('Authorization', `Bearer ${token}`).send({ businessTypeCode: 'MINING_SUPPLIER_B2B', name: `Purchase boundary ${slug}`, handle: `${slug}-${Date.now()}-${randomUUID().slice(0, 8)}`, defaultCurrency: 'EUR', establishmentName: 'Main office' }).expect(201);
  const organization = bodyOf<{ id: string; establishment: { id: string } }>(response);
  return { id: organization.id, establishmentId: organization.establishment.id };
}

function bodyOf<T>(response: Response): T { return response.body as T; }
function serverOf(application: INestApplication): Parameters<typeof request>[0] { return application.getHttpServer() as Parameters<typeof request>[0]; }
