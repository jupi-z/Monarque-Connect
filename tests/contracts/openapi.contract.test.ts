import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

type OpenApiSchema = {
  $ref?: string;
  type?: string | string[];
  enum?: string[];
  const?: string;
  pattern?: string;
  format?: string;
  properties?: Record<string, OpenApiSchema>;
  required?: string[];
};
type OpenApiParameter = { $ref?: string };
type OpenApiResponse = { $ref?: string; content?: Record<string, { schema?: OpenApiSchema }> };
type OpenApiOperation = {
  operationId?: string;
  deprecated?: boolean;
  'x-required-permissions'?: string[];
  'x-required-modules'?: string[];
  parameters?: OpenApiParameter[];
  requestBody?: { content?: Record<string, { schema?: OpenApiSchema }> };
  responses?: Record<string, OpenApiResponse>;
};
type OpenApiPathItem = {
  parameters?: OpenApiParameter[];
  get?: OpenApiOperation;
  post?: OpenApiOperation;
  patch?: OpenApiOperation;
};
type OpenApiDocument = {
  paths: Record<string, OpenApiPathItem>;
  components: { schemas: Record<string, OpenApiSchema> };
};

const expectedOperations: Record<string, string> = {
  'GET /organizations/{organizationId}/inventory/balances': 'listInventoryBalances',
  'GET /organizations/{organizationId}/inventory/movements': 'listInventoryMovements',
  'POST /organizations/{organizationId}/inventory/movements': 'createInventoryMovement',
  'POST /organizations/{organizationId}/inventory/transfers': 'createInventoryTransfer',
  'GET /organizations/{organizationId}/inventory/goods-receipts/pending': 'listPendingGoodsReceiptInventory',
  'POST /organizations/{organizationId}/inventory/goods-receipts/{receiptId}/assignment': 'assignGoodsReceiptInventory',
  'POST /organizations/{organizationId}/inventory/goods-receipts/{receiptId}/import': 'importGoodsReceiptInventory',
  'POST /organizations/{organizationId}/inventory/reconciliation': 'reconcileInventory',
  'POST /organizations/{organizationId}/stock-movements': 'createStockMovement',
  'GET /organizations/{organizationId}/expenses': 'listExpenses',
  'POST /organizations/{organizationId}/expenses': 'createExpense',
  'GET /organizations/{organizationId}/expenses/{expenseId}': 'getExpense',
  'PATCH /organizations/{organizationId}/expenses/{expenseId}': 'updateExpense',
  'POST /organizations/{organizationId}/expenses/{expenseId}/record': 'recordExpense',
  'POST /organizations/{organizationId}/expenses/{expenseId}/void': 'voidExpense',
  'POST /organizations/{organizationId}/invoices/{invoiceId}/cash-receipts': 'recordInvoiceCashReceipt',
  'GET /organizations/{organizationId}/cash-accounts': 'listCashAccounts',
  'POST /organizations/{organizationId}/cash-accounts': 'createCashAccount',
  'GET /organizations/{organizationId}/cash-accounts/{cashAccountId}': 'getCashAccount',
  'PATCH /organizations/{organizationId}/cash-accounts/{cashAccountId}': 'updateCashAccount',
  'POST /organizations/{organizationId}/cash-accounts/{cashAccountId}/deactivate': 'deactivateCashAccount',
  'POST /organizations/{organizationId}/cash-accounts/{cashAccountId}/reactivate': 'reactivateCashAccount',
  'GET /organizations/{organizationId}/cash-movements': 'listCashMovements',
  'POST /organizations/{organizationId}/cash-movements': 'createCashMovement',
  'POST /organizations/{organizationId}/cash-movements/{movementId}/correct': 'correctCashMovement',
  'POST /organizations/{organizationId}/cash-transfers': 'createCashTransfer',
  'GET /organizations/{organizationId}/pos/cash-accounts': 'listPosCashAccounts',
  'GET /organizations/{organizationId}/pos/terminals': 'listPosTerminals',
  'POST /organizations/{organizationId}/pos/terminals': 'createPosTerminal',
  'GET /organizations/{organizationId}/pos/terminals/{terminalId}': 'getPosTerminal',
  'POST /organizations/{organizationId}/pos/terminals/{terminalId}/activate': 'activatePosTerminal',
  'POST /organizations/{organizationId}/pos/terminals/{terminalId}/deactivate': 'deactivatePosTerminal',
  'POST /organizations/{organizationId}/pos/sessions': 'openPosCashSession',
  'GET /organizations/{organizationId}/pos/sessions': 'listPosCashSessions',
  'GET /organizations/{organizationId}/pos/sessions/{cashSessionId}': 'getPosCashSession',
  'POST /organizations/{organizationId}/pos/sessions/{cashSessionId}/close': 'closePosCashSession',
  'POST /organizations/{organizationId}/pos/sales/{posSaleId}/receipt': 'renderPosSaleReceipt',
  'POST /organizations/{organizationId}/pos/refunds/{posRefundId}/receipt': 'renderPosRefundReceipt',
  'GET /platform/economics/organizations/{organizationId}/usage': 'getPlatformOrganizationEconomicUsage',
  'GET /platform/economics/cost-summary': 'getPlatformEconomicCostSummary',
  'GET /platform/economics/cost-records': 'listPlatformEconomicCostRecords',
  'POST /platform/economics/cost-records': 'recordPlatformEconomicCost',
  'POST /platform/economics/cost-records/{id}/review': 'reviewPlatformEconomicCost',
  'POST /platform/pricing/fx-rates': 'ingestFxRate',
};

