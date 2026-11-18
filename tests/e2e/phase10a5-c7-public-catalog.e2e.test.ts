import { generateKeyPair, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportPKCS8, exportSPKI } from 'jose';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ProblemDetailsFilter } from '../../src/http/problem-details.filter.js';
import { seedReferenceData } from '../../prisma/seed.js';

const generateKeyPairAsync = promisify(generateKeyPair);
const ROOT = '/api/v1';
type PublicPricePayload = { amount: string; currencyCode: string; priceUnitCode: string; version: number };
type PublicOfferPayload = { publicationId: string; offerId: string; displayName: string; sellUnitCode: string; prices: PublicPricePayload[]; publishedAt: string; updatedAt: string };
type PublicOfferPagePayload = { items: PublicOfferPayload[]; nextCursor: string | null };

describe('C7 public catalog publication HTTP boundary', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_c7_public_e2e';
    process.env.CORS_ORIGINS = '';
    process.env.JWT_ISSUER = 'monarque-connect-c7-public-e2e';
    process.env.JWT_AUDIENCE = 'monarque-connect-c7-public-api';
    process.env.JWT_KEY_ID = 'c7-public-e2e';
    process.env.PUBLIC_CATALOG_CURSOR_SECRET = 'c7-public-catalog-cursor-secret-for-tests';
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
  });

  afterAll(async () => { if (app) await app.close(); });

  it('publishes only explicitly named offers and isolates publication by tenant and establishment', async () => {
    const server = serverOf(app);
    const ownerA = await createTenant(server, prisma, 'c7-public-a');
    const ownerB = await createTenant(server, prisma, 'c7-public-b');
    const siteA = await primaryEstablishment(prisma, ownerA.organizationId);
    const secondSiteA = await createEstablishment(prisma, ownerA.organizationId);
    const siteB = await primaryEstablishment(prisma, ownerB.organizationId);
    const offerA = await createPricedOffer(server, ownerA, 'Public offer A');
    const offerB = await createPricedOffer(server, ownerB, 'Public offer B');
    const publicPath = (organizationId: string, establishmentId: string) => `${ROOT}/public/v1/products/MONARQUE_CONNECT/organizations/${organizationId}/establishments/${establishmentId}/catalog/offers`;

    await request(server).get(publicPath(ownerA.organizationId, siteA)).expect(200).expect({ items: [], nextCursor: null });
    const published = bodyOf<{ publicationId: string; organizationId: string; productCode: string; offerId: string; establishmentId: string; status: string }>(await request(server).put(`${ROOT}/organizations/${ownerA.organizationId}/catalog/offers/${offerA.id}/publications/${siteA}`)
      .set('Authorization', `Bearer ${ownerA.token}`).set('Idempotency-Key', `c7-public-publish-${randomUUID()}`)
      .send({ expectedOfferVersion: offerA.version }).expect(200));
    expect(published).toMatchObject({ organizationId: ownerA.organizationId, productCode: 'MONARQUE_CONNECT', offerId: offerA.id, establishmentId: siteA, status: 'PUBLISHED' });
    await expect(prisma.auditEvent.count({ where: { organizationId: ownerA.organizationId, targetType: 'PublicCatalogPublication', targetId: published.publicationId, action: 'CATALOG_OFFER_PUBLICATION_CHANGED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId: ownerA.organizationId, aggregateType: 'PublicCatalogPublication', aggregateId: published.publicationId, eventType: 'catalog.offer_publication.changed' } })).resolves.toBe(1);

    const page = bodyOf<PublicOfferPagePayload>(await request(server).get(publicPath(ownerA.organizationId, siteA)).expect(200));
    expect(page.items).toHaveLength(1);
    const item = page.items.at(0);
    if (!item) throw new Error('Expected one published offer in the first page');
    expect(Object.keys(item).sort()).toEqual(['displayName', 'offerId', 'prices', 'publicationId', 'publishedAt', 'sellUnitCode', 'updatedAt'].sort());
    expect(item).toMatchObject({ offerId: offerA.id, displayName: 'Public offer A', sellUnitCode: 'KG' });
    expect(item.prices).toEqual([{ amount: '20.00000000', currencyCode: 'USD', priceUnitCode: 'KG', version: 1 }]);
    for (const forbidden of ['organizationId', 'description', 'variant', 'stock', 'quantity', 'party', 'customer', 'invoice', 'payment', 'cash', 'taxCategoryCode']) expect(item).not.toHaveProperty(forbidden);

    const detail = bodyOf<PublicOfferPayload>(await request(server).get(`${publicPath(ownerA.organizationId, siteA)}/${offerA.id}`).expect(200));
    expect(detail).toEqual(item);
    await expect(prisma.publicCatalogPublication.create({ data: {
      id: randomUUID(), organizationId: ownerA.organizationId, productCode: 'MONARQUE_CONNECT', offerId: offerB.id,
      establishmentId: siteA, publishedByUserId: ownerA.ownerId,
    } })).rejects.toThrow();
    await request(server).get(publicPath(ownerA.organizationId, secondSiteA)).expect(200).expect({ items: [], nextCursor: null });
    await request(server).get(`${publicPath(ownerB.organizationId, siteB)}/${offerA.id}`).expect(404);
    await request(server).get(`${publicPath(ownerA.organizationId, siteB)}/${offerA.id}`).expect(404);
    await request(server).get(`${ROOT}/public/v1/products/ZAMUREK/organizations/${ownerA.organizationId}/establishments/${siteA}/catalog/offers/${offerA.id}`).expect(404);

    const outsiderOffer = await createPricedOffer(server, ownerB, 'Private offer B');
    await request(server).put(`${ROOT}/organizations/${ownerA.organizationId}/catalog/offers/${outsiderOffer.id}/publications/${siteA}`)
      .set('Authorization', `Bearer ${ownerA.token}`).set('Idempotency-Key', `c7-cross-offer-${randomUUID()}`)
      .send({ expectedOfferVersion: outsiderOffer.version }).expect(404);
    await expect(prisma.publicCatalogPublication.count({ where: { offerId: offerB.id } })).resolves.toBe(0);
    await expect(prisma.publicCatalogPublication.count({ where: { organizationId: ownerA.organizationId, offerId: outsiderOffer.id } })).resolves.toBe(0);

    await request(server).put(`${ROOT}/organizations/${ownerB.organizationId}/catalog/offers/${offerB.id}/publications/${siteB}`)
      .set('Authorization', `Bearer ${ownerB.token}`).set('Idempotency-Key', `c7-public-publish-b-${randomUUID()}`)
      .send({ expectedOfferVersion: offerB.version }).expect(200);
    const ownerBListing = bodyOf<PublicOfferPagePayload>(await request(server).get(publicPath(ownerB.organizationId, siteB)).expect(200));
    expect(ownerBListing.items.map(({ offerId }) => offerId)).toEqual([offerB.id]);
    await request(server).get(`${publicPath(ownerB.organizationId, siteB)}/${offerA.id}`).expect(404);
    const ownerAListing = bodyOf<PublicOfferPagePayload>(await request(server).get(publicPath(ownerA.organizationId, siteA)).expect(200));
    expect(ownerAListing.items.map(({ offerId }) => offerId)).toEqual([offerA.id]);
  });

  it('requires an explicit public name, honors staff permissions, and applies unpublish immediately', async () => {
    const server = serverOf(app);
    const tenant = await createTenant(server, prisma, 'c7-public-permissions');
    const siteId = await primaryEstablishment(prisma, tenant.organizationId);
    const unnamed = await createPricedOffer(server, tenant, undefined);
    await request(server).put(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${unnamed.id}/publications/${siteId}`)
      .set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `c7-unnamed-public-${randomUUID()}`)
      .send({ expectedOfferVersion: unnamed.version }).expect(409);

    const offer = await createPricedOffer(server, tenant, 'Public permission offer');
    const sales = await registerAndLogin(server, `c7-public-sales-${randomUUID()}@example.test`);
    const salesUser = await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: sales.email }, select: { id: true } });
    await prisma.membership.create({ data: { id: randomUUID(), organizationId: tenant.organizationId, userId: salesUser.id, role: 'SALES', scopeMode: 'ALL_ESTABLISHMENTS', status: 'ACTIVE' } });
    const route = `${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${offer.id}/publications/${siteId}`;
    await request(server).put(route).set('Authorization', `Bearer ${sales.token}`).set('Idempotency-Key', `c7-sales-denied-${randomUUID()}`).send({ expectedOfferVersion: offer.version }).expect(403);
    await request(server).put(route).set('Idempotency-Key', `c7-anon-denied-${randomUUID()}`).send({ expectedOfferVersion: offer.version }).expect(401);
    await request(server).put(route).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', 'short')
      .send({ expectedOfferVersion: offer.version }).expect(400);

    await request(server).put(route).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `c7-publish-for-unpublish-${randomUUID()}`)
      .send({ expectedOfferVersion: offer.version }).expect(200);
    await request(server).delete(route).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `c7-unpublish-${randomUUID()}`).expect(204);
    await request(server).get(`${ROOT}/public/v1/products/MONARQUE_CONNECT/organizations/${tenant.organizationId}/establishments/${siteId}/catalog/offers/${offer.id}`).expect(404);
    const unpublished = await prisma.publicCatalogPublication.findFirstOrThrow({ where: { organizationId: tenant.organizationId, offerId: offer.id } });
    expect(unpublished).toMatchObject({ status: 'UNPUBLISHED', version: 2 });
    expect(unpublished.unpublishedAt).toBeInstanceOf(Date);
  });

  it('replays exact publication commands, rejects divergent reuse and enforces scoped keyset cursors', async () => {
    const server = serverOf(app);
    const tenant = await createTenant(server, prisma, 'c7-public-cursor');
    const siteId = await primaryEstablishment(prisma, tenant.organizationId);
    const otherTenant = await createTenant(server, prisma, 'c7-public-cursor-other');
    const otherSiteId = await primaryEstablishment(prisma, otherTenant.organizationId);
    const offers = await Promise.all([createPricedOffer(server, tenant, 'Cursor offer 1'), createPricedOffer(server, tenant, 'Cursor offer 2')]);
    const base = `${ROOT}/organizations/${tenant.organizationId}/catalog/offers`;
    const key = `c7-public-same-command-${randomUUID()}`;
    const firstOffer = offers[0];
    const secondOffer = offers[1];
    const route = `${base}/${firstOffer.id}/publications/${siteId}`;
    const submit = () => request(server).put(route).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', key).send({ expectedOfferVersion: firstOffer.version });
    const [left, right] = await Promise.all([submit(), submit()]);
    expect([left.status, right.status].sort()).toEqual([200, 200]);
    const leftBody = bodyOf<{ publicationId: string }>(left);
    const rightBody = bodyOf<{ publicationId: string }>(right);
    expect(leftBody.publicationId).toBe(rightBody.publicationId);
    const otherOfferRoute = `${base}/${secondOffer.id}/publications/${siteId}`;
    await request(server).put(otherOfferRoute).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', key)
      .send({ expectedOfferVersion: secondOffer.version }).expect(409);
    await request(server).put(route).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', key).send({ expectedOfferVersion: firstOffer.version + 1 }).expect(409);
    await request(server).put(otherOfferRoute).set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `c7-publish-cursor-${randomUUID()}`).send({ expectedOfferVersion: secondOffer.version }).expect(200);

    const path = `${ROOT}/public/v1/products/MONARQUE_CONNECT/organizations/${tenant.organizationId}/establishments/${siteId}/catalog/offers`;
    const firstPage = bodyOf<PublicOfferPagePayload>(await request(server).get(path).query({ limit: 1 }).expect(200));
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.nextCursor).toEqual(expect.any(String));
    if (typeof firstPage.nextCursor !== 'string') throw new Error('Expected the first page to have a next cursor');
    const next = bodyOf<PublicOfferPagePayload>(await request(server).get(path).query({ limit: 1, cursor: firstPage.nextCursor }).expect(200));
    expect(next.items).toHaveLength(1);
    const nextItem = next.items.at(0);
    const firstItem = firstPage.items.at(0);
    if (!nextItem || !firstItem) throw new Error('Expected one item on each cursor page');
    expect(nextItem.offerId).not.toBe(firstItem.offerId);
    const [cursorPayload, cursorSignature] = firstPage.nextCursor.split('.');
    if (!cursorPayload || !cursorSignature) throw new Error('Expected a signed public cursor');
    const decodedCursor = JSON.parse(Buffer.from(cursorPayload, 'base64url').toString('utf8')) as { publishedAt: string };
    decodedCursor.publishedAt = new Date(Date.parse(decodedCursor.publishedAt) + 60_000).toISOString();
    const forgedCursor = `${Buffer.from(JSON.stringify(decodedCursor), 'utf8').toString('base64url')}.${cursorSignature}`;
    await request(server).get(path).query({ limit: 1, cursor: forgedCursor }).expect(400);
    const config = app.get(ConfigService);
    const signingSecret = config.get<string>('PUBLIC_CATALOG_CURSOR_SECRET');
    config.set('PUBLIC_CATALOG_CURSOR_SECRET', '');
    try {
      await request(server).get(path).query({ limit: 1 }).expect(503);
    } finally {
      config.set('PUBLIC_CATALOG_CURSOR_SECRET', signingSecret);
    }
    await request(server).get(path).query({ limit: 51 }).expect(400);
    await request(server).get(`${ROOT}/public/v1/products/MONARQUE_CONNECT/organizations/${otherTenant.organizationId}/establishments/${otherSiteId}/catalog/offers`)
      .query({ cursor: firstPage.nextCursor }).expect(400);
  });

  it('serves two anonymous clients the current projection, consumes no quotas, and hides inactive or suspended scopes immediately', async () => {
    const server = serverOf(app);
    const tenant = await createTenant(server, prisma, 'c7-public-invalidation');
    const siteId = await primaryEstablishment(prisma, tenant.organizationId);
    const offer = await createPricedOffer(server, tenant, 'Public invalidation offer');
    const publicationPath = `${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${offer.id}/publications/${siteId}`;
    const publicPath = `${ROOT}/public/v1/products/MONARQUE_CONNECT/organizations/${tenant.organizationId}/establishments/${siteId}/catalog/offers`;
    await request(server).put(publicationPath).set('Authorization', `Bearer ${tenant.token}`)
      .set('Idempotency-Key', `c7-public-invalidation-${randomUUID()}`).send({ expectedOfferVersion: offer.version }).expect(200);

    const anonymousClientA = request.agent(server);
    const anonymousClientB = request.agent(server);
    const quotaLedgerBeforeReads = await prisma.quotaLedger.count({ where: { organizationId: tenant.organizationId } });
    const [readA, readB] = await Promise.all([
      anonymousClientA.get(publicPath).expect(200),
      anonymousClientB.get(publicPath).set('X-Zamurek-Channel', 'forged-channel').expect(200),
    ]);
    const pageA = bodyOf<PublicOfferPagePayload>(readA);
    const pageB = bodyOf<PublicOfferPagePayload>(readB);
    expect(pageA).toEqual(pageB);
    expect(pageA.items).toHaveLength(1);
    const publicItem = pageA.items[0];
    if (!publicItem) throw new Error('Expected the published offer in the anonymous projection');
    expect(publicItem).toMatchObject({ offerId: offer.id, displayName: 'Public invalidation offer' });
    expect(Object.keys(publicItem).sort()).toEqual(['displayName', 'offerId', 'prices', 'publicationId', 'publishedAt', 'sellUnitCode', 'updatedAt'].sort());
    expect(await prisma.quotaLedger.count({ where: { organizationId: tenant.organizationId } })).toBe(quotaLedgerBeforeReads);

    await request(server).post(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${offer.id}/price-versions`)
      .set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `c7-public-price-refresh-${randomUUID()}`)
      .send({ amount: '25', currencyCode: 'USD', priceUnitCode: 'KG' }).expect(201);
    const repriced = await anonymousClientB.get(publicPath).expect(200);
    const repricedPage = bodyOf<PublicOfferPagePayload>(repriced);
    expect(repricedPage.items[0]?.prices).toEqual([{ amount: '25.00000000', currencyCode: 'USD', priceUnitCode: 'KG', version: 2 }]);

    try {
      await prisma.commercialOffer.update({ where: { id: offer.id }, data: { status: 'INACTIVE' } });
      await anonymousClientA.get(`${publicPath}/${offer.id}`).expect(404);
    } finally {
      await prisma.commercialOffer.update({ where: { id: offer.id }, data: { status: 'ACTIVE' } });
    }
    await anonymousClientA.get(`${publicPath}/${offer.id}`).expect(200);

    const subscription = await prisma.subscription.findFirstOrThrow({ where: { organizationId: tenant.organizationId, productCode: 'MONARQUE_CONNECT', status: 'ACTIVE' }, select: { id: true, status: true } });
    try {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'SUSPENDED' } });
      await anonymousClientA.get(publicPath).expect(404);
    } finally {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { status: subscription.status } });
    }

    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: tenant.organizationId }, select: { status: true } });
    try {
      await prisma.organization.update({ where: { id: tenant.organizationId }, data: { status: 'SUSPENDED' } });
      await anonymousClientB.get(publicPath).expect(404);
    } finally {
      await prisma.organization.update({ where: { id: tenant.organizationId }, data: { status: organization.status } });
    }
  });
});

