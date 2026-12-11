import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID, generateKeyPair } from 'node:crypto';
import { promisify } from 'node:util';
import { exportPKCS8, exportSPKI } from 'jose';
import { PrismaService } from '../../src/database/prisma.service.js';
import { EventWorker } from '../../src/events/event-worker.js';
import { GoodsReceiptInventoryService } from '../../src/inventory/goods-receipt-inventory.service.js';
import { seedReferenceData } from '../../prisma/seed.js';

describe('GoodsReceipt to Inventory integration', () => {
  let prisma: PrismaService;
  let worker: EventWorker;
  let inventory: GoodsReceiptInventoryService;
  let closeApplication: (() => Promise<void>) | undefined;
  let organizationId: string;
  let otherOrganizationId: string;
  let establishmentId: string;
  let otherEstablishmentId: string;
  let warehouseId: string;
  let importWarehouseId: string;
  let otherEstablishmentWarehouseId: string;
  let otherOrganizationWarehouseId: string;
  let itemId: string;
  let receiptId: string;
  let receiptLineId: string;
  let purchaseOrderId: string;
  const actor = { userId: randomUUID(), sessionId: randomUUID() };
  const fixtureSubscriptionStart = new Date('2020-01-01T00:00:00.000Z');

  beforeAll(async () => {
    const { privateKey, publicKey } = await promisify(generateKeyPair)('rsa', { modulusLength: 2048 });
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_phase7_task3_test';
    process.env.JWT_ISSUER = 'phase7-goods-receipt-test'; process.env.JWT_AUDIENCE = 'phase7-goods-receipt-api'; process.env.JWT_KEY_ID = 'phase7-goods-receipt';
    process.env.JWT_PRIVATE_KEY_PEM = await exportPKCS8(privateKey); process.env.JWT_PUBLIC_KEY_PEM = await exportSPKI(publicKey);
    const { createEventWorkerApplication } = await import('../../src/events/event-worker.application.js');
    const runtime = await createEventWorkerApplication();
    closeApplication = () => runtime.application.close();
    prisma = runtime.application.get(PrismaService); worker = runtime.worker; inventory = runtime.application.get(GoodsReceiptInventoryService);
    await prisma.eventConsumerReceipt.deleteMany();
    await prisma.outboxEvent.deleteMany();
    await seedReferenceData(prisma);
    const businessType = await prisma.businessType.findFirstOrThrow({ select: { code: true } });
    organizationId = randomUUID(); otherOrganizationId = randomUUID(); establishmentId = randomUUID(); otherEstablishmentId = randomUUID(); warehouseId = randomUUID(); importWarehouseId = randomUUID(); otherEstablishmentWarehouseId = randomUUID(); otherOrganizationWarehouseId = randomUUID(); itemId = randomUUID();
    await prisma.organization.create({ data: { id: organizationId, businessTypeCode: businessType.code, name: 'Goods receipt inventory test', handle: `goods-receipt-inventory-${Date.now()}`, defaultCurrency: 'EUR' } });
    await prisma.organization.create({ data: { id: otherOrganizationId, businessTypeCode: businessType.code, name: 'Other tenant inventory test', handle: `other-tenant-inventory-${Date.now()}`, defaultCurrency: 'EUR' } });
    const plan = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'BUSINESS', version: 1 } }, include: { modules: true } });
    await prisma.subscription.create({ data: { id: randomUUID(), organizationId, planVersionId: plan.id, status: 'ACTIVE', startsAt: fixtureSubscriptionStart } });
    await prisma.organizationModuleActivation.createMany({ data: plan.modules.map((module) => ({ id: randomUUID(), organizationId, moduleCode: module.moduleCode, enabled: true })) });
    await prisma.establishment.create({ data: { id: establishmentId, organizationId, code: 'MAIN', name: 'Main', type: 'HEAD_OFFICE' } });
    await prisma.establishment.create({ data: { id: otherEstablishmentId, organizationId, code: 'OTHER', name: 'Other establishment', type: 'BRANCH' } });
    const otherTenantEstablishmentId = randomUUID();
    await prisma.establishment.create({ data: { id: otherTenantEstablishmentId, organizationId: otherOrganizationId, code: 'OTHER-TENANT', name: 'Other tenant site', type: 'HEAD_OFFICE' } });
    await prisma.warehouse.createMany({ data: [
      { id: warehouseId, organizationId, establishmentId, code: 'MAIN', name: 'Main warehouse' },
      { id: importWarehouseId, organizationId, establishmentId, code: 'IMPORT', name: 'Historical import warehouse' },
      { id: otherEstablishmentWarehouseId, organizationId, establishmentId: otherEstablishmentId, code: 'OTHER', name: 'Other establishment warehouse' },
      { id: otherOrganizationWarehouseId, organizationId: otherOrganizationId, establishmentId: otherTenantEstablishmentId, code: 'OTHER-TENANT', name: 'Other tenant warehouse' },
    ] });
    await prisma.item.create({ data: { id: itemId, organizationId, type: 'PRODUCT', name: 'Tracked item', unit: 'piece', referencePrice: '1', currency: 'EUR', trackInventory: true } });
    const email = `goods-receipt-inventory-${actor.userId}@example.com`;
    await prisma.user.create({ data: { id: actor.userId, email, normalizedEmail: email, passwordHash: 'not-used', firstName: 'Inventory', lastName: 'Tester' } });
    await prisma.membership.create({ data: { id: randomUUID(), organizationId, userId: actor.userId, role: 'OWNER', scopeMode: 'ALL_ESTABLISHMENTS' } });
    const orderId = randomUUID(); purchaseOrderId = orderId;
    const orderLineId = randomUUID();
    receiptId = randomUUID(); receiptLineId = randomUUID();
    const supplierPartyId = randomUUID();
    await prisma.businessParty.create({ data: { id: supplierPartyId, organizationId, type: 'SUPPLIER', displayName: 'Supplier' } });
    await prisma.purchaseOrder.create({ data: { id: orderId, organizationId, establishmentId, number: 'PO-TEST-1', status: 'CONFIRMED', supplierPartyId, supplierKind: 'LOCAL_PARTY', supplierDisplayNameSnapshot: 'Supplier', currency: 'EUR', totalNet: '20', totalTax: '0', totalGross: '20', lines: { create: { id: orderLineId, lineIndex: 1, itemId, itemNameSnapshot: 'Tracked item', unitSnapshot: 'piece', quantityOrdered: '2', unitPrice: '10', discountAmount: '0', taxMode: 'EXCLUSIVE', taxRate: '0', netAmount: '20', taxAmount: '0', grossAmount: '20' } } } });
    await prisma.goodsReceipt.create({ data: { id: receiptId, organizationId, establishmentId, purchaseOrderId: orderId, number: 'GR-TEST-1', status: 'CONFIRMED', receivedAt: new Date('2026-10-14T08:00:00.000Z'), lines: { create: { id: receiptLineId, purchaseOrderLineId: orderLineId, lineIndex: 1, itemId, itemNameSnapshot: 'Tracked item', unitSnapshot: 'piece', quantity: '2' } } } });
  }, 60000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.goodsReceiptInventoryEntry.deleteMany({ where: { organizationId } });
    await prisma.goodsReceiptInventoryLink.deleteMany({ where: { organizationId } });
    await prisma.goodsReceiptCorrectionLine.deleteMany({ where: { organizationId } });
    await prisma.goodsReceiptCorrection.deleteMany({ where: { organizationId } });
    await prisma.goodsReceipt.deleteMany({ where: { organizationId } });
    await prisma.purchaseOrder.deleteMany({ where: { organizationId } });
    await prisma.businessParty.deleteMany({ where: { organizationId } });
    await prisma.organization.delete({ where: { id: otherOrganizationId } });
    await prisma.organization.delete({ where: { id: organizationId } });
    await prisma.user.delete({ where: { id: actor.userId } });
    await closeApplication?.();
  });

  it('keeps receipt facts pending, applies one assignment, replays idempotently, and posts corrections', async () => {
    const confirmedEventId = await insertEvent('purchases.goods_receipt.confirmed.v1', 'CONFIRMED', [{ goodsReceiptLineId: receiptLineId, itemId, deltaQuantity: '2.000000' }]);
    await worker.processBatch({ workerId: 'goods-receipt-test-1' });
    await expect(prisma.outboxEvent.findUniqueOrThrow({ where: { id: confirmedEventId } })).resolves.toMatchObject({ status: 'PROCESSED' });
    await expect(prisma.goodsReceiptInventoryLink.findUniqueOrThrow({ where: { goodsReceiptId_organizationId: { goodsReceiptId: receiptId, organizationId } } })).resolves.toMatchObject({ status: 'PENDING_ASSIGNMENT', warehouseId: null });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: receiptId } })).resolves.toBe(0);

    await prisma.outboxEvent.update({ where: { id: confirmedEventId }, data: { status: 'PENDING', processedAt: null, attempts: 0, nextAttemptAt: null } });
    await worker.processBatch({ workerId: 'goods-receipt-test-replay' });
    await expect(prisma.outboxEvent.findUniqueOrThrow({ where: { id: confirmedEventId } })).resolves.toMatchObject({ status: 'PROCESSED' });
    await expect(prisma.goodsReceiptInventoryEntry.count({ where: { organizationId, goodsReceiptId: receiptId } })).resolves.toBe(1);

    await prisma.item.update({ where: { id: itemId }, data: { active: false } });
    await expect(inventory.assign(actor, organizationId, receiptId, { establishmentId, warehouseId, reason: 'Should roll back' }, 'goods-receipt-assignment-rollback')).rejects.toThrow('Inventory warehouse or item not found');
    await expect(prisma.goodsReceiptInventoryLink.findUniqueOrThrow({ where: { goodsReceiptId_organizationId: { goodsReceiptId: receiptId, organizationId } } })).resolves.toMatchObject({ status: 'PENDING_ASSIGNMENT', warehouseId: null });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: receiptId } })).resolves.toBe(0);
    await prisma.item.update({ where: { id: itemId }, data: { active: true } });

    await expect(inventory.assign(actor, organizationId, receiptId, { establishmentId, warehouseId: otherEstablishmentWarehouseId, reason: 'Reject cross-establishment assignment' }, 'goods-receipt-cross-establishment-assignment')).rejects.toThrow('Active warehouse not found');
    await expect(prisma.goodsReceiptInventoryLink.findUniqueOrThrow({ where: { goodsReceiptId_organizationId: { goodsReceiptId: receiptId, organizationId } } })).resolves.toMatchObject({ status: 'PENDING_ASSIGNMENT', warehouseId: null });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: receiptId } })).resolves.toBe(0);

    await expect(inventory.assign(actor, organizationId, receiptId, { establishmentId, warehouseId: otherOrganizationWarehouseId, reason: 'Reject cross-tenant assignment' }, 'goods-receipt-cross-tenant-assignment')).rejects.toThrow('Active warehouse not found');
    await expect(prisma.goodsReceiptInventoryLink.findUniqueOrThrow({ where: { goodsReceiptId_organizationId: { goodsReceiptId: receiptId, organizationId } } })).resolves.toMatchObject({ status: 'PENDING_ASSIGNMENT', warehouseId: null });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: receiptId } })).resolves.toBe(0);

    const assigned = await inventory.assign(actor, organizationId, receiptId, { establishmentId, warehouseId, reason: 'Explicit receiving warehouse' }, 'goods-receipt-assignment-1');
    expect(assigned).toMatchObject({ status: 'ASSIGNED', warehouseId });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: receiptId } })).resolves.toBe(1);
    await expect(prisma.inventoryBalance.findUniqueOrThrow({ where: { organizationId_warehouseId_itemId: { organizationId, warehouseId, itemId } } }).then((balance) => balance.quantity.toFixed(6))).resolves.toBe('2.000000');
    await expect(inventory.assign(actor, organizationId, receiptId, { establishmentId, warehouseId, reason: 'Replay' }, 'goods-receipt-assignment-2')).resolves.toEqual(assigned);
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: receiptId } })).resolves.toBe(1);

    const correctionId = randomUUID();
    await prisma.goodsReceiptCorrection.create({ data: { id: correctionId, organizationId, goodsReceiptId: receiptId, reason: 'Inventory correction', createdByUserId: actor.userId } });
    await prisma.goodsReceiptCorrectionLine.create({ data: { id: randomUUID(), organizationId, correctionId, goodsReceiptId: receiptId, goodsReceiptLineId: receiptLineId, deltaQuantity: '-0.500000' } });
    const correctionEventId = await insertEvent('purchases.goods_receipt.corrected.v1', correctionId, [{ goodsReceiptLineId: receiptLineId, itemId, deltaQuantity: '-0.500000' }]);
    await worker.processBatch({ workerId: 'goods-receipt-test-correction' });
    await expect(prisma.outboxEvent.findUniqueOrThrow({ where: { id: correctionEventId } })).resolves.toMatchObject({ status: 'PROCESSED' });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: receiptId } })).resolves.toBe(2);
    await expect(prisma.inventoryBalance.findUniqueOrThrow({ where: { organizationId_warehouseId_itemId: { organizationId, warehouseId, itemId } } }).then((balance) => balance.quantity.toFixed(6))).resolves.toBe('1.500000');
    await expect(prisma.goodsReceiptInventoryEntry.count({ where: { organizationId, goodsReceiptId: receiptId, inventoryMovementId: { not: null } } })).resolves.toBe(2);
  });

  it('assigns only tracked catalog lines from a mixed catalog and free-text receipt', async () => {
    const mixedReceiptId = randomUUID(); const mixedPurchaseOrderId = randomUUID();
    const trackedLineId = randomUUID(); const freeTextLineId = randomUUID();
    const trackedOrderLineId = randomUUID(); const freeTextOrderLineId = randomUUID();
    const untrackedLineId = randomUUID(); const untrackedOrderLineId = randomUUID();
    const mixedItemId = randomUUID(); const untrackedItemId = randomUUID();
    const supplierPartyId = await prisma.businessParty.findFirstOrThrow({ where: { organizationId, type: 'SUPPLIER' }, select: { id: true } });
    await prisma.item.create({ data: { id: mixedItemId, organizationId, type: 'PRODUCT', name: 'Mixed tracked item', unit: 'piece', referencePrice: '1', currency: 'EUR', trackInventory: true } });
    await prisma.item.create({ data: { id: untrackedItemId, organizationId, type: 'PRODUCT', name: 'Mixed non-stock item', unit: 'piece', referencePrice: '1', currency: 'EUR', trackInventory: false } });
    await prisma.purchaseOrder.create({ data: {
      id: mixedPurchaseOrderId, organizationId, establishmentId, number: 'PO-TEST-MIXED', status: 'CONFIRMED', supplierPartyId: supplierPartyId.id, supplierKind: 'LOCAL_PARTY', supplierDisplayNameSnapshot: 'Supplier', currency: 'EUR', totalNet: '17', totalTax: '0', totalGross: '17',
      lines: { create: [
        { id: trackedOrderLineId, lineIndex: 1, itemId: mixedItemId, itemNameSnapshot: 'Mixed tracked item', unitSnapshot: 'piece', quantityOrdered: '1', unitPrice: '5', discountAmount: '0', taxMode: 'EXCLUSIVE', taxRate: '0', netAmount: '5', taxAmount: '0', grossAmount: '5' },
        { id: untrackedOrderLineId, lineIndex: 2, itemId: untrackedItemId, itemNameSnapshot: 'Mixed non-stock item', unitSnapshot: 'piece', quantityOrdered: '2', unitPrice: '3', discountAmount: '0', taxMode: 'EXCLUSIVE', taxRate: '0', netAmount: '6', taxAmount: '0', grossAmount: '6' },
        { id: freeTextOrderLineId, lineIndex: 3, itemNameSnapshot: 'Free-text consumable', unitSnapshot: 'piece', quantityOrdered: '3', unitPrice: '2', discountAmount: '0', taxMode: 'EXCLUSIVE', taxRate: '0', netAmount: '6', taxAmount: '0', grossAmount: '6' },
      ] },
    } });
    await prisma.goodsReceipt.create({ data: {
      id: mixedReceiptId, organizationId, establishmentId, purchaseOrderId: mixedPurchaseOrderId, number: 'GR-TEST-MIXED', status: 'CONFIRMED', receivedAt: new Date('2026-12-02T08:00:00.000Z'),
      lines: { create: [
        { id: trackedLineId, purchaseOrderLineId: trackedOrderLineId, lineIndex: 1, itemId: mixedItemId, itemNameSnapshot: 'Mixed tracked item', unitSnapshot: 'piece', quantity: '1' },
        { id: untrackedLineId, purchaseOrderLineId: untrackedOrderLineId, lineIndex: 2, itemId: untrackedItemId, itemNameSnapshot: 'Mixed non-stock item', unitSnapshot: 'piece', quantity: '2' },
        { id: freeTextLineId, purchaseOrderLineId: freeTextOrderLineId, lineIndex: 3, itemNameSnapshot: 'Free-text consumable', unitSnapshot: 'piece', quantity: '3' },
      ] },
    } });

    const eventId = await insertEvent('purchases.goods_receipt.confirmed.v1', 'CONFIRMED', [
      { goodsReceiptLineId: trackedLineId, itemId: mixedItemId, deltaQuantity: '1.000000' },
      { goodsReceiptLineId: untrackedLineId, itemId: untrackedItemId, deltaQuantity: '2.000000' },
      { goodsReceiptLineId: freeTextLineId, itemId: null, deltaQuantity: '3.000000' },
    ], { goodsReceiptId: mixedReceiptId, purchaseOrderId: mixedPurchaseOrderId });
    await worker.processBatch({ workerId: 'goods-receipt-mixed-test' });
    await expect(prisma.eventConsumerReceipt.findFirst({ where: { consumerName: 'inventory-goods-receipt', eventId } })).resolves.not.toBeNull();
    const projectedEntries = await prisma.goodsReceiptInventoryEntry.findMany({ where: { organizationId, goodsReceiptId: mixedReceiptId }, select: { goodsReceiptLineId: true, itemId: true } });
    expect(projectedEntries).toHaveLength(2);
    expect(projectedEntries).toEqual(expect.arrayContaining([{ goodsReceiptLineId: trackedLineId, itemId: mixedItemId }, { goodsReceiptLineId: freeTextLineId, itemId: null }]));
    await expect(prisma.goodsReceipt.findFirstOrThrow({ where: { id: mixedReceiptId, organizationId }, select: { lines: { orderBy: { lineIndex: 'asc' }, select: { id: true, itemId: true } } } })).resolves.toMatchObject({ lines: [{ id: trackedLineId, itemId: mixedItemId }, { id: untrackedLineId, itemId: untrackedItemId }, { id: freeTextLineId, itemId: null }] });

    await expect(inventory.assign(actor, organizationId, mixedReceiptId, { establishmentId, warehouseId, reason: 'Mixed receipt integration test' }, 'goods-receipt-mixed-assignment')).resolves.toMatchObject({ status: 'ASSIGNED', warehouseId });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: mixedReceiptId } })).resolves.toBe(1);
    const mixedMovements = await prisma.inventoryMovement.findMany({ where: { organizationId, sourceId: mixedReceiptId }, select: { itemId: true, quantityDelta: true, sourceLineId: true } });
    expect(mixedMovements.map((movement) => ({ ...movement, quantityDelta: movement.quantityDelta.toFixed(6) }))).toEqual([{ itemId: mixedItemId, quantityDelta: '1.000000', sourceLineId: trackedLineId }]);
    await expect(inventory.assign(actor, organizationId, mixedReceiptId, { establishmentId, warehouseId, reason: 'Replay' }, 'goods-receipt-mixed-assignment-replay')).resolves.toMatchObject({ status: 'ASSIGNED', warehouseId });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: mixedReceiptId } })).resolves.toBe(1);
  });

  it('imports a confirmed receipt without an event exactly once', async () => {
    const importReceiptId = randomUUID(); const importLineId = randomUUID(); const orderId = randomUUID(); const orderLineId = randomUUID();
    const supplierPartyId = await prisma.businessParty.findFirstOrThrow({ where: { organizationId, type: 'SUPPLIER' }, select: { id: true } });
    await prisma.purchaseOrder.create({ data: { id: orderId, organizationId, establishmentId, number: 'PO-TEST-2', status: 'CONFIRMED', supplierPartyId: supplierPartyId.id, supplierKind: 'LOCAL_PARTY', supplierDisplayNameSnapshot: 'Supplier', currency: 'EUR', totalNet: '10', totalTax: '0', totalGross: '10', lines: { create: { id: orderLineId, lineIndex: 1, itemId, itemNameSnapshot: 'Tracked item', unitSnapshot: 'piece', quantityOrdered: '1', unitPrice: '10', discountAmount: '0', taxMode: 'EXCLUSIVE', taxRate: '0', netAmount: '10', taxAmount: '0', grossAmount: '10' } } } });
    await prisma.goodsReceipt.create({ data: { id: importReceiptId, organizationId, establishmentId, purchaseOrderId: orderId, number: 'GR-TEST-2', status: 'CONFIRMED', receivedAt: new Date(), lines: { create: { id: importLineId, purchaseOrderLineId: orderLineId, lineIndex: 1, itemId, itemNameSnapshot: 'Tracked item', unitSnapshot: 'piece', quantity: '1' } } } });
    const imported = await inventory.importHistorical(actor, organizationId, importReceiptId, { establishmentId, warehouseId: importWarehouseId, reason: 'Audited historical import' }, 'goods-receipt-import-1');
    expect(imported).toMatchObject({ status: 'IMPORTED', warehouseId: importWarehouseId });
    await expect(inventory.importHistorical(actor, organizationId, importReceiptId, { establishmentId, warehouseId: importWarehouseId, reason: 'Replay' }, 'goods-receipt-import-2')).resolves.toEqual(imported);
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: importReceiptId } })).resolves.toBe(1);
  });

  it('disposes of a confirmed free-text-only receipt without creating stock or leaving it pending', async () => {
    const noCatalogReceiptId = randomUUID(); const noCatalogLineId = randomUUID(); const orderId = randomUUID(); const orderLineId = randomUUID();
    const supplierParty = await prisma.businessParty.findFirstOrThrow({ where: { organizationId, type: 'SUPPLIER' }, select: { id: true } });
    await prisma.purchaseOrder.create({ data: { id: orderId, organizationId, establishmentId, number: 'PO-TEST-NO-CATALOG', status: 'CONFIRMED', supplierPartyId: supplierParty.id, supplierKind: 'LOCAL_PARTY', supplierDisplayNameSnapshot: 'Supplier', currency: 'EUR', totalNet: '5', totalTax: '0', totalGross: '5', lines: { create: { id: orderLineId, lineIndex: 1, itemId: null, itemNameSnapshot: 'Free-text supply', unitSnapshot: 'piece', quantityOrdered: '1', unitPrice: '5', discountAmount: '0', taxMode: 'EXCLUSIVE', taxRate: '0', netAmount: '5', taxAmount: '0', grossAmount: '5' } } } });
    await prisma.goodsReceipt.create({ data: { id: noCatalogReceiptId, organizationId, establishmentId, purchaseOrderId: orderId, number: 'GR-TEST-NO-CATALOG', status: 'CONFIRMED', receivedAt: new Date(), lines: { create: { id: noCatalogLineId, purchaseOrderLineId: orderLineId, lineIndex: 1, itemId: null, itemNameSnapshot: 'Free-text supply', unitSnapshot: 'piece', quantity: '1' } } } });
    const confirmationEventId = randomUUID();
    await prisma.outboxEvent.create({ data: { id: confirmationEventId, eventType: 'purchases.goods_receipt.confirmed.v1', eventVersion: 1, occurredAt: new Date(), organizationId, establishmentId, actorType: 'USER', actorId: actor.userId, aggregateType: 'GoodsReceipt', aggregateId: noCatalogReceiptId, correlationId: randomUUID(), dataClassification: 'CONFIDENTIAL', purpose: 'purchases-goods-receipt', payloadJson: { goodsReceiptId: noCatalogReceiptId, purchaseOrderId: orderId, establishmentId, sourceRevision: 'CONFIRMED', lines: [{ goodsReceiptLineId: noCatalogLineId, itemId: null, deltaQuantity: '1.000000' }] } } });

    await worker.processBatch({ workerId: 'goods-receipt-no-catalog' });

    await expect(prisma.outboxEvent.findUniqueOrThrow({ where: { id: confirmationEventId } })).resolves.toMatchObject({ status: 'PROCESSED' });
    const link = await prisma.goodsReceiptInventoryLink.findUniqueOrThrow({ where: { goodsReceiptId_organizationId: { goodsReceiptId: noCatalogReceiptId, organizationId } } });
    expect(link).toMatchObject({ status: 'NOT_APPLICABLE', decisionSource: 'NO_CATALOG_ITEM', warehouseId: null });
    await expect(prisma.goodsReceiptInventoryEntry.count({ where: { organizationId, goodsReceiptId: noCatalogReceiptId, itemId: null, inventoryMovementId: null } })).resolves.toBe(1);
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: noCatalogReceiptId } })).resolves.toBe(0);
    const pending = await inventory.listPending(actor, organizationId, { limit: 100 }) as { items: Array<{ goodsReceiptId: string }> };
    expect(pending.items.some((entry) => entry.goodsReceiptId === noCatalogReceiptId)).toBe(false);
    await expect(inventory.assign(actor, organizationId, noCatalogReceiptId, { establishmentId, warehouseId, reason: 'Must remain outside inventory' }, 'goods-receipt-no-catalog-assign')).rejects.toThrow('no catalog-linked items');
    await expect(inventory.importHistorical(actor, organizationId, noCatalogReceiptId, { establishmentId, warehouseId, reason: 'Must remain outside inventory' }, 'goods-receipt-no-catalog-import')).rejects.toThrow('no catalog-linked items');
    await expect(prisma.auditEvent.count({ where: { organizationId, action: 'GOODS_RECEIPT_INVENTORY_NOT_APPLICABLE', targetId: link.id } })).resolves.toBe(1);

    const correctionId = randomUUID();
    await prisma.goodsReceiptCorrection.create({ data: { id: correctionId, organizationId, goodsReceiptId: noCatalogReceiptId, reason: 'Synthetic correction without catalog item', createdByUserId: actor.userId } });
    await prisma.goodsReceiptCorrectionLine.create({ data: { id: randomUUID(), organizationId, correctionId, goodsReceiptId: noCatalogReceiptId, goodsReceiptLineId: noCatalogLineId, deltaQuantity: '-0.250000' } });
    const correctionEventId = randomUUID();
    await prisma.outboxEvent.create({ data: { id: correctionEventId, eventType: 'purchases.goods_receipt.corrected.v1', eventVersion: 1, occurredAt: new Date(), organizationId, establishmentId, actorType: 'USER', actorId: actor.userId, aggregateType: 'GoodsReceipt', aggregateId: noCatalogReceiptId, correlationId: randomUUID(), dataClassification: 'CONFIDENTIAL', purpose: 'purchases-goods-receipt', payloadJson: { goodsReceiptId: noCatalogReceiptId, purchaseOrderId: orderId, establishmentId, sourceRevision: correctionId, lines: [{ goodsReceiptLineId: noCatalogLineId, itemId: null, deltaQuantity: '-0.250000' }] } } });
    await worker.processBatch({ workerId: 'goods-receipt-no-catalog-correction' });
    await expect(prisma.outboxEvent.findUniqueOrThrow({ where: { id: correctionEventId } })).resolves.toMatchObject({ status: 'PROCESSED' });
    await expect(prisma.inventoryMovement.count({ where: { organizationId, sourceId: noCatalogReceiptId } })).resolves.toBe(0);
  });

  it('rejects historical import while a receipt event is pending', async () => {
    const pendingReceiptId = randomUUID(); const pendingLineId = randomUUID(); const orderId = randomUUID(); const orderLineId = randomUUID();
    const supplierPartyId = await prisma.businessParty.findFirstOrThrow({ where: { organizationId, type: 'SUPPLIER' }, select: { id: true } });
    await prisma.purchaseOrder.create({ data: { id: orderId, organizationId, establishmentId, number: 'PO-TEST-3', status: 'CONFIRMED', supplierPartyId: supplierPartyId.id, supplierKind: 'LOCAL_PARTY', supplierDisplayNameSnapshot: 'Supplier', currency: 'EUR', totalNet: '10', totalTax: '0', totalGross: '10', lines: { create: { id: orderLineId, lineIndex: 1, itemId, itemNameSnapshot: 'Tracked item', unitSnapshot: 'piece', quantityOrdered: '1', unitPrice: '10', discountAmount: '0', taxMode: 'EXCLUSIVE', taxRate: '0', netAmount: '10', taxAmount: '0', grossAmount: '10' } } } });
    await prisma.goodsReceipt.create({ data: { id: pendingReceiptId, organizationId, establishmentId, purchaseOrderId: orderId, number: 'GR-TEST-3', status: 'CONFIRMED', receivedAt: new Date(), lines: { create: { id: pendingLineId, purchaseOrderLineId: orderLineId, lineIndex: 1, itemId, itemNameSnapshot: 'Tracked item', unitSnapshot: 'piece', quantity: '1' } } } });
    const eventId = randomUUID();
    await prisma.outboxEvent.create({ data: { id: eventId, eventType: 'purchases.goods_receipt.confirmed.v1', eventVersion: 1, occurredAt: new Date(), organizationId, establishmentId, actorType: 'USER', actorId: actor.userId, aggregateType: 'GoodsReceipt', aggregateId: pendingReceiptId, correlationId: randomUUID(), dataClassification: 'CONFIDENTIAL', purpose: 'purchases-goods-receipt', payloadJson: { goodsReceiptId: pendingReceiptId, purchaseOrderId: orderId, establishmentId, sourceRevision: 'CONFIRMED', lines: [{ goodsReceiptLineId: pendingLineId, itemId, deltaQuantity: '1.000000' }] } } });
    await expect(inventory.importHistorical(actor, organizationId, pendingReceiptId, { establishmentId, warehouseId, reason: 'Must wait for event projection' }, 'goods-receipt-import-pending')).rejects.toThrow('event-backed receipt must be replayed');
    await expect(prisma.goodsReceiptInventoryLink.findUnique({ where: { goodsReceiptId_organizationId: { goodsReceiptId: pendingReceiptId, organizationId } } })).resolves.toBeNull();
    await prisma.outboxEvent.delete({ where: { id: eventId } });
    await prisma.goodsReceipt.delete({ where: { id: pendingReceiptId } });
    await prisma.purchaseOrder.delete({ where: { id: orderId } });
  });

  async function insertEvent(eventType: string, sourceRevision: string, lines: Array<{ goodsReceiptLineId: string; itemId: string | null; deltaQuantity: string }>, target = { goodsReceiptId: receiptId, purchaseOrderId }): Promise<string> {
    const id = randomUUID();
    await prisma.outboxEvent.create({ data: { id, eventType, eventVersion: 1, occurredAt: new Date(), organizationId, establishmentId, actorType: 'USER', actorId: actor.userId, aggregateType: 'GoodsReceipt', aggregateId: target.goodsReceiptId, correlationId: randomUUID(), dataClassification: 'CONFIDENTIAL', purpose: 'purchases-goods-receipt', payloadJson: { goodsReceiptId: target.goodsReceiptId, purchaseOrderId: target.purchaseOrderId, establishmentId, sourceRevision, lines } } });
    return id;
  }
});
