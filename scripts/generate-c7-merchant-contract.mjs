import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parse, stringify } = require('yaml');
const allowlistUrl = new URL('../contracts/phase10a5-c7-merchant.operations.json', import.meta.url);
const sourceUrl = new URL('../openapi/openapi.yaml', import.meta.url);
const contractUrl = new URL('../contracts/phase10a5-c7-merchant.openapi.yaml', import.meta.url);
const allowlist = JSON.parse(await fs.readFile(allowlistUrl, 'utf8'));
const source = parse(await fs.readFile(sourceUrl, 'utf8'));
const selectedIds = new Set(allowlist.operationIds);
const foundIds = new Set();
const methods = ['get', 'post', 'put', 'patch', 'delete'];
const paths = {};

for (const [path, pathItem] of Object.entries(source.paths ?? {})) {
  const selected = {};
  for (const method of methods) {
    const operation = pathItem[method];
    if (!operation || !selectedIds.has(operation.operationId)) continue;
    if (foundIds.has(operation.operationId)) throw new Error(`Duplicate source operationId: ${operation.operationId}`);
    foundIds.add(operation.operationId);
    selected[method] = operation;
  }
  if (Object.keys(selected).length) {
    if (pathItem.parameters) selected.parameters = pathItem.parameters;
    paths[path] = selected;
  }
}

const missingIds = allowlist.operationIds.filter((operationId) => !foundIds.has(operationId));
if (missingIds.length) throw new Error(`Merchant allowlist operations are missing from canonical OpenAPI: ${missingIds.join(', ')}`);

const components = {};
const componentRefs = new Set();
const scanRefs = (value) => {
  if (!value || typeof value !== 'object') return;
  if (typeof value.$ref === 'string' && value.$ref.startsWith('#/components/')) componentRefs.add(value.$ref);
  for (const child of Object.values(value)) scanRefs(child);
};
scanRefs(paths);

for (const requirement of source.security ?? []) {
  for (const scheme of Object.keys(requirement)) componentRefs.add(`#/components/securitySchemes/${scheme}`);
}

while (componentRefs.size) {
  const [ref] = componentRefs;
  componentRefs.delete(ref);
  const match = /^#\/components\/([^/]+)\/([^/]+)$/.exec(ref);
  if (!match) throw new Error(`Unsupported local component reference: ${ref}`);
  const [, section, name] = match;
  const value = source.components?.[section]?.[name];
  if (value === undefined) throw new Error(`Unresolved canonical component reference: ${ref}`);
  components[section] ??= {};
  if (components[section][name] !== undefined) continue;
  components[section][name] = value;
  scanRefs(value);
}

const usedTags = new Set(Object.values(paths).flatMap((pathItem) =>
  Object.entries(pathItem).filter(([method]) => methods.includes(method)).flatMap(([, operation]) => operation.tags ?? [])));
const tags = (source.tags ?? []).filter((tag) => usedTags.has(tag.name));
const contract = {
  openapi: '3.1.0',
  info: {
    title: 'Monarque Connect Merchant API',
    version: allowlist.version,
    description: 'Allowlisted authenticated staff operations derived from the canonical Core OpenAPI document. The Core remains the sole owner of business authorization and transactions.',
    'x-contract-status': 'implemented-subset',
    'x-source-openapi-version': source.info.version,
  },
  servers: source.servers,
  security: source.security,
  tags,
  paths,
  components,
};

const output = stringify(contract, { lineWidth: 0 });
if (process.argv.includes('--write')) {
  await fs.writeFile(contractUrl, output, 'utf8');
  console.log(`Generated C7 merchant contract with ${foundIds.size} operations.`);
} else {
  const checkedIn = (await fs.readFile(contractUrl, 'utf8')).replace(/\r\n/g, '\n');
  if (checkedIn !== output) throw new Error('C7 merchant OpenAPI contract is stale; run npm run contracts:c7:merchant:generate');
  console.log(`C7 merchant contract is synchronized (${foundIds.size} operations).`);
}
