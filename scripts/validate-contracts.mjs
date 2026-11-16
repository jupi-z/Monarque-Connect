import fs from 'node:fs/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const schemaFiles = [
  new URL('../contracts/domain-event.schema.json', import.meta.url),
  new URL('../contracts/agent-action-proposal.schema.json', import.meta.url),
  new URL('../contracts/agent-action-proposal.v2.schema.json', import.meta.url),
  new URL('../contracts/tool-definition.schema.json', import.meta.url),
  new URL('../contracts/policy-decision.schema.json', import.meta.url),
  new URL('../contracts/human-approval.schema.json', import.meta.url),
  new URL('../contracts/model-gateway-port.schema.json', import.meta.url),
];

for (const file of schemaFiles) {
  const source = await fs.readFile(file, 'utf8');
  const schema = JSON.parse(source);

  if (schema.$schema !== 'https://json-schema.org/draft/2020-12/schema') {
    throw new Error(`${file.pathname}: expected JSON Schema draft 2020-12`);
  }

  if (schema.type !== 'object') {
    throw new Error(`${file.pathname}: top-level schema must be object`);
  }

  if (!Array.isArray(schema.required) || schema.required.length === 0) {
    throw new Error(`${file.pathname}: required fields must be declared`);
  }

  if (!schema.properties || typeof schema.properties !== 'object') {
    throw new Error(`${file.pathname}: properties are required`);
  }

  for (const key of schema.required) {
    if (!(key in schema.properties)) {
      throw new Error(`${file.pathname}: required property "${key}" has no schema`);
    }
  }

  try {
    ajv.compile(schema);
  } catch (error) {
    throw new Error(`${file.pathname}: invalid JSON Schema: ${error instanceof Error ? error.message : String(error)}`);
  }

  console.log(`Contract schema valid: ${file.pathname}`);
}

const eventSchema = JSON.parse(
  await fs.readFile(new URL('../contracts/domain-event.schema.json', import.meta.url), 'utf8'),
);
const sampleEvent = JSON.parse(
  await fs.readFile(
    new URL('../contracts/examples/organization.created.v1.json', import.meta.url),
    'utf8',
  ),
);
const productScopedEvent = JSON.parse(
  await fs.readFile(
    new URL('../contracts/examples/pos-sale-confirmed.product-scoped.v1.json', import.meta.url),
    'utf8',
  ),
);

for (const key of eventSchema.required) {
  if (!(key in sampleEvent)) {
    throw new Error(`Sample event is missing required property "${key}"`);
  }
}

if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(sampleEvent.eventType)) {
  throw new Error('Sample eventType does not match the canonical naming convention');
}

if (!['USER', 'SYSTEM', 'AGENT', 'PLATFORM'].includes(sampleEvent.actor?.type)) {
  throw new Error('Sample actor.type is invalid');
}

if (!['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'].includes(sampleEvent.dataClassification)) {
  throw new Error('Sample dataClassification is invalid');
}

console.log('Contract example valid: organization.created.v1.json');
const validateDomainEvent = ajv.getSchema(eventSchema.$id);
if (!validateDomainEvent) throw new Error('Compiled domain-event schema is unavailable');
for (const [name, event] of [
  ['organization.created.v1.json', sampleEvent],
  ['pos-sale-confirmed.product-scoped.v1.json', productScopedEvent],
]) {
  if (!validateDomainEvent(event)) throw new Error(`${name}: ${ajv.errorsText(validateDomainEvent.errors)}`);
  console.log(`Domain event example valid: ${name}`);
}

const c6Examples = [
  ['../contracts/agent-action-proposal.v2.schema.json', '../contracts/examples/agent-action-proposal.v2.json'],
  ['../contracts/tool-definition.schema.json', '../contracts/examples/tool-definition.v1.json'],
  ['../contracts/policy-decision.schema.json', '../contracts/examples/policy-decision.v1.json'],
  ['../contracts/human-approval.schema.json', '../contracts/examples/human-approval.v1.json'],
  ['../contracts/model-gateway-port.schema.json', '../contracts/examples/model-gateway-request.v1.json'],
];

for (const [schemaPath, examplePath] of c6Examples) {
  const schema = JSON.parse(await fs.readFile(new URL(schemaPath, import.meta.url), 'utf8'));
  const example = JSON.parse(await fs.readFile(new URL(examplePath, import.meta.url), 'utf8'));
  const validate = ajv.getSchema(schema.$id);
  if (!validate) throw new Error(`${schemaPath}: compiled schema is unavailable`);
  if (!validate(example)) {
    throw new Error(`${examplePath}: ${ajv.errorsText(validate.errors)}`);
  }
  console.log(`Contract example valid: ${examplePath}`);
}
