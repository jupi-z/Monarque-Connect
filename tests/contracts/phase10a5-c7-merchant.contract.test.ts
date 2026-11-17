import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

type Operation = { operationId?: string; responses?: Record<string, unknown>; security?: Array<Record<string, unknown>>; [key: string]: unknown };
type PathItem = Record<string, unknown> & { parameters?: unknown[] };
type OpenApi = {
  openapi: string;
  info: { version: string; 'x-contract-status'?: string; 'x-source-openapi-version'?: string };
  servers: Array<{ url: string }>;
  security: Array<Record<string, string[]>>;
  paths: Record<string, PathItem>;
  components: { securitySchemes: Record<string, unknown> };
};

const httpMethods = ['get', 'post', 'put', 'patch', 'delete'] as const;

async function load<T>(path: string): Promise<T> {
  return parse(await readFile(new URL(path, import.meta.url), 'utf8')) as T;
}

function operations(document: OpenApi): Map<string, Operation> {
  return new Map(Object.entries(document.paths).flatMap(([path, item]) =>
    httpMethods.flatMap((method) => {
      const operation = item[method];
      return operation && typeof operation === 'object'
        ? [[(operation as Operation).operationId ?? '', operation as Operation] as const]
        : [];
    })));
}

describe('C7 merchant OpenAPI allowlist', () => {
  it('is an authenticated, versioned subset with no public or platform routes', async () => {
    const [merchant, allowlist] = await Promise.all([
      load<OpenApi>('../../contracts/phase10a5-c7-merchant.openapi.yaml'),
      load<{ version: string; operationIds: string[] }>('../../contracts/phase10a5-c7-merchant.operations.json'),
    ]);
    const actual = operations(merchant);

    expect(merchant.openapi).toBe('3.1.0');
    expect(merchant.info.version).toBe('1.0.0');
    expect(merchant.info['x-contract-status']).toBe('implemented-subset');
    expect(merchant.info['x-source-openapi-version']).toBe('0.2.0');
    expect(merchant.servers).toEqual([{ url: '/api/v1' }]);
    expect(merchant.security).toEqual([{ bearerAuth: [] }]);
    expect(merchant.components.securitySchemes.bearerAuth).toBeDefined();
    expect([...actual.keys()].sort()).toEqual([...allowlist.operationIds].sort());
    expect(Object.keys(merchant.paths).every((path) => path.startsWith('/organizations/'))).toBe(true);
    expect(Object.keys(merchant.paths).some((path) => path.startsWith('/public/') || path.startsWith('/platform/'))).toBe(false);
    for (const [operationId, operation] of actual) {
      expect(operation.responses, `${operationId} has responses`).toBeDefined();
      expect(operation.security, `${operationId} does not disable root bearer security`).toBeUndefined();
    }
  });

  it('preserves the canonical operation definitions exactly', async () => {
    const [merchant, canonical] = await Promise.all([
      load<OpenApi>('../../contracts/phase10a5-c7-merchant.openapi.yaml'),
      load<OpenApi>('../../openapi/openapi.yaml'),
    ]);
    const sourceOperations = operations(canonical);

    for (const [operationId, operation] of operations(merchant)) {
      expect(sourceOperations.get(operationId), `${operationId} exists in canonical OpenAPI`).toEqual(operation);
    }
  });
});