const mutationOperationIds = new Set(
  Object.entries(expectedOperations)
    .filter(([key]) => !key.startsWith('GET '))
    .map(([, operationId]) => operationId),
);

async function loadSpec(): Promise<OpenApiDocument> {
  return parse(await readFile(new URL('../../openapi/openapi.yaml', import.meta.url), 'utf8')) as OpenApiDocument;
}

function allOperations(spec: OpenApiDocument): Array<{ key: string; operation: OpenApiOperation; pathItem: OpenApiPathItem }> {
  return Object.entries(spec.paths).flatMap(([path, pathItem]) =>
    (['get', 'post', 'patch'] as const).flatMap((method) => {
      const operation = pathItem[method];
      return operation ? [{ key: `${method.toUpperCase()} ${path}`, operation, pathItem }] : [];
    }),
  );
}

function requiredSchema(schemas: Record<string, OpenApiSchema>, name: string): OpenApiSchema {
  const schema = schemas[name];
  if (!schema) throw new Error(`Missing schema: ${name}`);
  return schema;
}

function requiredProperty(schema: OpenApiSchema, name: string): OpenApiSchema {
  const property = schema.properties?.[name];
  if (!property) throw new Error(`Missing property ${name}`);
  return property;
}

describe('Phase 7 Operations OpenAPI contract', () => {
  it('documents the live health response returned by the runtime', async () => {
    const spec = await loadSpec();
    expect(spec.paths['/health/live']?.get?.responses?.['200']?.content?.['application/json']?.schema).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['status'],
      properties: { status: { type: 'string', enum: ['ok'] } },
    });
  });

  it('exposes every normative operation at its canonical path', async () => {
    const spec = await loadSpec();
    const actual = new Map(allOperations(spec).map(({ key, operation }) => [key, operation.operationId]));

    for (const [key, operationId] of Object.entries(expectedOperations)) {
      expect(actual.get(key), `${key} must expose ${operationId}`).toBe(operationId);
    }
  });

  it('defines JSON success and Problem Details responses for every operation', async () => {
    const spec = await loadSpec();
    for (const { key, operation } of allOperations(spec)) {
      if (!Object.prototype.hasOwnProperty.call(expectedOperations, key)) continue;
      const responses = operation.responses;
      expect(responses, `${key} must define responses`).toBeDefined();
      const success = responses?.['200'] ?? responses?.['201'];
      expect(success?.content?.['application/json']?.schema, `${key} must define a JSON success schema`).toBeDefined();
      const expectedErrors = key === 'GET /platform/economics/cost-records' || key === 'GET /platform/economics/cost-summary'
        ? ['400', '401', '403']
        : key.startsWith('GET ')
          ? ['400', '401', '403', '404']
          : ['400', '401', '403', '404', '409'];
      for (const status of expectedErrors) {
        const response = responses?.[status];
        expect(response?.$ref ?? response?.content?.['application/problem+json']?.schema?.$ref, `${key} must define Problem Details for ${status}`).toMatch(/Problem|BadRequest|Unauthorized|Forbidden|NotFound|Conflict/);
      }
    }
  });

  it('requires Idempotency-Key on every Phase 7 mutation and request schemas on writes', async () => {
    const spec = await loadSpec();
    for (const { key, operation, pathItem } of allOperations(spec)) {
      const operationId = expectedOperations[key];
      if (!operationId || !mutationOperationIds.has(operationId)) continue;
      const parameters = [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])];
      expect(parameters.some((parameter) => parameter.$ref === '#/components/parameters/IdempotencyKey'), `${operationId} must require Idempotency-Key`).toBe(true);
      expect(operation.requestBody?.content?.['application/json']?.schema, `${operationId} must define a request schema`).toBeDefined();
    }
  });

  it('uses bounded decimal strings for quantities, money and derived balances', async () => {
    const spec = await loadSpec();
    const schemas = spec.components.schemas;
    expect(requiredSchema(schemas, 'OperationsDecimal')).toMatchObject({ type: 'string' });
    expect(requiredSchema(schemas, 'OperationsDecimal').pattern).toContain('4');
    expect(requiredSchema(schemas, 'OperationsPositiveDecimal')).toMatchObject({ type: 'string' });
    const positivePattern = requiredSchema(schemas, 'OperationsPositiveDecimal').pattern;
    expect(positivePattern).toBeDefined();
    const positiveDecimal = new RegExp(positivePattern as string);
    for (const value of ['1', '1.0000', '0.1', '0.0001']) expect(positiveDecimal.test(value), `${value} must be accepted`).toBe(true);
    for (const value of ['0', '0.0000', '-1', '1.00000', '1234567890123456', '0001']) expect(positiveDecimal.test(value), `${value} must be rejected`).toBe(false);
    expect(requiredSchema(schemas, 'OperationsQuantity')).toMatchObject({ type: 'string' });
    expect(requiredSchema(schemas, 'OperationsQuantity').pattern).toContain('6');
    expect(requiredProperty(requiredSchema(schemas, 'InventoryMovement'), 'quantityDelta').$ref).toBe('#/components/schemas/OperationsQuantity');
    expect(requiredProperty(requiredSchema(schemas, 'Expense'), 'amount').$ref).toBe('#/components/schemas/OperationsDecimal');
    expect(requiredProperty(requiredSchema(schemas, 'CashMovement'), 'amount').$ref).toBe('#/components/schemas/OperationsPositiveDecimal');
    expect(requiredProperty(requiredSchema(schemas, 'InventoryBalance'), 'quantity').$ref).toBe('#/components/schemas/OperationsQuantity');
  });

  it('makes ledger, lifecycle and integration invariants explicit in schemas', async () => {
    const spec = await loadSpec();
    const schemas = spec.components.schemas;
    expect(requiredSchema(schemas, 'InventoryMovementType').enum).toEqual(expect.arrayContaining(['RECEIPT_IN', 'SALE_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_IN', 'TRANSFER_OUT']));
    expect(requiredSchema(schemas, 'CreateInventoryMovementRequest').required).not.toContain('occurredAt');
    expect(requiredSchema(schemas, 'ExpenseStatus').enum).toEqual(['DRAFT', 'RECORDED', 'VOID']);
    expect(requiredSchema(schemas, 'CashAccountStatus').enum).toEqual(['ACTIVE', 'INACTIVE']);
    expect(requiredSchema(schemas, 'CashMovementDirection').enum).toEqual(['IN', 'OUT']);
    expect(requiredSchema(schemas, 'GoodsReceiptInventoryLinkStatus').enum).toEqual(['PENDING_ASSIGNMENT', 'ASSIGNED', 'IMPORTED', 'NOT_APPLICABLE']);
    expect(requiredProperty(requiredSchema(schemas, 'Expense'), 'status').$ref).toBe('#/components/schemas/ExpenseStatus');
    expect(requiredProperty(requiredSchema(schemas, 'CashAccount'), 'status').$ref).toBe('#/components/schemas/CashAccountStatus');
    expect(requiredProperty(requiredSchema(schemas, 'GoodsReceiptInventoryLink'), 'status').$ref).toBe('#/components/schemas/GoodsReceiptInventoryLinkStatus');
    expect(requiredSchema(schemas, 'ReconcileInventoryRequest').required).toEqual(expect.arrayContaining(['establishmentId', 'warehouseId', 'itemId', 'observedQuantity']));
  });

  it('declares the minimal receipt context needed for an explicit inventory assignment', async () => {
    const spec = await loadSpec();
    const page = requiredSchema(spec.components.schemas, 'PendingGoodsReceiptInventoryPage');
    expect(page.properties?.items).toMatchObject({ type: 'array', items: { $ref: '#/components/schemas/PendingGoodsReceiptInventory' } });
    const pending = requiredSchema(spec.components.schemas, 'PendingGoodsReceiptInventory');
    expect(pending.properties?.receipt?.$ref).toBe('#/components/schemas/PendingGoodsReceiptInventoryReceipt');
    const receipt = requiredSchema(spec.components.schemas, 'PendingGoodsReceiptInventoryReceipt');
    expect(receipt.required).toEqual(expect.arrayContaining(['number', 'purchaseOrderId', 'purchaseOrderNumber', 'supplierDisplayName', 'lines']));
    expect(receipt.properties).not.toHaveProperty('notes');
    expect(receipt.properties).not.toHaveProperty('supplierEmail');
    const line = requiredSchema(spec.components.schemas, 'PendingGoodsReceiptInventoryLine');
    expect(line.required).toEqual(expect.arrayContaining(['itemId', 'name', 'unit', 'quantity', 'inventoryTrackable']));
    expect(line.properties?.quantity?.$ref).toBe('#/components/schemas/OperationsQuantity');
  });

  it('matches the transfer response emitted by the Inventory service', async () => {
    const spec = await loadSpec();
    const transfer = requiredSchema(spec.components.schemas, 'InventoryTransfer');
    expect(transfer.required).toEqual(['transferId', 'outgoing', 'incoming']);
    for (const side of ['outgoing', 'incoming']) {
      const leg = requiredProperty(transfer, side);
      expect(leg.required).toEqual(['id', 'warehouseId', 'quantityDelta']);
      expect(requiredProperty(leg, 'quantityDelta').$ref).toBe('#/components/schemas/OperationsQuantity');
    }
  });

  it('keeps the old stock movement contract only as an explicit deprecated alias', async () => {
    const spec = await loadSpec();
    const path = spec.paths['/organizations/{organizationId}/stock-movements'];
    expect(path?.post?.deprecated).toBe(true);
    expect(path?.post?.requestBody?.content?.['application/json']?.schema?.$ref).toBe('#/components/schemas/CreateInventoryMovementRequest');
  });

  it('freezes protected commercial receipt commands and verified-only response state', async () => {
    const spec = await loadSpec();
    const sale = spec.paths['/organizations/{organizationId}/pos/sales/{posSaleId}/receipt']?.post;
    const refund = spec.paths['/organizations/{organizationId}/pos/refunds/{posRefundId}/receipt']?.post;
    for (const operation of [sale, refund]) {
      expect(operation?.['x-required-permissions']).toEqual(['documents:write', 'documents:read', 'pos:reports:read']);
      expect(operation?.['x-required-modules']).toEqual(['DOCUMENTS', 'CASH']);
      expect(operation?.parameters?.some((parameter) => parameter.$ref === '#/components/parameters/IdempotencyKey')).toBe(true);
      expect(operation?.requestBody?.content?.['application/json']?.schema?.$ref).toBe('#/components/schemas/CommercialDocumentRenderRequest');
      expect(operation?.responses?.['201']?.content?.['application/json']?.schema?.$ref).toBe('#/components/schemas/CommercialDocumentRenderResult');
      expect(operation?.responses?.['503']?.$ref).toBe('#/components/responses/ServiceUnavailable');
    }
    expect(requiredSchema(spec.components.schemas, 'CommercialDocumentRenderRequest').properties?.format?.enum)
      .toEqual(['A4', 'THERMAL_58', 'THERMAL_80']);
    expect(requiredSchema(spec.components.schemas, 'CommercialDocumentRenderResult').properties?.document?.properties?.status?.type)
      .toBe('string');
    expect(requiredSchema(spec.components.schemas, 'CommercialDocumentRenderResult').properties?.document?.properties?.status?.const)
      .toBe('AVAILABLE');
    expect(requiredSchema(spec.components.schemas, 'CommercialDocumentRenderResult').properties?.document?.properties?.byteSize)
      .toMatchObject({ type: 'string', pattern: '^[1-9][0-9]*$' });
  });

  it('describes the complete runtime purchase-order read payload', async () => {
    const spec = await loadSpec();
    const schemas = spec.components.schemas;
    const order = requiredSchema(schemas, 'PurchaseOrder');
    const line = requiredSchema(schemas, 'PurchaseDocumentLine');

    for (const property of ['supplierPartyId', 'supplierNetworkOrganizationId', 'supplierKind', 'orderedAt', 'notes']) {
      expect(order.properties?.[property], `PurchaseOrder.${property} must be declared`).toBeDefined();
    }
    for (const property of ['id', 'sourceRfqLineId', 'itemId', 'skuSnapshot']) {
      expect(line.properties?.[property], `PurchaseDocumentLine.${property} must be declared`).toBeDefined();
    }
    expect(order.properties?.supplierKind?.enum).toEqual(['LOCAL_PARTY', 'NETWORK_ORGANIZATION']);
    expect(order.properties?.orderedAt?.type).toEqual(['string', 'null']);
    expect(order.properties?.notes?.type).toEqual(['string', 'null']);
    expect(line.properties?.sourceRfqLineId?.type).toEqual(['string', 'null']);
    expect(line.properties?.skuSnapshot?.type).toEqual(['string', 'null']);

    const correctionLine = requiredSchema(schemas, 'GoodsReceiptCorrectionLine');
    expect(correctionLine.properties?.id?.format).toBe('uuid');
    expect(correctionLine.required).toEqual(expect.arrayContaining(['id', 'purchaseOrderLineId', 'deltaQuantity']));
  });
});
