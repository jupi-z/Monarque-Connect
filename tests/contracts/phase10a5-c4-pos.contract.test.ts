import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean;
  pattern?: string;
  format?: string;
};
type Parameter = { $ref?: string; name?: string; in?: string; required?: boolean };
type Operation = {
  operationId?: string;
  'x-runtime-status'?: string;
  'x-required-permissions'?: string[];
  'x-required-permission'?: string;
  'x-required-module'?: string;
  description?: string;
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content?: Record<string, { schema?: Schema }> };
  responses?: Record<string, { $ref?: string; content?: Record<string, { schema?: Schema }> }>;
};
type PathItem = { parameters?: Parameter[]; get?: Operation; post?: Operation };
type Contract = {
  info: { 'x-contract-status'?: string };
  servers: Array<{ url: string }>;
  paths: Record<string, PathItem>;
  components: { parameters: Record<string, Parameter>; schemas: Record<string, Schema> };
};

async function loadContract(): Promise<Contract> {
  return parse(await readFile(new URL('../../contracts/phase10a5-c4-pos-proposed.openapi.yaml', import.meta.url), 'utf8')) as Contract;
}

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`Missing proposed contract element ${label}`);
  return value;
}

function operation(contract: Contract, method: 'get' | 'post', path: string): Operation & { parameters?: Parameter[] } {
  const pathItem = contract.paths[path];
  if (!pathItem) throw new Error(`Missing proposed path ${path}`);
  const result = pathItem[method];
  if (!result) throw new Error(`Missing proposed operation ${method} ${path}`);
  return { ...result, parameters: [...(pathItem.parameters ?? []), ...(result.parameters ?? [])] };
}