async function createPricedOffer(server: Parameters<typeof request>[0], tenant: { organizationId: string; token: string }, displayName?: string): Promise<{ id: string; version: number }> {
  const item = bodyOf<{ id: string }>(await request(server).post(`${ROOT}/organizations/${tenant.organizationId}/items`)
    .set('Authorization', `Bearer ${tenant.token}`).send({ type: 'PRODUCT', name: `Private item ${randomUUID()}`, unit: 'kg', referencePrice: '1', currency: 'USD' }).expect(201));
  const offer = bodyOf<{ id: string; version: number }>(await request(server).post(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers`)
    .set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `c7-offer-create-${randomUUID()}`)
    .send({ productCode: 'MONARQUE_CONNECT', itemId: item.id, sellUnitCode: 'KG', ...(displayName ? { displayName } : {}) }).expect(201));
  await request(server).post(`${ROOT}/organizations/${tenant.organizationId}/catalog/offers/${offer.id}/price-versions`)
    .set('Authorization', `Bearer ${tenant.token}`).set('Idempotency-Key', `c7-price-create-${randomUUID()}`)
    .send({ amount: '20', currencyCode: 'USD', priceUnitCode: 'KG' }).expect(201);
  return offer;
}

async function createTenant(server: Parameters<typeof request>[0], prisma: PrismaService, prefix: string): Promise<{ organizationId: string; token: string; ownerId: string }> {
  const owner = await registerAndLogin(server, `${prefix}-${randomUUID()}@example.test`);
  const user = await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: owner.email }, select: { id: true } });
  const organization = bodyOf<{ id: string }>(await request(server).post(`${ROOT}/organizations`).set('Authorization', `Bearer ${owner.token}`)
    .send({ businessTypeCode: 'COMMERCE_DISTRIBUTION', name: prefix, handle: `${prefix}-${randomUUID().replaceAll('-', '').slice(0, 20)}`, defaultCurrency: 'USD', establishmentName: 'Main office' }).expect(201));
  return { organizationId: organization.id, token: owner.token, ownerId: user.id };
}

async function primaryEstablishment(prisma: PrismaService, organizationId: string): Promise<string> {
  return (await prisma.establishment.findFirstOrThrow({ where: { organizationId, isPrimary: true }, select: { id: true } })).id;
}

async function createEstablishment(prisma: PrismaService, organizationId: string): Promise<string> {
  const establishment = await prisma.establishment.create({ data: { id: randomUUID(), organizationId, code: `C7-${randomUUID().slice(0, 8).toUpperCase()}`, name: 'Secondary site', type: 'OFFICE' }, select: { id: true } });
  return establishment.id;
}

async function registerAndLogin(server: Parameters<typeof request>[0], email: string): Promise<{ token: string; email: string }> {
  const password = 'correct horse battery staple';
  const registration = bodyOf<{ email: string }>(await request(server).post(`${ROOT}/auth/register`).send({ email, password, firstName: 'C7', lastName: 'Public' }).expect(201));
  const login = bodyOf<{ accessToken: string }>(await request(server).post(`${ROOT}/auth/login`).send({ identifier: registration.email, password }).expect(200));
  return { token: login.accessToken, email: registration.email };
}

function serverOf(app: INestApplication): Parameters<typeof request>[0] { return app.getHttpServer() as Parameters<typeof request>[0]; }
function bodyOf<T>(response: Response): T { return response.body as T; }
