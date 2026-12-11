import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash, generateKeyPair, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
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
import { STORAGE_ADAPTER, type StorageAdapter } from '../../src/documents/storage-adapter.js';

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
    app.get(ConfigService).set('PRICING_FX_ALLOWED_SOURCES', ['TEST_FIXTURE']);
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
    // The E2E database is isolated per workflow and discarded by the workflow cleanup.
    // C3 pricing policies are deliberately immutable, so cascading tenant deletion is invalid.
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

  it('lists active POS cash-account options for SALES without exposing balances or crossing scopes', async () => {
    const path = `/api/v1/organizations/${organizationId}/pos/cash-accounts`;
    const suffix = randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
    const secondAccount = await request(server()).post(`/api/v1/organizations/${organizationId}/cash-accounts`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `pos-picker-active-${suffix}`)
      .send({ establishmentId, code: `POS-${suffix}`, name: 'Second POS drawer', currency: 'CDF' }).expect(201);
    const inactiveAccount = await request(server()).post(`/api/v1/organizations/${organizationId}/cash-accounts`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `pos-picker-inactive-${suffix}`)
      .send({ establishmentId, code: `OLD-${suffix}`, name: 'Inactive POS drawer', currency: 'CDF' }).expect(201);
    await prisma.cashAccount.update({
      where: { id: bodyOf<{ id: string }>(inactiveAccount).id },
      data: { status: 'INACTIVE' },
    });

    const ownerMembership = await prisma.membership.findFirstOrThrow({ where: { organizationId, role: 'OWNER', status: 'ACTIVE' }, select: { id: true } });
    await prisma.membership.update({ where: { id: ownerMembership.id }, data: { role: 'SALES' } });
    try {
      await request(server()).get(path).query({ productCode: 'MONARQUE_CONNECT', establishmentId }).expect(401);
      await request(server()).get(path).query({ productCode: 'MONARQUE_CONNECT', establishmentId }).set('Authorization', `Bearer ${otherToken}`).expect(403);
      await request(server()).get(path).query({ productCode: 'ZAMUREK', establishmentId }).set('Authorization', `Bearer ${token}`).expect(403);
      await request(server()).get(path).query({ productCode: 'MONARQUE_CONNECT', establishmentId: otherEstablishmentId }).set('Authorization', `Bearer ${token}`).expect(403);

      const first = await request(server()).get(path).query({ productCode: 'MONARQUE_CONNECT', establishmentId, limit: 1 }).set('Authorization', `Bearer ${token}`).expect(200);
      const firstPage = bodyOf<{ items: Array<Record<string, unknown>>; nextCursor: string | null }>(first);
      expect(firstPage.items).toHaveLength(1);
      expect(firstPage.nextCursor).toBeTruthy();
      const second = await request(server()).get(path).query({ productCode: 'MONARQUE_CONNECT', establishmentId, limit: 1, cursor: firstPage.nextCursor! }).set('Authorization', `Bearer ${token}`).expect(200);
      const secondPage = bodyOf<{ items: Array<Record<string, unknown>>; nextCursor: string | null }>(second);
      expect(secondPage.items).toHaveLength(1);
      expect(secondPage.nextCursor).toBeNull();
      const items = [...firstPage.items, ...secondPage.items];
      expect(items.map((item) => item.id)).toEqual(expect.arrayContaining([cashAccountId, bodyOf<{ id: string }>(secondAccount).id]));
      for (const item of items) {
        expect(item).toMatchObject({ organizationId, establishmentId, status: 'ACTIVE' });
        expect(item).not.toHaveProperty('balance');
        expect(item).not.toHaveProperty('createdAt');
        expect(item).not.toHaveProperty('updatedAt');
      }
      expect(items.map((item) => item.id)).not.toContain(bodyOf<{ id: string }>(inactiveAccount).id);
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
    const openedDetail = await request(server()).get(`${sessionsPath}/${sessionId}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(bodyOf<{ status: string; openingCount: string; expectedAmount: string | null }>(openedDetail)).toMatchObject({ status: 'OPEN', openingCount: '100.0000', expectedAmount: '100.0000' });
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
    const missingVarianceReasonAndNote = await request(server()).post(varianceClosePath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-variance-close-key')
      .send({ countedAmount: '101.0000' }).expect(400);
    expect(missingVarianceReasonAndNote.body).toMatchObject({
      code: 'CASH_VARIANCE_NOTE_REQUIRED', status: 400,
      detail: 'A non-zero cash variance requires reasonCode CASH_VARIANCE and a non-empty note',
    });
    expect(await prisma.cashSessionIdempotencyKey.count({ where: { organizationId, operation: 'POS_SESSION_CLOSE', key: 'c4-pos-variance-close-key' } })).toBe(0);
    const missingVarianceNote = await request(server()).post(varianceClosePath).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', 'c4-pos-variance-note-only')
      .send({ countedAmount: '101.0000', reasonCode: 'CASH_VARIANCE' }).expect(400);
    expect(missingVarianceNote.body).toMatchObject({ code: 'CASH_VARIANCE_NOTE_REQUIRED', status: 400 });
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

  it('confirms an exact C3-priced cash sale atomically and replays it without duplicate ledgers', async () => {
    const suffix = randomUUID();
    const item = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'PRODUCT', sku: `C4-POS-${suffix.slice(0, 8)}`, name: 'C4 POS kilogram item', unit: 'KG', referencePrice: '1', currency: 'USD', trackInventory: true }).expect(201));
    const warehouse = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/establishments/${establishmentId}/warehouses`)
      .set('Authorization', `Bearer ${token}`).send({ code: `C4-${suffix.slice(0, 8)}`, name: 'C4 POS warehouse' }).expect(201));
    await request(server()).post(`/api/v1/organizations/${organizationId}/inventory/movements`).set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `c4-pos-stock-${suffix}`).send({ establishmentId, warehouseId: warehouse.id, itemId: item.id,
        movementType: 'ADJUSTMENT_IN', quantityDelta: '1.000000', occurredAt: new Date().toISOString(), reason: 'Synthetic POS E2E opening balance' }).expect(201);

    const offer = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/catalog/offers`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-offer-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', itemId: item.id, sellUnitCode: 'KG' }).expect(201));
    await request(server()).post(`/api/v1/organizations/${organizationId}/catalog/offers/${offer.id}/price-versions`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-price-${suffix}`)
      .send({ amount: '20', currencyCode: 'USD', priceUnitCode: 'KG' }).expect(201);
    await request(server()).post(`/api/v1/organizations/${organizationId}/pricing/policy-versions`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-policy-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', code: `POS_${suffix.replaceAll('-', '').slice(0, 12).toUpperCase()}`,
        roundingMode: 'HALF_UP', maxFxAgeSeconds: 86400, allowedCurrencies: ['CDF', 'USD'], allowedFxSources: ['TEST_FIXTURE'],
        discountRuleCodes: [], taxPolicyCodes: [] }).expect(201);

    const observedAt = new Date();
    await prisma.fxRate.create({ data: { id: randomUUID(), baseCurrencyCode: 'USD', quoteCurrencyCode: 'CDF', rate: '2360',
      sourceCode: 'TEST_FIXTURE', sourceReference: `c4-pos-${suffix}`, observedAt,
      validFrom: new Date(observedAt.getTime() - 1000), validUntil: new Date(observedAt.getTime() + 86_400_000),
      commandPayloadHash: 'b'.repeat(64), ingestedByUserId: (await prisma.membership.findFirstOrThrow({
        where: { organizationId, role: 'OWNER', status: 'ACTIVE' }, select: { userId: true },
      })).userId } });
    const quote = bodyOf<{ id: string; targetTotal: string; targetCurrency: string }>(await request(server())
      .post(`/api/v1/organizations/${organizationId}/pricing/quotes`).set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `c4-pos-quote-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', offerId: offer.id, quantity: '125', unitCode: 'G', targetCurrency: 'CDF', establishmentId }).expect(201));
    expect(quote).toMatchObject({ targetTotal: '5900.00', targetCurrency: 'CDF' });

    const session = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/pos/sessions`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-sale-session-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', establishmentId, terminalId, cashAccountId, openingCount: '0' }).expect(201));
    const route = `/api/v1/organizations/${organizationId}/pos/sales/confirm`;
    const command = { productCode: 'MONARQUE_CONNECT', establishmentId, terminalId, cashSessionId: session.id,
      lines: [{ pricingQuoteId: quote.id, warehouseId: warehouse.id }], tender: { cashAccountId, amountTendered: '10000' } };
    const key = `c4-pos-sale-${suffix}`;

    const writeCounts = async () => ({
      salesOrders: await prisma.salesOrder.count({ where: { organizationId } }),
      salesOrderLines: await prisma.salesOrderLine.count({ where: { organizationId } }),
      invoices: await prisma.invoice.count({ where: { organizationId } }),
      invoiceLines: await prisma.invoiceLine.count({ where: { organizationId } }),
      payments: await prisma.paymentRecord.count({ where: { organizationId } }),
      posSales: await prisma.posSale.count({ where: { organizationId } }),
      posSaleLines: await prisma.posSaleLine.count({ where: { organizationId } }),
      posTenders: await prisma.posSaleTender.count({ where: { organizationId } }),
      cashMovements: await prisma.cashMovement.count({ where: { organizationId } }),
      inventoryMovements: await prisma.inventoryMovement.count({ where: { organizationId } }),
      auditEvents: await prisma.auditEvent.count({ where: { organizationId } }),
      outboxEvents: await prisma.outboxEvent.count({ where: { organizationId } }),
    });
    const failureStages: Array<{ table: string; filter?: { column: string; value: string } }> = [
      { table: 'invoices' },
      { table: 'payment_records' },
      { table: 'pos_sales' },
      { table: 'cash_movements' },
      { table: 'inventory_movements' },
      { table: 'audit_events', filter: { column: 'action', value: 'POS_SALE_CONFIRMED' } },
      { table: 'outbox_events', filter: { column: 'event_type', value: 'pos.sale.confirmed.v1' } },
    ];
    for (const [index, stage] of failureStages.entries()) {
      const beforeFailure = await writeCounts();
      const triggerSuffix = randomUUID().replaceAll('-', '');
      const functionName = `test_pos_fail_${triggerSuffix}`;
      const triggerName = `${functionName}_trigger`;
      const filter = stage.filter ? ` WHEN (NEW."${stage.filter.column}" = '${stage.filter.value}')` : '';
      await prisma.$executeRawUnsafe(`CREATE FUNCTION "${functionName}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test-only POS transaction failpoint' USING ERRCODE = 'P0001'; END; $$`);
      await prisma.$executeRawUnsafe(`CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "${stage.table}" FOR EACH ROW${filter} EXECUTE FUNCTION "${functionName}"()`);
      try {
        await request(server()).post(route).set('Authorization', `Bearer ${token}`)
          .set('Idempotency-Key', `c4-pos-failpoint-${index}-${suffix}`).send(command).expect(500);
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${triggerName}" ON "${stage.table}"`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${functionName}"()`);
      }
      expect(await writeCounts(), `PostgreSQL failure at ${stage.table} must roll back the entire POS sale`).toEqual(beforeFailure);
    }
    expect((await prisma.cashSession.findUniqueOrThrow({ where: { id: session.id }, select: { status: true } })).status).toBe('OPEN');

    const before = {
      salesOrders: await prisma.salesOrder.count({ where: { organizationId } }), invoices: await prisma.invoice.count({ where: { organizationId } }),
      payments: await prisma.paymentRecord.count({ where: { organizationId } }), cash: await prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } }),
      posSales: await prisma.posSale.count({ where: { organizationId } }), inventory: await prisma.inventoryMovement.count({ where: { organizationId } }),
    };
    await request(server()).post(route).set('Idempotency-Key', `c4-pos-sale-unauth-${suffix}`).send(command).expect(401);
    await request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-sale-forged-${suffix}`)
      .send({ ...command, amountDue: '1', currency: 'USD' }).expect(400);
    await request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `${key}-under`).send({ ...command, tender: { cashAccountId, amountTendered: '5899' } }).expect(400);
    await expect(prisma.salesOrder.count({ where: { organizationId } })).resolves.toBe(before.salesOrders);
    await expect(prisma.invoice.count({ where: { organizationId } })).resolves.toBe(before.invoices);
    await expect(prisma.paymentRecord.count({ where: { organizationId } })).resolves.toBe(before.payments);
    await expect(prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } })).resolves.toBe(before.cash);
    await expect(prisma.posSale.count({ where: { organizationId } })).resolves.toBe(before.posSales);
    await expect(prisma.inventoryMovement.count({ where: { organizationId } })).resolves.toBe(before.inventory);

    const sale = bodyOf<{ id: string; salesOrderId: string; invoiceId: string; paymentRecordId: string; cashMovementId: string; amountDue: string; amountTendered: string; amountApplied: string; changeDue: string; posSaleLineIds: string[] }>(
      await request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(command).expect(201));
    expect(sale).toMatchObject({ amountDue: '5900.0000', amountTendered: '10000.0000', amountApplied: '5900.0000', changeDue: '4100.0000' });
    expect(sale.posSaleLineIds).toHaveLength(1);
    const posSaleLineId = sale.posSaleLineIds[0];
    if (!posSaleLineId) throw new Error('Confirmed POS sale must contain its persisted line identifier');
    const cashMovement = await prisma.cashMovement.findUniqueOrThrow({ where: { id: sale.cashMovementId } });
    expect(cashMovement).toMatchObject({ direction: 'IN', cashAccountId, cashSessionId: session.id, posSaleId: sale.id, sourceType: 'PAYMENT_RECORD' });
    expect(cashMovement.amount.toFixed(4)).toBe('5900.0000');
    const openSessionDetail = await request(server()).get(`/api/v1/organizations/${organizationId}/pos/sessions/${session.id}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(bodyOf<{ status: string; expectedAmount: string | null }>(openSessionDetail)).toMatchObject({ status: 'OPEN', expectedAmount: '5900.0000' });
    const payment = await prisma.paymentRecord.findUniqueOrThrow({ where: { id: sale.paymentRecordId } });
    expect(payment).toMatchObject({ invoiceId: sale.invoiceId, methodCode: 'CASH', status: 'RECORDED' });
    expect(payment.amount.toFixed(4)).toBe('5900.0000');
    const stock = await prisma.inventoryBalance.findUniqueOrThrow({ where: { organizationId_warehouseId_itemId: { organizationId, warehouseId: warehouse.id, itemId: item.id } } });
    expect(stock.quantity.toFixed(6)).toBe('0.875000');
    expect(await prisma.inventoryMovement.count({ where: { organizationId, posSaleLineId } })).toBe(1);

    const countsAfterSale = {
      salesOrders: await prisma.salesOrder.count({ where: { organizationId } }), invoices: await prisma.invoice.count({ where: { organizationId } }),
      payments: await prisma.paymentRecord.count({ where: { organizationId } }), cash: await prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } }),
      posSales: await prisma.posSale.count({ where: { organizationId } }), inventory: await prisma.inventoryMovement.count({ where: { organizationId } }),
    };
    const ownerMembership = await prisma.membership.findFirstOrThrow({ where: { organizationId, role: 'OWNER', status: 'ACTIVE' }, select: { id: true } });
    await prisma.membership.update({ where: { id: ownerMembership.id }, data: { role: 'VIEWER' } });
    try {
      // Idempotency replay must not reveal the prior sale after authorization is revoked.
      await request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(command).expect(403);
      await expect(prisma.salesOrder.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.salesOrders);
      await expect(prisma.invoice.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.invoices);
      await expect(prisma.paymentRecord.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.payments);
      await expect(prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } })).resolves.toBe(countsAfterSale.cash);
      await expect(prisma.posSale.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.posSales);
      await expect(prisma.inventoryMovement.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.inventory);
    } finally {
      await prisma.membership.update({ where: { id: ownerMembership.id }, data: { role: 'OWNER' } });
    }
    const replay = await request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(command).expect(200);
    expect(bodyOf<{ id: string }>(replay).id).toBe(sale.id);
    await request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send({ ...command, tender: { cashAccountId, amountTendered: '10001' } }).expect(409);
    await expect(prisma.salesOrder.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.salesOrders);
    await expect(prisma.invoice.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.invoices);
    await expect(prisma.paymentRecord.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.payments);
    await expect(prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } })).resolves.toBe(countsAfterSale.cash);
    await expect(prisma.posSale.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.posSales);
    await expect(prisma.auditEvent.count({ where: { organizationId, targetType: 'PosSale', targetId: sale.id, action: 'POS_SALE_CONFIRMED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'PosSale', aggregateId: sale.id, eventType: 'pos.sale.confirmed.v1' } })).resolves.toBe(1);
    await request(server()).post(route).set('Authorization', `Bearer ${otherToken}`).set('Idempotency-Key', `c4-pos-cross-tenant-${suffix}`).send({ ...command, cashSessionId: session.id }).expect(403);

    const concurrentQuote = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/pricing/quotes`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-concurrent-quote-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', offerId: offer.id, quantity: '125', unitCode: 'G', targetCurrency: 'CDF', establishmentId }).expect(201));
    const concurrentCommand = { ...command, lines: [{ pricingQuoteId: concurrentQuote.id, warehouseId: warehouse.id }] };
    const concurrentKey = `c4-pos-sale-race-${suffix}`;
    const concurrentResponses = await Promise.all([
      request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', concurrentKey).send(concurrentCommand),
      request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', concurrentKey).send(concurrentCommand),
    ]);
    expect(concurrentResponses.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(bodyOf<{ id: string }>(concurrentResponses[0]).id).toBe(bodyOf<{ id: string }>(concurrentResponses[1]).id);
    await expect(prisma.posSale.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.posSales + 1);
    await expect(prisma.paymentRecord.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.payments + 1);
    await expect(prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } })).resolves.toBe(countsAfterSale.cash + 1);
    const stockAfterConcurrentSale = await prisma.inventoryBalance.findUniqueOrThrow({ where: {
      organizationId_warehouseId_itemId: { organizationId, warehouseId: warehouse.id, itemId: item.id },
    } });
    expect(stockAfterConcurrentSale.quantity.toFixed(6)).toBe('0.750000');

    // Distinct idempotency keys must still serialize against the same final stock.
    const lastStockQuotes: Array<{ id: string }> = [];
    for (const suffixPart of ['A', 'B']) {
      lastStockQuotes.push(bodyOf<{ id: string }>(await request(server())
        .post(`/api/v1/organizations/${organizationId}/pricing/quotes`).set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', `c4-pos-last-stock-quote-${suffixPart}-${suffix}`)
        .send({ productCode: 'MONARQUE_CONNECT', offerId: offer.id, quantity: '500', unitCode: 'G', targetCurrency: 'CDF', establishmentId }).expect(201)));
    }
    const lastStockResponses = await Promise.all(lastStockQuotes.map((quote, index) => request(server()).post(route)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-last-stock-sale-${index}-${suffix}`)
      .send({ ...command, lines: [{ pricingQuoteId: quote.id, warehouseId: warehouse.id }], tender: { cashAccountId, amountTendered: '30000' } })));
    expect(lastStockResponses.map((response) => response.status).sort()).toEqual([201, 409]);
    await expect(prisma.posSale.count({ where: { organizationId } })).resolves.toBe(countsAfterSale.posSales + 2);
    const stockAfterDistinctKeyRace = await prisma.inventoryBalance.findUniqueOrThrow({ where: {
      organizationId_warehouseId_itemId: { organizationId, warehouseId: warehouse.id, itemId: item.id },
    } });
    expect(stockAfterDistinctKeyRace.quantity.toFixed(6)).toBe('0.250000');

    const oversizedQuote = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/pricing/quotes`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-stock-shortage-quote-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', offerId: offer.id, quantity: '1', unitCode: 'KG', targetCurrency: 'CDF', establishmentId }).expect(201));
    const beforeShortage = {
      salesOrders: await prisma.salesOrder.count({ where: { organizationId } }), invoices: await prisma.invoice.count({ where: { organizationId } }),
      payments: await prisma.paymentRecord.count({ where: { organizationId } }), cash: await prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } }),
      posSales: await prisma.posSale.count({ where: { organizationId } }), inventory: await prisma.inventoryMovement.count({ where: { organizationId } }),
    };
    await request(server()).post(route).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-stock-shortage-sale-${suffix}`)
      .send({ ...command, lines: [{ pricingQuoteId: oversizedQuote.id, warehouseId: warehouse.id }], tender: { cashAccountId, amountTendered: '50000' } }).expect(409);
    await expect(prisma.salesOrder.count({ where: { organizationId } })).resolves.toBe(beforeShortage.salesOrders);
    await expect(prisma.invoice.count({ where: { organizationId } })).resolves.toBe(beforeShortage.invoices);
    await expect(prisma.paymentRecord.count({ where: { organizationId } })).resolves.toBe(beforeShortage.payments);
    await expect(prisma.cashMovement.count({ where: { organizationId, cashSessionId: session.id } })).resolves.toBe(beforeShortage.cash);
    await expect(prisma.posSale.count({ where: { organizationId } })).resolves.toBe(beforeShortage.posSales);
    await expect(prisma.inventoryMovement.count({ where: { organizationId } })).resolves.toBe(beforeShortage.inventory);

    // A return after the original register closes must use a new authorized session.
    await request(server()).post(`/api/v1/organizations/${organizationId}/pos/sessions/${session.id}/close`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-close-before-refund-${suffix}`)
      .send({ countedAmount: '35400', reasonCode: 'BALANCED' }).expect(200);
    const emptyRefundSession = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/pos/sessions`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-empty-refund-session-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', establishmentId, terminalId, cashAccountId, openingCount: '0' }).expect(201));
    const refundRoute = `/api/v1/organizations/${organizationId}/pos/sales/${sale.id}/refund`;
    const refundCommand = { cashSessionId: emptyRefundSession.id, reason: 'Customer returned the sealed item', restockSaleLineIds: [posSaleLineId] };
    await request(server()).post(refundRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-refund-insufficient-${suffix}`).send(refundCommand).expect(409);
    expect((await prisma.paymentRecord.findUniqueOrThrow({ where: { id: sale.paymentRecordId } })).status).toBe('RECORDED');
    expect(await prisma.posRefund.count({ where: { organizationId, posSaleId: sale.id } })).toBe(0);
    expect(await prisma.cashMovement.count({ where: { organizationId, cashSessionId: emptyRefundSession.id } })).toBe(0);
    expect(await prisma.inventoryMovement.count({ where: { organizationId, posSaleLineId, movementType: 'RECEIPT_IN' } })).toBe(0);
    await request(server()).post(`/api/v1/organizations/${organizationId}/pos/sessions/${emptyRefundSession.id}/close`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-close-empty-refund-${suffix}`)
      .send({ countedAmount: '0', reasonCode: 'BALANCED' }).expect(200);
    const refundSession = bodyOf<{ id: string }>(await request(server()).post(`/api/v1/organizations/${organizationId}/pos/sessions`)
      .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-refund-session-${suffix}`)
      .send({ productCode: 'MONARQUE_CONNECT', establishmentId, terminalId, cashAccountId, openingCount: '11800' }).expect(201));
    const successfulRefundCommand = { ...refundCommand, cashSessionId: refundSession.id };
    const refundKey = `c4-pos-refund-${suffix}`;
    await request(server()).post(refundRoute).set('Authorization', `Bearer ${otherToken}`)
      .set('Idempotency-Key', `${refundKey}-foreign`).send(refundCommand).expect(403);
    const refund = bodyOf<{ id: string; amount: string; currency: string; reversalPaymentRecordId: string; cashMovementId: string;
      lines: Array<{ posSaleLineId: string; disposition: string; inventoryMovementId: string | null }> }>(
      await request(server()).post(refundRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', refundKey).send(successfulRefundCommand).expect(201));
    expect(refund).toMatchObject({ amount: '5900.0000', currency: 'CDF', lines: [{ posSaleLineId, disposition: 'RESTOCKED' }] });
    expect(refund.lines[0]?.inventoryMovementId).toBeTruthy();
    const originalPaymentAfterRefund = await prisma.paymentRecord.findUniqueOrThrow({ where: { id: sale.paymentRecordId } });
    expect(originalPaymentAfterRefund.status).toBe('REVERSED');
    const reversal = await prisma.paymentRecord.findUniqueOrThrow({ where: { id: refund.reversalPaymentRecordId } });
    expect(reversal).toMatchObject({ methodCode: 'REVERSAL', status: 'REVERSED', reversalOfId: sale.paymentRecordId, invoiceId: sale.invoiceId });
    expect(reversal.amount.toFixed(4)).toBe('5900.0000');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: sale.invoiceId } })).status).toBe('ISSUED');
    const refundCash = await prisma.cashMovement.findUniqueOrThrow({ where: { id: refund.cashMovementId } });
    expect(refundCash).toMatchObject({ direction: 'OUT', cashSessionId: refundSession.id, sourceType: 'PAYMENT_RECORD', sourceId: refund.reversalPaymentRecordId });
    expect(refundCash.amount.toFixed(4)).toBe('5900.0000');
    // Only the original sale is refunded; the surviving distinct-key race consumes 0.5 kg.
    expect((await prisma.inventoryBalance.findUniqueOrThrow({ where: { organizationId_warehouseId_itemId: { organizationId, warehouseId: warehouse.id, itemId: item.id } } })).quantity.toFixed(6)).toBe('0.375000');
    expect(await prisma.posRefund.count({ where: { organizationId, posSaleId: sale.id } })).toBe(1);
    expect(await prisma.posRefundLine.count({ where: { organizationId, posRefundId: refund.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { organizationId, targetType: 'PosSale', targetId: sale.id, action: 'POS_SALE_REFUNDED' } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'PosSale', aggregateId: sale.id, eventType: 'pos.sale.refunded.v1' } })).toBe(1);
    const refundReplay = await request(server()).post(refundRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', refundKey).send(successfulRefundCommand).expect(200);
    expect(bodyOf<{ id: string }>(refundReplay).id).toBe(refund.id);
    await request(server()).post(refundRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', refundKey)
      .send({ ...refundCommand, reason: 'A materially different refund reason' }).expect(409);
    await request(server()).post(refundRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c4-pos-refund-second-${suffix}`)
      .send(successfulRefundCommand).expect(409);
    expect(await prisma.posRefund.count({ where: { organizationId, posSaleId: sale.id } })).toBe(1);
    expect(await prisma.paymentRecord.count({ where: { organizationId, invoiceId: sale.invoiceId } })).toBe(2);

    // Later catalogue/organization edits must not rewrite the presentation
    // already captured by the confirmed sale and its invoice lines.
    const salePresentation = await prisma.posSale.findUniqueOrThrow({ where: { id: sale.id }, select: { sellerNameSnapshot: true } });
    await prisma.organization.update({ where: { id: organizationId }, data: { name: 'Renamed after sale' } });
    await prisma.establishment.update({ where: { id: establishmentId }, data: { name: 'Renamed site after sale' } });
    await prisma.item.update({ where: { id: item.id }, data: { name: 'Renamed item after sale' } });

    const saleReceiptRoute = `/api/v1/organizations/${organizationId}/pos/sales/${sale.id}/receipt`;
    const saleReceiptKey = `c5-sale-receipt-${suffix}`;
    await request(server()).post(saleReceiptRoute).set('Idempotency-Key', saleReceiptKey)
      .send({ format: 'A4', locale: 'fr-CD' }).expect(401);
    const saleReceiptResponse = await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', saleReceiptKey).send({ format: 'A4', locale: 'fr-CD' }).expect(201);
    const saleReceipt = bodyOf<{ document: { id: string; status: string; checksumSha256: string; byteSize: string; mediaType: string }; replayed: boolean }>(saleReceiptResponse);
    expect(saleReceipt).toMatchObject({ replayed: false, document: { status: 'AVAILABLE', mediaType: 'application/pdf' } });
    expect(BigInt(saleReceipt.document.byteSize)).toBeGreaterThan(0n);
    const saleRender = await prisma.commercialDocumentRender.findFirstOrThrow({ where: { documentId: saleReceipt.document.id, organizationId } });
    expect(saleRender.snapshotJson).toMatchObject({ sellerName: salePresentation.sellerNameSnapshot, establishmentName: 'Main site', lines: [{ description: 'C4 POS kilogram item' }] });
    const saleReceiptContent = await request(server()).get(`/api/v1/organizations/${organizationId}/documents/${saleReceipt.document.id}/content`)
      .set('Authorization', `Bearer ${token}`).buffer(true).parse(binaryParser).expect(200);
    const saleReceiptBytes = saleReceiptContent.body as Buffer;
    expect(saleReceiptBytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(createHash('sha256').update(saleReceiptBytes).digest('hex')).toBe(saleReceipt.document.checksumSha256);
    const saleReceiptReplay = await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', saleReceiptKey).send({ format: 'A4', locale: 'fr-CD' }).expect(200);
    expect(bodyOf<{ document: { id: string }; replayed: boolean }>(saleReceiptReplay)).toMatchObject({ document: { id: saleReceipt.document.id }, replayed: true });
    await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', saleReceiptKey)
      .send({ format: 'THERMAL_80', locale: 'fr-CD' }).expect(409);
    await request(server()).post(`/api/v1/organizations/${otherOrganizationId}/pos/sales/${sale.id}/receipt`)
      .set('Authorization', `Bearer ${otherToken}`).set('Idempotency-Key', `c5-cross-tenant-receipt-${suffix}`)
      .send({ format: 'A4', locale: 'fr-CD' }).expect(404);
    const restrictedEstablishmentId = randomUUID();
    await prisma.establishment.create({ data: {
      id: restrictedEstablishmentId, organizationId, code: `C5-SCOPE-${suffix.slice(-8)}`, name: 'Restricted branch', type: 'OFFICE',
    } });
    const scopedAdminEmail = `c5-scoped-admin-${suffix}@example.com`;
    const scopedAdminToken = await registerAndLogin(scopedAdminEmail, 'Scoped Admin');
    const scopedAdmin = await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: scopedAdminEmail }, select: { id: true } });
    await prisma.membership.create({ data: {
      id: randomUUID(), organizationId, userId: scopedAdmin.id, role: 'ADMIN', scopeMode: 'SELECTED_ESTABLISHMENTS',
      scopeLinks: { create: [{ establishmentId: restrictedEstablishmentId }] },
    } });
    const scopedAdminKey = `c5-out-of-scope-receipt-${suffix}`;
    await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${scopedAdminToken}`)
      .set('Idempotency-Key', scopedAdminKey).send({ format: 'A4', locale: 'fr-CD' }).expect(403);
    expect(await prisma.commercialDocumentRenderJob.count({ where: { organizationId, createdByUserId: scopedAdmin.id } })).toBe(0);
    const salesEmail = `c5-sales-no-report-${suffix}@example.com`;
    const salesToken = await registerAndLogin(salesEmail, 'Sales Reviewer');
    const salesUser = await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: salesEmail }, select: { id: true } });
    await prisma.membership.create({ data: {
      id: randomUUID(), organizationId, userId: salesUser.id, role: 'SALES', scopeMode: 'ALL_ESTABLISHMENTS',
    } });
    const salesKey = `c5-sales-without-report-permission-${suffix}`;
    await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${salesToken}`)
      .set('Idempotency-Key', salesKey).send({ format: 'A4', locale: 'fr-CD' }).expect(403);
    expect(await prisma.commercialDocumentRenderJob.count({ where: { organizationId, createdByUserId: salesUser.id } })).toBe(0);
    expect(await prisma.commercialDocumentRenderJob.count({ where: { organizationId, sourceId: sale.id, status: 'AVAILABLE' } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'CommercialDocumentRenderJob', eventType: 'commercial_document.render_requested.v1' } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'Document', eventType: 'commercial_document.available.v1' } })).toBe(1);

    // A storage failure must leave the durable request retryable and must never
    // expose a document as available before the bytes have been verified.
    const storage = app.get<StorageAdapter>(STORAGE_ADAPTER, { strict: false });
    const failedReceiptKey = `c5-sale-receipt-retry-${suffix}`;
    vi.spyOn(storage, 'writeUpload').mockRejectedValueOnce(new Error('synthetic storage interruption'));
    await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', failedReceiptKey)
      .send({ format: 'THERMAL_58', locale: 'fr-CD' }).expect(503);
    const retryableJob = await prisma.commercialDocumentRenderJob.findFirstOrThrow({ where: { organizationId, sourceId: sale.id, idempotencyKeyHash: createHash('sha256').update(JSON.stringify(failedReceiptKey)).digest('hex') } });
    expect(retryableJob).toMatchObject({ status: 'RETRYABLE', attemptCount: 1 });
    expect(retryableJob.documentId).toBeTruthy();
    await expect(prisma.document.findFirstOrThrow({ where: { id: retryableJob.documentId!, organizationId }, select: { status: true } }))
      .resolves.toMatchObject({ status: 'PENDING_UPLOAD' });
    const recoveredReceipt = await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', failedReceiptKey)
      .send({ format: 'THERMAL_58', locale: 'fr-CD' }).expect(201);
    const recoveredDocumentId = bodyOf<{ document: { id: string; checksumSha256: string; status: string } }>(recoveredReceipt).document.id;
    expect(bodyOf<{ document: { status: string } }>(recoveredReceipt).document.status).toBe('AVAILABLE');
    expect(await prisma.commercialDocumentRenderJob.findUniqueOrThrow({ where: { id: retryableJob.id } })).toMatchObject({ status: 'AVAILABLE', attemptCount: 2 });
    const recoveredContent = await request(server()).get(`/api/v1/organizations/${organizationId}/documents/${recoveredDocumentId}/content`)
      .set('Authorization', `Bearer ${token}`).buffer(true).parse(binaryParser).expect(200);
    expect(createHash('sha256').update(recoveredContent.body as Buffer).digest('hex')).toBe(bodyOf<{ document: { checksumSha256: string } }>(recoveredReceipt).document.checksumSha256);

    const concurrentReceiptKey = `c5-sale-receipt-race-${suffix}`;
    const concurrentReceipts = await Promise.all([
      request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', concurrentReceiptKey).send({ format: 'THERMAL_80', locale: 'fr-CD' }),
      request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', concurrentReceiptKey).send({ format: 'THERMAL_80', locale: 'fr-CD' }),
    ]);
    expect(concurrentReceipts.filter((response) => response.status === 201)).toHaveLength(1);
    expect(concurrentReceipts.every((response) => [200, 201, 409].includes(response.status))).toBe(true);
    const concurrentResults = concurrentReceipts.filter((response) => response.status === 200 || response.status === 201)
      .map((response) => bodyOf<{ document: { id: string } }>(response).document.id);
    if (concurrentResults.length === 1) {
      const replay = await request(server()).post(saleReceiptRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', concurrentReceiptKey)
        .send({ format: 'THERMAL_80', locale: 'fr-CD' }).expect(200);
      concurrentResults.push(bodyOf<{ document: { id: string } }>(replay).document.id);
    }
    expect(concurrentResults).toHaveLength(2);
    expect(new Set(concurrentResults).size).toBe(1);
    expect(await prisma.commercialDocumentRenderJob.count({ where: { organizationId, sourceId: sale.id, format: 'THERMAL_80', status: 'AVAILABLE' } })).toBe(1);

    const refundReceiptRoute = `/api/v1/organizations/${organizationId}/pos/refunds/${refund.id}/receipt`;
    const refundReceipt = bodyOf<{ document: { id: string; status: string; checksumSha256: string }; replayed: boolean }>(
      await request(server()).post(refundReceiptRoute).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `c5-refund-receipt-${suffix}`)
        .send({ format: 'THERMAL_58', locale: 'fr-CD' }).expect(201));
    expect(refundReceipt).toMatchObject({ replayed: false, document: { status: 'AVAILABLE' } });
    const refundReceiptContent = await request(server()).get(`/api/v1/organizations/${organizationId}/documents/${refundReceipt.document.id}/content`)
      .set('Authorization', `Bearer ${token}`).buffer(true).parse(binaryParser).expect(200);
    const refundReceiptBytes = refundReceiptContent.body as Buffer;
    expect(refundReceiptBytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(createHash('sha256').update(refundReceiptBytes).digest('hex')).toBe(refundReceipt.document.checksumSha256);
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
function binaryParser(response: Response, callback: (error: Error | null, body?: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on('data', (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
  response.on('error', (error: Error) => callback(error));
}
let appRef!: INestApplication;
function server(): Parameters<typeof request>[0] { return appRef.getHttpServer() as Parameters<typeof request>[0]; }