describe('C4 proposed POS contract', () => {
  it('distinguishes implemented routes from the remaining proposed contract', async () => {
    const contract = await loadContract();
    expect(contract.info['x-contract-status']).toBe('partially-implemented');
    expect(contract.servers).toEqual([{ url: '/api/v1' }]);
    const sale = operation(contract, 'post', '/organizations/{organizationId}/pos/sales/confirm');
    expect(sale['x-runtime-status']).toBe('implemented');
    expect(sale['x-required-module']).toBe('CASH');
    expect(sale['x-required-permissions']).toEqual(['pos:sale:create', 'pos:tender:cash']);
  });

  it('requires an idempotency key and documents complete HTTP outcomes for sale confirmation', async () => {
    const contract = await loadContract();
    const sale = operation(contract, 'post', '/organizations/{organizationId}/pos/sales/confirm');
    expect(sale.operationId).toBe('confirmPosSale');
    expect(sale.parameters?.map((parameter) => parameter.$ref)).toContain('#/components/parameters/IdempotencyKey');
    expect(sale.requestBody?.required).toBe(true);
    for (const status of ['200', '201', '400', '401', '403', '404', '409', '422']) {
      expect(sale.responses?.[status], `Missing response ${status}`).toBeDefined();
    }
  });

  it('defines full cash refunds as an idempotent compensating operation with explicit stock disposition', async () => {
    const contract = await loadContract();
    const refund = operation(contract, 'post', '/organizations/{organizationId}/pos/sales/{posSaleId}/refund');
    expect(refund.operationId).toBe('refundPosSale');
    expect(refund['x-runtime-status']).toBe('implemented');
    expect(refund['x-required-permissions']).toEqual(['pos:refund:request', 'pos:refund:approve']);
    expect(refund.parameters?.map((parameter) => parameter.$ref)).toContain('#/components/parameters/IdempotencyKey');
    for (const status of ['200', '201', '400', '401', '403', '404', '409']) expect(refund.responses?.[status]).toBeDefined();
    const input = required(contract.components.schemas.RefundPosSale, 'schema RefundPosSale');
    expect(input.additionalProperties).toBe(false);
    expect(input.required).toEqual(['cashSessionId', 'reason', 'restockSaleLineIds']);
    const result = required(contract.components.schemas.PosRefundResult, 'schema PosRefundResult');
    expect(result.required).toContain('reversalPaymentRecordId');
    expect(required(contract.components.schemas.PosRefundLineResult, 'schema PosRefundLineResult').properties?.disposition?.type).toBe('string');
  });

  it('defines read-only POS sale list/detail with report permission and refund state', async () => {
    const contract = await loadContract();
    const list = operation(contract, 'get', '/organizations/{organizationId}/pos/sales');
    expect(list.operationId).toBe('listPosSales');
    expect(list['x-runtime-status']).toBe('implemented');
    expect(list['x-required-permission']).toBe('pos:reports:read');
    expect(list['x-required-module']).toBe('CASH');
    expect(list.parameters?.find((parameter) => parameter.name === 'productCode')?.required).toBe(true);
    expect(list.parameters?.find((parameter) => parameter.name === 'q')?.required).not.toBe(true);
    const detail = operation(contract, 'get', '/organizations/{organizationId}/pos/sales/{posSaleId}');
    expect(detail.operationId).toBe('getPosSale');
    expect(detail['x-required-permission']).toBe('pos:reports:read');
    const page = required(contract.components.schemas.PosSalePage, 'schema PosSalePage');
    expect(page.required).toEqual(expect.arrayContaining(['items', 'nextCursor']));
    const sale = required(contract.components.schemas.PosSaleRead, 'schema PosSaleRead');
    expect(sale.required).toEqual(expect.arrayContaining(['refundStatus', 'refundId', 'refundedAt', 'lines']));
    expect(sale.properties?.refundStatus?.type).toBe('string');
  });

  it('does not accept client-authored financial authorities', async () => {
    const contract = await loadContract();
    const schema = required(contract.components.schemas.ConfirmPosSale, 'schema ConfirmPosSale');
    expect(schema.additionalProperties).toBe(false);
    const properties = schema.properties ?? {};
    for (const forbidden of ['amountDue', 'total', 'unitPrice', 'discount', 'taxRate', 'fxRate', 'currency']) {
      expect(properties[forbidden], `${forbidden} must not be client-authoritative`).toBeUndefined();
    }
    expect(schema.required).toEqual(expect.arrayContaining(['productCode', 'establishmentId', 'terminalId', 'cashSessionId', 'lines', 'tender']));
  });

  it('references immutable pricing quote snapshots and decimal string tenders', async () => {
    const contract = await loadContract();
    const line = required(contract.components.schemas.ConfirmPosSaleLine, 'schema ConfirmPosSaleLine');
    expect(line.required).toContain('pricingQuoteId');
    expect(line.properties?.pricingQuoteId?.format).toBe('uuid');
    const cashTender = required(contract.components.schemas.CashTender, 'schema CashTender');
    const amount = cashTender.properties?.amountTendered;
    expect(amount?.type).toBe('string');
    expect(amount?.pattern).toContain('\\.');
  });

  it('returns references to canonical Sales, Invoice, Payment and Cash records', async () => {
    const contract = await loadContract();
    const result = required(contract.components.schemas.PosSaleResult, 'schema PosSaleResult');
    expect(result.required).toEqual(expect.arrayContaining(['salesOrderId', 'invoiceId', 'paymentRecordId', 'cashMovementId', 'amountDue', 'amountTendered', 'changeDue']));
    for (const field of ['salesOrderId', 'invoiceId', 'paymentRecordId', 'cashMovementId']) {
      expect(result.properties?.[field]?.format).toBe('uuid');
    }
  });

  it('defines cash session lifecycle and opening count without a ledger write', async () => {
    const contract = await loadContract();
    expect(operation(contract, 'get', '/organizations/{organizationId}/pos/terminals').operationId).toBe('listPosTerminals');
    expect(operation(contract, 'post', '/organizations/{organizationId}/pos/terminals').operationId).toBe('createPosTerminal');
    expect(operation(contract, 'get', '/organizations/{organizationId}/pos/terminals/{terminalId}').operationId).toBe('getPosTerminal');
    expect(operation(contract, 'post', '/organizations/{organizationId}/pos/terminals/{terminalId}/deactivate').operationId).toBe('deactivatePosTerminal');
    expect(operation(contract, 'post', '/organizations/{organizationId}/pos/terminals/{terminalId}/activate').operationId).toBe('activatePosTerminal');
    expect(operation(contract, 'post', '/organizations/{organizationId}/pos/sessions').operationId).toBe('openPosCashSession');
    expect(operation(contract, 'get', '/organizations/{organizationId}/pos/sessions').operationId).toBe('listPosCashSessions');
    expect(operation(contract, 'get', '/organizations/{organizationId}/pos/sessions/{cashSessionId}').operationId).toBe('getPosCashSession');
    expect(operation(contract, 'post', '/organizations/{organizationId}/pos/sessions/{cashSessionId}/close').operationId).toBe('closePosCashSession');
    const sessions = required(contract.paths['/organizations/{organizationId}/pos/sessions'], 'path POS sessions');
    const openSession = required(sessions.post, 'operation open POS cash session');
    expect(openSession.description).toContain('does not create a CashMovement');
    const close = operation(contract, 'post', '/organizations/{organizationId}/pos/sessions/{cashSessionId}/close');
    expect(close.parameters?.map((parameter) => parameter.$ref)).toContain('#/components/parameters/IdempotencyKey');
    for (const path of ['/organizations/{organizationId}/pos/terminals', '/organizations/{organizationId}/pos/sessions']) {
      const list = operation(contract, 'get', path);
      expect(list.parameters?.find((parameter) => parameter.name === 'productCode')?.required).toBe(true);
      expect(list.parameters?.find((parameter) => parameter.name === 'establishmentId')?.required).toBe(true);
    }
  });

  it('marks the implemented terminal, cash-session and POS sale routes in runtime OpenAPI', async () => {
    const runtime = parse(await readFile(new URL('../../openapi/openapi.yaml', import.meta.url), 'utf8')) as Contract;
    const cashAccountOperation = operation(runtime, 'get', '/organizations/{organizationId}/pos/cash-accounts');
    expect(cashAccountOperation.operationId).toBe('listPosCashAccounts');
    expect(cashAccountOperation['x-required-permission']).toBe('pos:session:read');
    expect(cashAccountOperation['x-required-module']).toBe('CASH');
    expect(cashAccountOperation.parameters?.find((parameter) => parameter.name === 'establishmentId')?.required).toBe(true);
    const cashAccountPage = required(runtime.components.schemas.PosCashAccountPage, 'POS cash-account page');
    const cashAccount = required(runtime.components.schemas.PosCashAccountOption, 'POS cash-account option');
    expect(cashAccountPage.required).toEqual(expect.arrayContaining(['items', 'nextCursor']));
    expect(cashAccount.required).toEqual(expect.arrayContaining(['id', 'organizationId', 'establishmentId', 'code', 'name', 'currency', 'status']));
    expect(cashAccount.properties).not.toHaveProperty('balance');
    expect(required(runtime.components.schemas.Problem, 'Problem Details schema').properties?.code).toMatchObject({ type: 'string', pattern: '^[A-Z][A-Z0-9_]{1,79}$' });
    for (const [method, path, id] of [
      ['get', '/organizations/{organizationId}/pos/cash-accounts', 'listPosCashAccounts'],
      ['get', '/organizations/{organizationId}/pos/terminals', 'listPosTerminals'],
      ['post', '/organizations/{organizationId}/pos/terminals', 'createPosTerminal'],
      ['get', '/organizations/{organizationId}/pos/terminals/{terminalId}', 'getPosTerminal'],
      ['post', '/organizations/{organizationId}/pos/terminals/{terminalId}/activate', 'activatePosTerminal'],
      ['post', '/organizations/{organizationId}/pos/terminals/{terminalId}/deactivate', 'deactivatePosTerminal'],
      ['post', '/organizations/{organizationId}/pos/sessions', 'openPosCashSession'],
      ['get', '/organizations/{organizationId}/pos/sessions', 'listPosCashSessions'],
      ['get', '/organizations/{organizationId}/pos/sessions/{cashSessionId}', 'getPosCashSession'],
      ['post', '/organizations/{organizationId}/pos/sessions/{cashSessionId}/close', 'closePosCashSession'],
      ['post', '/organizations/{organizationId}/pos/sales/confirm', 'confirmPosSale'],
      ['post', '/organizations/{organizationId}/pos/sales/{posSaleId}/refund', 'refundPosSale'],
    ] as const) {
      const operation = runtime.paths[path]?.[method];
      expect(operation?.operationId).toBe(id);
      expect(operation?.['x-runtime-status']).toBe('implemented');
    }
  });
});
