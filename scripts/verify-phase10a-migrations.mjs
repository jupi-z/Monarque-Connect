import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import pg from 'pg';
import { assertMigrationSet } from './migration-proof-utils.mjs';

const { Pool } = pg;
const sourceMigrationsPath = join(process.cwd(), 'prisma', 'migrations');
const migrationDirectories = (await readdir(sourceMigrationsPath, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const phase10aStart = '20261020164848_phase10a_intelligence_projections';
const c1Start = '20261027160000_c1_product_scoped_entitlements';
const c4Start = '20261115090000_c4_product_provenance_ledgers';
const phase10aMigrationDirectories = migrationDirectories.filter((name) => name >= phase10aStart && name < c1Start);
const c1MigrationDirectories = migrationDirectories.filter((name) => name >= c1Start);
const preC4MigrationDirectories = migrationDirectories.filter((name) => name < c4Start);
const baselineMigrationDirectories = migrationDirectories.filter((name) => name < phase10aStart);
if (!migrationDirectories.includes(phase10aStart) || phase10aMigrationDirectories.length !== 1 || !migrationDirectories.includes(c1Start) || c1MigrationDirectories.length < 1 || !migrationDirectories.includes(c4Start)) {
  throw new Error('Unexpected Phase 10A migration set');
}

const baseUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/monarque_connect');
const adminUrl = new URL(baseUrl);
adminUrl.pathname = '/postgres';
const suffix = `${process.pid}_${randomUUID().replaceAll('-', '')}`;
const costCategoryMigration = '20261207100000_economic_cost_categories';
const sharedCostAllocationMigration = '20261207110000_economic_shared_cost_allocations';
const connectTariffV2Migration = '20261207130000_publish_connect_tariff_v2';
const connectQuotaActivationMigration = '20261207140000_activate_connect_resource_quotas';
const connectQuotaSeedMigration = '20261207150000_seed_connect_resource_quota_versions';
if (!migrationDirectories.includes(costCategoryMigration)) throw new Error('Economic cost category migration is missing');
if (!migrationDirectories.includes(sharedCostAllocationMigration)) throw new Error('Economic shared cost allocation migration is missing');
if (!migrationDirectories.includes(connectTariffV2Migration)) throw new Error('Connect tariff v2 migration is missing');
if (!migrationDirectories.includes(connectQuotaActivationMigration) || !migrationDirectories.includes(connectQuotaSeedMigration)) throw new Error('Connect quota activation/publication migrations are missing');
const preCostCategoryMigrationDirectories = migrationDirectories.filter((name) => name < costCategoryMigration);
const preConnectTariffV2MigrationDirectories = migrationDirectories.filter((name) => name < connectTariffV2Migration);
const preConnectQuotaSeedMigrationDirectories = migrationDirectories.filter((name) => name <= connectQuotaActivationMigration);
const databaseNames = { empty: `monarque_phase10a_empty_${suffix}`, upgrade: `monarque_phase10a_upgrade_${suffix}`, c1Upgrade: `monarque_c1_upgrade_${suffix}`, c4Upgrade: `monarque_c4_upgrade_${suffix}`, costUpgrade: `monarque_cost_upgrade_${suffix}`, tariffUpgrade: `monarque_tariff_upgrade_${suffix}`, quotaBackfillUpgrade: `monarque_quota_backfill_${suffix}` };
const databaseUrls = Object.fromEntries(Object.entries(databaseNames).map(([key, name]) => {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  return [key, url.toString()];
}));
const tempParent = join(process.cwd(), 'tmp');
await mkdir(tempParent, { recursive: true });
const tempRoot = await mkdtemp(join(tempParent, 'monarque-phase10a-migrations-'));
const tempPrismaRoot = join(tempRoot, 'prisma');
await mkdir(tempPrismaRoot, { recursive: true });
await cp(join(process.cwd(), 'prisma', 'schema.prisma'), join(tempPrismaRoot, 'schema.prisma'));

async function writeMigrationSet(names) {
  const migrationsPath = join(tempPrismaRoot, 'migrations');
  await rm(migrationsPath, { recursive: true, force: true });
  await cp(sourceMigrationsPath, migrationsPath, { recursive: true, filter: (source) => {
    const relative = source.slice(sourceMigrationsPath.length + 1);
    return relative === '' || names.some((name) => relative === name || relative.startsWith(`${name}${sep}`));
  } });
}

async function runNodeCli(script, args, cwd, databaseUrl) {
  await new Promise((resolve, reject) => {
    execFile(process.execPath, [script, ...args], {
      cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      maxBuffer: 10 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      if (error) reject(error);
      else resolve();
    });
  });
}

async function migrate(databaseUrl) {
  const configPath = join(tempRoot, 'prisma.config.ts');
  await writeFile(configPath,
    "import { defineConfig } from 'prisma/config';\nexport default defineConfig({ schema: 'prisma/schema.prisma', migrations: { path: 'prisma/migrations' }, datasource: { url: process.env.DATABASE_URL } });\n",
    'utf8');
  await runNodeCli(join(process.cwd(), 'node_modules', 'prisma', 'build', 'index.js'), ['migrate', 'deploy', '--config', configPath], tempRoot, databaseUrl);
}

async function seed(databaseUrl) {
  await runNodeCli(join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    [join(process.cwd(), 'prisma', 'seed.ts')], process.cwd(), databaseUrl);
}

async function addQuotaAddonSeedCompatibility(databaseUrl) {
  // The pre-C4 upgrade fixture intentionally stops before the economic-policy
  // migrations. The current seed still runs against it to preserve historical
  // fixture behavior, so add only the additive columns/enum required by that seed.
  // These compatibility additions are not recorded in _prisma_migrations.
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    await pool.query('ALTER TYPE "PriceComponentKind" ADD VALUE IF NOT EXISTS \'QUOTA_ADDON\'');
    await pool.query('ALTER TABLE price_components ADD COLUMN IF NOT EXISTS quota_code VARCHAR(80)');
    await pool.query('ALTER TABLE price_components ADD COLUMN IF NOT EXISTS quota_amount BIGINT');
  } finally { await pool.end(); }
}

async function appliedNames(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    return (await pool.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name'))
      .rows.map((row) => row.migration_name);
  } finally { await pool.end(); }
}

async function sourceCounts(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const tables = ['organizations', 'sales_orders', 'invoices', 'payment_records', 'expenses', 'cash_movements', 'inventory_movements', 'projects'];
    const result = {};
    for (const table of tables) result[table] = Number((await pool.query(`SELECT count(*) FROM "${table}"`)).rows[0].count);
    return result;
  } finally { await pool.end(); }
}

async function readConnectLegacyPriceSnapshot(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const prices = await pool.query(`
      SELECT id::text, product_code, plan_code, version, billing_period::text, currency, status::text,
             base_amount_minor::text, welcome_amount_minor::text, annual_discount_amount_minor::text,
             included_establishments, starts_at::text, published_at::text, retired_at::text
      FROM price_versions
      WHERE product_code = 'MONARQUE_CONNECT' AND version = 1
      ORDER BY plan_code, billing_period
    `);
    const components = await pool.query(`
      SELECT component.id::text, price.plan_code, price.billing_period::text, component.code,
             component.kind::text, component.quota_code, component.quota_amount::text,
             component.currency, component.amount_minor::text, component.capacity_units
      FROM price_components component
      JOIN price_versions price ON price.id = component.price_version_id
      WHERE price.product_code = 'MONARQUE_CONNECT' AND price.version = 1
      ORDER BY price.plan_code, price.billing_period, component.code
    `);
    return { prices: prices.rows, components: components.rows };
  } finally { await pool.end(); }
}

async function verifyConnectTariffV2(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  const expectedPrices = [
    ['BUSINESS', 'MONTHLY', '5500', 3], ['BUSINESS', 'YEARLY', '66000', 3],
    ['CONNECT', 'MONTHLY', '0', 1], ['CONNECT', 'YEARLY', '0', 1],
    ['ENTERPRISE', 'MONTHLY', '15000', 5], ['ENTERPRISE', 'YEARLY', '180000', 5],
    ['OPERATIONS', 'MONTHLY', '2500', 1], ['OPERATIONS', 'YEARLY', '30000', 1],
  ];
  try {
    const prices = await pool.query(`
      SELECT plan_code, billing_period::text AS billing_period, currency, status::text AS status,
             base_amount_minor::text AS base_amount_minor, welcome_amount_minor::text AS welcome_amount_minor,
             annual_discount_amount_minor::text AS annual_discount_amount_minor, included_establishments,
             starts_at, published_at, retired_at
      FROM price_versions
      WHERE product_code = 'MONARQUE_CONNECT' AND version = 2
      ORDER BY plan_code, billing_period
    `);
    if (prices.rows.length !== expectedPrices.length) throw new Error(`Connect tariff v2 migration expected ${expectedPrices.length} price rows, found ${prices.rows.length}`);
    for (const [planCode, period, amount, establishments] of expectedPrices) {
      const row = prices.rows.find((item) => item.plan_code === planCode && item.billing_period === period);
      if (!row || row.currency.trim() !== 'USD' || row.status !== 'ACTIVE'
        || row.base_amount_minor !== amount || row.welcome_amount_minor !== amount
        || row.annual_discount_amount_minor !== '0' || row.included_establishments !== establishments
        || row.starts_at.toISOString() !== '2026-12-06T00:00:00.000Z'
        || row.published_at?.toISOString() !== '2026-12-06T00:00:00.000Z' || row.retired_at !== null) {
        throw new Error(`Connect tariff v2 migration produced an unexpected ${planCode}/${period} price row`);
      }
    }
    const components = await pool.query(`
      SELECT price.plan_code, price.billing_period::text AS billing_period, component.kind::text AS kind,
             component.currency, component.amount_minor::text AS amount_minor, component.capacity_units
      FROM price_components component
      JOIN price_versions price ON price.id = component.price_version_id
      WHERE price.product_code = 'MONARQUE_CONNECT' AND price.version = 2
        AND component.code = 'ESTABLISHMENT'
      ORDER BY price.plan_code, price.billing_period
    `);
    if (components.rows.length !== 6) throw new Error(`Connect tariff v2 migration expected six establishment add-ons, found ${components.rows.length}`);
    for (const row of components.rows) {
      const amount = row.billing_period === 'MONTHLY' ? '800' : '9600';
      if (row.kind !== 'ESTABLISHMENT_ADDON' || row.currency.trim() !== 'USD' || row.amount_minor !== amount || row.capacity_units !== 1) {
        throw new Error(`Connect tariff v2 migration produced an unexpected ${row.plan_code}/${row.billing_period} add-on`);
      }
    }
  } finally { await pool.end(); }
}

async function removeV2TariffFixture(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    await pool.query(`DELETE FROM price_components WHERE price_version_id IN (
      SELECT id FROM price_versions WHERE product_code = 'MONARQUE_CONNECT' AND version = 2
    )`);
    await pool.query("DELETE FROM price_versions WHERE product_code = 'MONARQUE_CONNECT' AND version = 2");
  } finally { await pool.end(); }
}

async function insertLegacyOutboxFixture(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  const id = randomUUID();
  try {
    await pool.query(
      `INSERT INTO outbox_events
        (id, event_type, event_version, actor_type, aggregate_type, aggregate_id, correlation_id,
         data_classification, purpose, payload_json, occurred_at)
       VALUES ($1, 'foundation.legacy.recorded', 1, 'SYSTEM', 'LegacyFixture', $2, $3,
         'INTERNAL', 'C6-migration-compatibility', '{}'::jsonb, now())`,
      [id, randomUUID(), randomUUID()],
    );
    return id;
  } finally {
    await pool.end();
  }
}

async function insertLegacyEconomicCostFixture(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  const id = randomUUID();
  const userId = randomUUID();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO users (id, email, normalized_email, password_hash, first_name, last_name, updated_at)
       VALUES ($1, $2, $2, 'migration-proof-only', 'Cost', 'Fixture', now())`,
      [userId, `cost-migration-${userId}@example.invalid`],
    );
    await client.query(
      `INSERT INTO economic_cost_records
        (id, provider_code, source_key_sha256, period_start, period_end, amount, currency,
         allocation_scope, evidence_sha256, evidence_reference, idempotency_key, created_by_user_id)
       VALUES ($1, 'MIGRATION_FIXTURE', $2, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z',
         12.500000, 'USD', 'PLATFORM_OVERHEAD', $3, 'synthetic/migration-cost-category',
         $4, $5)`,
      [id, randomUUID().replaceAll('-', '').padEnd(64, '0'), randomUUID().replaceAll('-', '').padEnd(64, '0'), `migration-fixture-${id}`, userId],
    );
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

async function verifyEconomicCostCategoryUpgrade(databaseUrl, id) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const result = await pool.query(
      'SELECT amount::text, currency, allocation_scope::text, cost_category::text, status::text FROM economic_cost_records WHERE id = $1',
      [id],
    );
    const row = result.rows[0];
    if (!row || row.amount !== '12.500000' || row.currency.trim() !== 'USD'
      || row.allocation_scope !== 'PLATFORM_OVERHEAD' || row.cost_category !== 'UNSPECIFIED'
      || row.status !== 'PENDING_REVIEW') {
      throw new Error('Economic cost category migration changed or failed to classify a pre-existing cost record safely');
    }
  } finally { await pool.end(); }
}

async function verifyEconomicCostAllocationSchema(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const table = await pool.query("SELECT to_regclass('public.economic_cost_allocations') AS name");
    const triggers = await pool.query(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'economic_cost_allocations'::regclass AND NOT tgisinternal ORDER BY tgname`,
    );
    const constraints = await pool.query(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'economic_cost_allocations'::regclass ORDER BY conname`,
    );
    const triggerNames = triggers.rows.map((row) => row.tgname);
    const constraintNames = constraints.rows.map((row) => row.conname);
    if (table.rows[0]?.name !== 'economic_cost_allocations'
      || !triggerNames.includes('economic_cost_allocations_capacity')
      || !triggerNames.includes('economic_cost_allocations_immutable')
      || !constraintNames.includes('economic_cost_allocations_positive_amount_check')
      || !constraintNames.includes('economic_cost_allocations_source_cost_record_id_fkey')
      || !constraintNames.includes('economic_cost_allocations_organization_id_fkey')
      || !constraintNames.includes('economic_cost_allocations_product_code_fkey')) {
      throw new Error('Economic shared cost allocation migration is missing its table, safety triggers or tenant/product constraints');
    }
  } finally { await pool.end(); }
}

async function verifyLegacyOutboxProductScope(databaseUrl, eventId) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const row = await pool.query(
      'SELECT product_code FROM outbox_events WHERE id = $1',
      [eventId],
    );
    const column = await pool.query(
      `SELECT is_nullable FROM information_schema.columns
       WHERE table_name = 'outbox_events' AND column_name = 'product_code'`,
    );
    const foreignKey = await pool.query(
      `SELECT 1 FROM pg_constraint c
       JOIN pg_class source_table ON source_table.oid = c.conrelid
       JOIN pg_class target_table ON target_table.oid = c.confrelid
       WHERE c.conname = 'outbox_events_product_code_fkey' AND c.contype = 'f'
         AND source_table.relname = 'outbox_events' AND target_table.relname = 'product_catalog'`,
    );
    if (row.rows.length !== 1 || row.rows[0].product_code !== null || column.rows[0]?.is_nullable !== 'YES' || foreignKey.rowCount !== 1) {
      throw new Error('C6 Outbox provenance migration altered a legacy event or made the nullable scope mandatory');
    }
  } finally {
    await pool.end();
  }
}

async function verifyConnectCommercialResourceQuotas(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const rows = await pool.query(
      `SELECT pv.plan_code, pv.version, pv.billing_period, pv.status, pv.published_at, q.quota_code, q.unit::text AS unit,
              q.mode::text AS mode, q.period_basis::text AS period_basis, q.limit_value
       FROM plan_versions pv
       JOIN plan_version_quotas q ON q.plan_version_id = pv.id
       WHERE pv.product_code = 'MONARQUE_CONNECT' AND pv.version IN (6, 7, 8, 9)
       ORDER BY pv.plan_code, pv.version, q.quota_code`,
    );
    const expected = {
      CONNECT: { members: 2, establishments: 1, catalog: 25, documents: 0, storage: 50000000, file: 2000000 },
      OPERATIONS: { members: 3, establishments: 1, catalog: 1000, documents: 500, storage: 1000000000, file: 10000000 },
      BUSINESS: { members: 8, establishments: 3, catalog: 10000, documents: 3000, storage: 5000000000, file: 20000000 },
      ENTERPRISE: { members: 20, establishments: 5, catalog: 50000, documents: 15000, storage: 20000000000, file: 50000000 },
    };
    if (rows.rowCount !== 96) throw new Error(`Expected 96 Connect resource quota rows on plan versions 6-9, received ${rows.rowCount}`);
    for (const row of rows.rows) {
      const plan = expected[row.plan_code];
      if (!plan) throw new Error(`Unexpected commercial resource quota plan ${row.plan_code}`);
      const expectedStatus = row.version >= 8 ? 'ACTIVE' : 'DRAFT';
      if (row.status !== expectedStatus) throw new Error(`Connect resource quota plan ${row.plan_code} v${row.version} has status ${row.status}; expected ${expectedStatus}`);
      if ((row.version >= 8 && row.published_at?.toISOString() !== '2026-12-07T00:00:00.000Z') || (row.version < 8 && row.published_at !== null)) {
        throw new Error(`Connect resource quota plan ${row.plan_code} v${row.version} has an unexpected publication timestamp`);
      }
      const isCatalog = row.quota_code === 'MAX_CATALOG_REFERENCES';
      const isDocuments = row.quota_code === 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY';
      const isStorage = row.quota_code === 'MAX_STORAGE_BYTES';
      const isFile = row.quota_code === 'MAX_DOCUMENT_FILE_BYTES';
      const isMembers = row.quota_code === 'MAX_USERS';
      const isEstablishments = row.quota_code === 'MAX_ESTABLISHMENTS';
      if (!isCatalog && !isDocuments && !isStorage && !isFile && !isMembers && !isEstablishments) throw new Error(`Unexpected quota ${row.quota_code} on new Connect plan version`);
      const expectedLimit = BigInt(isCatalog ? plan.catalog : isDocuments ? plan.documents : isStorage ? plan.storage : isFile ? plan.file : isMembers ? plan.members : plan.establishments);
      if (BigInt(row.limit_value) !== expectedLimit) throw new Error(`Incorrect ${row.quota_code} limit on ${row.plan_code} v${row.version}`);
      if ((isCatalog || isDocuments || isMembers || isEstablishments) && row.unit !== 'COUNT') throw new Error(`Incorrect unit for ${row.quota_code} on ${row.plan_code} v${row.version}`);
      if ((isStorage || isFile) && row.unit !== 'BYTES') throw new Error(`Incorrect byte unit for ${row.quota_code} on ${row.plan_code} v${row.version}`);
      if ((isCatalog || isMembers || isEstablishments) && row.mode !== 'CAPACITY') throw new Error(`Capacity quota ${row.quota_code} on ${row.plan_code} v${row.version} has the wrong mode`);
      if (isDocuments && (row.mode !== 'PERIODIC' || row.period_basis !== 'UTC_CALENDAR_MONTH')) throw new Error(`Document quota on ${row.plan_code} v${row.version} is not a UTC calendar-month quota`);
      // Capacity usage is keyed as CURRENT by QuotaService; the schema requires
      // period_basis even though capacity counters do not reset by that basis.
      if ((isStorage || isFile) && row.mode !== 'CAPACITY') throw new Error(`Storage quota on ${row.plan_code} v${row.version} is not a non-resetting capacity quota`);
    }
    const fullVersions = await pool.query(
      `SELECT pv.plan_code, pv.version, pv.billing_period, pv.status, pv.published_at, q.quota_code
       FROM plan_versions pv JOIN plan_version_quotas q ON q.plan_version_id = pv.id
       WHERE pv.product_code = 'MONARQUE_CONNECT' AND pv.version IN (8, 9)`,
    );
    if (fullVersions.rowCount !== 48 || fullVersions.rows.some((row) => row.status !== 'ACTIVE' || row.published_at?.toISOString() !== '2026-12-07T00:00:00.000Z')) throw new Error('Complete Connect plan versions 8/9 must contain 6 published quotas per plan/period');
  } finally { await pool.end(); }
}

async function removeConnectResourceQuotaVersionsFixture(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const referenced = await pool.query(
      `SELECT COUNT(*)::int AS count FROM subscriptions s JOIN plan_versions p
       ON p.id = s.plan_version_id AND p.product_code = s.product_code
       WHERE p.product_code = 'MONARQUE_CONNECT' AND p.version IN (8, 9)`,
    );
    if (referenced.rows[0].count !== 0) throw new Error('Quota migration fixture unexpectedly has subscriptions pinned to v8/v9');
    await pool.query('ALTER TABLE plan_version_modules DISABLE TRIGGER plan_version_modules_immutable_trigger');
    await pool.query('ALTER TABLE plan_version_quotas DISABLE TRIGGER plan_version_quotas_immutable_trigger');
    await pool.query('ALTER TABLE plan_versions DISABLE TRIGGER plan_versions_immutable_trigger');
    await pool.query(
      `DELETE FROM plan_versions WHERE product_code = 'MONARQUE_CONNECT'
       AND ((version = 8 AND billing_period = 'MONTHLY') OR (version = 9 AND billing_period = 'YEARLY'))`,
    );
    await pool.query('ALTER TABLE plan_versions ENABLE TRIGGER plan_versions_immutable_trigger');
    await pool.query('ALTER TABLE plan_version_quotas ENABLE TRIGGER plan_version_quotas_immutable_trigger');
    await pool.query('ALTER TABLE plan_version_modules ENABLE TRIGGER plan_version_modules_immutable_trigger');
    const remaining = await pool.query(
      `SELECT COUNT(*)::int AS count FROM plan_versions WHERE product_code = 'MONARQUE_CONNECT' AND version IN (8, 9)`,
    );
    if (remaining.rows[0].count !== 0) throw new Error('Quota migration fixture did not remove all candidate versions');
  } finally { await pool.end(); }
}

async function verifyDraftQuotaAddonCatalog(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const versions = await pool.query("SELECT plan_code, billing_period, status, base_amount_minor, welcome_amount_minor, annual_discount_amount_minor FROM price_versions WHERE version = 3");
    if (versions.rowCount !== 8 || versions.rows.some((row) => row.status !== 'DRAFT' || row.base_amount_minor !== row.welcome_amount_minor || row.annual_discount_amount_minor !== '0')) {
      throw new Error('Economic add-on catalog v3 must be complete, draft-only, and discount-free');
    }
    const components = await pool.query(
      `SELECT pv.plan_code, pv.billing_period, pc.code, pc.kind::text AS kind, pc.quota_code, pc.quota_amount, pc.amount_minor
       FROM price_versions pv JOIN price_components pc ON pc.price_version_id = pv.id
       WHERE pv.version = 3 ORDER BY pv.plan_code, pv.billing_period, pc.code`,
    );
    if (components.rowCount !== 30) throw new Error(`Expected 30 quota-backed add-on draft rows, received ${components.rowCount}`);
    const expected = new Map([
      ['MEMBER', ['MAX_USERS', 1n, 300n]],
      ['ESTABLISHMENT', ['MAX_ESTABLISHMENTS', 1n, 800n]],
      ['STORAGE_5GB', ['MAX_STORAGE_BYTES', 5_000_000_000n, 500n]],
      ['COMMERCIAL_DOCUMENTS_1000', ['MAX_COMMERCIAL_DOCUMENTS_MONTHLY', 1_000n, 300n]],
      ['CATALOG_REFERENCES_10000', ['MAX_CATALOG_REFERENCES', 10_000n, 500n]],
    ]);
    for (const row of components.rows) {
      const item = expected.get(row.code);
      const factor = row.billing_period === 'YEARLY' ? 12n : 1n;
      if (!item || row.plan_code === 'CONNECT' || row.kind !== 'QUOTA_ADDON' || row.quota_code !== item[0] || BigInt(row.quota_amount) !== item[1] || BigInt(row.amount_minor) !== item[2] * factor) {
        throw new Error(`Invalid draft quota add-on mapping for ${row.plan_code}/${row.billing_period}/${row.code}`);
      }
    }
    const columns = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'price_components'");
    const present = new Set(columns.rows.map((row) => row.column_name));
    if (!present.has('quota_code') || !present.has('quota_amount')) throw new Error('Price component quota mapping columns are missing');
  } finally { await pool.end(); }
}

async function insertLegacyLedgerFixture(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  const ids = {
    user: 'c4000000-0000-4000-8000-000000000001',
    organization: 'c4000000-0000-4000-8000-000000000002',
    establishment: 'c4000000-0000-4000-8000-000000000003',
    item: 'c4000000-0000-4000-8000-000000000004',
    warehouse: 'c4000000-0000-4000-8000-000000000005',
    cashAccount: 'c4000000-0000-4000-8000-000000000006',
    salesOrder: 'c4000000-0000-4000-8000-000000000007',
    invoice: 'c4000000-0000-4000-8000-000000000008',
    payment: 'c4000000-0000-4000-8000-000000000009',
    cashMovement: 'c4000000-0000-4000-8000-000000000010',
    inventoryMovement: 'c4000000-0000-4000-8000-000000000011',
  };
  try {
    await client.query('BEGIN');
    const businessType = await client.query('SELECT code FROM business_types ORDER BY code LIMIT 1');
    if (!businessType.rows[0]) throw new Error('No business type seeded for C4 legacy-ledger migration fixture');
    await client.query(
      `INSERT INTO users (id, email, normalized_email, password_hash, first_name, last_name, updated_at)
       VALUES ($1, $2, $2, 'migration-proof-only', 'C4', 'Fixture', now())`,
      [ids.user, `c4-migration-${ids.user}@example.invalid`],
    );
    await client.query(
      `INSERT INTO organizations (id, business_type_code, name, handle, default_currency, updated_at)
       VALUES ($1, $2, 'C4 migration fixture', $3, 'USD', now())`,
      [ids.organization, businessType.rows[0].code, `c4-migration-${ids.organization}`],
    );
    await client.query(
      `INSERT INTO establishments (id, organization_id, code, name, type, is_primary, updated_at)
       VALUES ($1, $2, 'HQ', 'Head office', 'HEAD_OFFICE', true, now())`,
      [ids.establishment, ids.organization],
    );
    await client.query(
      `INSERT INTO items (id, organization_id, type, name, unit, reference_price, currency, updated_at)
       VALUES ($1, $2, 'PRODUCT', 'C4 fixture item', 'EA', 1, 'USD', now())`,
      [ids.item, ids.organization],
    );
    await client.query(
      `INSERT INTO warehouses (id, organization_id, establishment_id, code, name, updated_at)
       VALUES ($1, $2, $3, 'C4-MIGRATION', 'C4 migration warehouse', now())`,
      [ids.warehouse, ids.organization, ids.establishment],
    );
    await client.query(
      `INSERT INTO cash_accounts (id, organization_id, establishment_id, code, name, currency, created_by_user_id, updated_at)
       VALUES ($1, $2, $3, 'C4-MIGRATION', 'C4 migration cash account', 'USD', $4, now())`,
      [ids.cashAccount, ids.organization, ids.establishment, ids.user],
    );
    await client.query(
      `INSERT INTO sales_orders (id, organization_id, establishment_id, number, currency, total_net, total_tax, total_gross, updated_at)
       VALUES ($1, $2, $3, 'C4-MIGRATION-SO', 'USD', 1, 0, 1, now())`,
      [ids.salesOrder, ids.organization, ids.establishment],
    );
    await client.query(
      `INSERT INTO invoices (id, organization_id, establishment_id, number, source_order_id, currency, total_net, total_tax, total_gross, updated_at)
       VALUES ($1, $2, $3, 'C4-MIGRATION-INV', $4, 'USD', 1, 0, 1, now())`,
      [ids.invoice, ids.organization, ids.establishment, ids.salesOrder],
    );
    await client.query(
      `INSERT INTO payment_records (id, organization_id, establishment_id, invoice_id, amount, currency, method_code)
       VALUES ($1, $2, $3, $4, 1, 'USD', 'CASH')`,
      [ids.payment, ids.organization, ids.establishment, ids.invoice],
    );
    await client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, direction, amount, currency, occurred_at, reason, source_type, source_id, created_by_user_id)
       VALUES ($1, $2, $3, $4, 'IN', 1, 'USD', now(), 'C4 migration fixture', 'PAYMENT_RECORD', $5, $6)`,
      [ids.cashMovement, ids.organization, ids.establishment, ids.cashAccount, ids.payment, ids.user],
    );
    await client.query(
      `INSERT INTO inventory_movements (id, organization_id, establishment_id, warehouse_id, item_id, movement_type, source_type, quantity_delta, occurred_at, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, 'RECEIPT_IN', 'MANUAL', 1, now(), $6)`,
      [ids.inventoryMovement, ids.organization, ids.establishment, ids.warehouse, ids.item, ids.user],
    );
    await client.query('COMMIT');

    return ids;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

async function verifyLegacyLedgerProductProvenance(databaseUrl, ids) {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  try {
    for (const [table, id] of [
      ['sales_orders', ids.salesOrder], ['invoices', ids.invoice], ['payment_records', ids.payment],
      ['cash_movements', ids.cashMovement], ['inventory_movements', ids.inventoryMovement],
    ]) {
      const result = await client.query(`SELECT product_code FROM "${table}" WHERE id = $1`, [id]);
      if (result.rows[0]?.product_code !== 'MONARQUE_CONNECT') {
        throw new Error(`C4 migration did not backfill ${table} row ${id} to MONARQUE_CONNECT`);
      }
    }
    for (const [constraint, table, sql, params] of [
      ['invoice/source-order product scope', 'invoices', 'UPDATE invoices SET product_code = $1 WHERE id = $2', ['ZAMUREK', ids.invoice]],
      ['payment/invoice product scope', 'payment_records', 'UPDATE payment_records SET product_code = $1 WHERE id = $2', ['ZAMUREK', ids.payment]],
      [
        'unknown product rejection',
        'cash_movements',
        `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, direction, amount, currency, occurred_at, reason, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, 'IN', 1, 'USD', now(), 'C4 invalid product FK proof', $6)`,
        ['c4000000-0000-4000-8000-000000000013', ids.organization, ids.establishment, ids.cashAccount, 'UNKNOWN_C4_PRODUCT', ids.user],
      ],
    ]) {
      await client.query('BEGIN');
      let rejected = false;
      try { await client.query(sql, params); }
      catch (error) {
        rejected = error.code === '23503';
        if (!rejected) throw error;
      } finally { await client.query('ROLLBACK'); }
      if (!rejected) throw new Error(`C4 database did not reject ${constraint} on ${table}`);
    }
    const compatibilityOrderId = 'c4000000-0000-4000-8000-000000000012';
    await client.query(
      `INSERT INTO sales_orders (id, organization_id, establishment_id, number, currency, total_net, total_tax, total_gross, updated_at)
       SELECT $1, organizations.id, establishments.id, 'C4-MIGRATION-LEGACY-DEFAULT', 'USD', 1, 0, 1, now()
       FROM organizations JOIN establishments ON establishments.organization_id = organizations.id
       WHERE organizations.id = $2 AND establishments.id = $3`,
      [compatibilityOrderId, ids.organization, ids.establishment],
    );
    const compatibilityOrder = await client.query('SELECT product_code FROM sales_orders WHERE id = $1', [compatibilityOrderId]);
    if (compatibilityOrder.rows[0]?.product_code !== 'MONARQUE_CONNECT') {
      throw new Error('Legacy database writer without product_code did not retain the MONARQUE_CONNECT compatibility default');
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function verifyCashSessionSchema(databaseUrl, ids) {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  const extra = {
    user: 'c4000000-0000-4000-8000-000000000021',
    user2: 'c4000000-0000-4000-8000-000000000022',
    account: 'c4000000-0000-4000-8000-000000000023',
    terminal: 'c4000000-0000-4000-8000-000000000024',
    terminal2: 'c4000000-0000-4000-8000-000000000025',
    zamurekTerminal: 'c4000000-0000-4000-8000-000000000026',
    session: 'c4000000-0000-4000-8000-000000000027',
    movement: 'c4000000-0000-4000-8000-000000000028',
    offer: 'c4000000-0000-4000-8000-000000000041',
    price: 'c4000000-0000-4000-8000-000000000042',
    policy: 'c4000000-0000-4000-8000-000000000043',
    quote: 'c4000000-0000-4000-8000-000000000044',
    sale: 'c4000000-0000-4000-8000-000000000047',
    saleLine: 'c4000000-0000-4000-8000-000000000048',
    tender: 'c4000000-0000-4000-8000-000000000049',
    posCashMovement: 'c4000000-0000-4000-8000-000000000050',
    posInventoryMovement: 'c4000000-0000-4000-8000-000000000051',
    otherOrganization: 'c4000000-0000-4000-8000-000000000052',
    otherEstablishment: 'c4000000-0000-4000-8000-000000000053',
    posSalesOrder: 'c4000000-0000-4000-8000-000000000070',
    posInvoice: 'c4000000-0000-4000-8000-000000000071',
    posPayment: 'c4000000-0000-4000-8000-000000000072',
    posOrderLine: 'c4000000-0000-4000-8000-000000000073',
    posInvoiceLine: 'c4000000-0000-4000-8000-000000000074',
    posSalesOrder2: 'c4000000-0000-4000-8000-000000000080',
    posInvoice2: 'c4000000-0000-4000-8000-000000000081',
    posPayment2: 'c4000000-0000-4000-8000-000000000082',
    sale2: 'c4000000-0000-4000-8000-000000000083',
  };
  const insertSession = async ({ id, terminalId, cashAccountId, operatorUserId, productCode = 'MONARQUE_CONNECT', currency = 'USD', establishmentId = ids.establishment, status = 'OPEN', closingValues = null }) => {
    const values = closingValues ?? [null, null, null, null, null];
    return client.query(
      `INSERT INTO cash_sessions (id, organization_id, establishment_id, product_code, terminal_id, cash_account_id, operator_user_id, currency, opening_count, opened_at, status, expected_closing_amount, counted_closing_amount, closing_variance, closed_at, closed_by_user_id, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, now(), $9, $10, $11, $12, $13, $14, now())`,
      [id, ids.organization, establishmentId, productCode, terminalId, cashAccountId, operatorUserId, currency, status, ...values],
    );
  };
  const expectRejected = async (label, expectedCode, operation) => {
    await client.query('BEGIN');
    let rejected = false;
    try { await operation(); }
    catch (error) {
      rejected = error.code === expectedCode;
      if (!rejected) throw error;
    } finally { await client.query('ROLLBACK'); }
    if (!rejected) throw new Error(`C4.2b database did not reject ${label} with ${expectedCode}`);
  };

  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO users (id, email, normalized_email, password_hash, first_name, last_name, updated_at)
       VALUES ($1, $2, $2, 'migration-proof-only', 'C4', 'Operator Two', now()),
              ($3, $4, $4, 'migration-proof-only', 'C4', 'Operator Three', now())`,
      [extra.user, `c4-migration-${extra.user}@example.invalid`, extra.user2, `c4-migration-${extra.user2}@example.invalid`],
    );
    await client.query(
      `INSERT INTO cash_accounts (id, organization_id, establishment_id, code, name, currency, created_by_user_id, updated_at)
       VALUES ($1, $2, $3, 'C4-MIGRATION-SECOND', 'C4 second drawer', 'USD', $4, now())`,
      [extra.account, ids.organization, ids.establishment, ids.user],
    );
    await client.query(
      `INSERT INTO pos_terminals (id, organization_id, establishment_id, product_code, code, display_name, created_by_user_id, updated_at)
       VALUES ($1, $2, $3, 'MONARQUE_CONNECT', 'C4-TERMINAL-1', 'C4 terminal one', $4, now()),
              ($5, $2, $3, 'MONARQUE_CONNECT', 'C4-TERMINAL-2', 'C4 terminal two', $4, now()),
              ($6, $2, $3, 'ZAMUREK', 'C4-TERMINAL-Z', 'C4 ZAMUREK terminal', $4, now())`,
      [extra.terminal, ids.organization, ids.establishment, ids.user, extra.terminal2, extra.zamurekTerminal],
    );
    await insertSession({ id: extra.session, terminalId: extra.terminal, cashAccountId: ids.cashAccount, operatorUserId: ids.user });
    await client.query('COMMIT');

    // A valid POS graph must be insertable before checking that PostgreSQL
    // rejects cross-product, cross-tenant, duplicate and inconsistent links.
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO commercial_offers (id, organization_id, product_code, item_id, sell_unit_code, display_name, updated_at)
       VALUES ($1, $2, 'MONARQUE_CONNECT', $3, 'EA', 'C4 schema proof offer', now())`,
      [extra.offer, ids.organization, ids.item],
    );
    await client.query(
      `INSERT INTO pricing_policy_versions (id, organization_id, product_code, code, version, effective_from, rounding_mode, calculation_scale, max_fx_age_seconds, allowed_currencies, created_by_user_id, command_payload_hash)
       VALUES ($1, $2, 'MONARQUE_CONNECT', 'C4_SCHEMA_PROOF', 1, now() - interval '1 day', 'HALF_UP', 18, 3600, ARRAY['USD'], $3, repeat('a', 64))`,
      [extra.policy, ids.organization, ids.user],
    );
    await client.query(
      `INSERT INTO commercial_price_versions (id, organization_id, product_code, offer_id, version, currency_code, amount, price_unit_code, effective_from, published_by_user_id, command_payload_hash)
       VALUES ($1, $2, 'MONARQUE_CONNECT', $3, 1, 'USD', 1, 'EA', now() - interval '1 day', $4, repeat('b', 64))`,
      [extra.price, ids.organization, extra.offer, ids.user],
    );
    await client.query(
      `INSERT INTO pricing_quotes (id, organization_id, product_code, establishment_id, offer_id, item_id, price_version_id, pricing_policy_version_id, actor_user_id, idempotency_key, input_hash, valuation_at, expires_at, calculation_version, snapshot_json)
       VALUES ($1, $2, 'MONARQUE_CONNECT', $3, $4, $5, $6, $7, $8, 'C4-SCHEMA-PROOF', repeat('c', 64), now(), now() + interval '15 minutes', 'c3-v1', '{}'::jsonb)`,
      [extra.quote, ids.organization, ids.establishment, extra.offer, ids.item, extra.price, extra.policy, ids.user],
    );
    await client.query(
      `INSERT INTO sales_orders (id, organization_id, establishment_id, number, currency, total_net, total_tax, total_gross, updated_at)
       VALUES ($1, $2, $3, 'C4-POS-SCHEMA-SO', 'USD', 1, 0, 1, now())`,
      [extra.posSalesOrder, ids.organization, ids.establishment],
    );
    await client.query(
      `INSERT INTO invoices (id, organization_id, establishment_id, number, source_order_id, currency, total_net, total_tax, total_gross, updated_at)
       VALUES ($1, $2, $3, 'C4-POS-SCHEMA-INV', $4, 'USD', 1, 0, 1, now())`,
      [extra.posInvoice, ids.organization, ids.establishment, extra.posSalesOrder],
    );
    await client.query(
      `INSERT INTO sales_order_lines (id, organization_id, sales_order_id, line_index, item_id, item_name_snapshot, unit_snapshot, quantity, unit_price, discount_amount, tax_mode, tax_rate, net_amount, tax_amount, gross_amount)
       VALUES ($1, $2, $3, 1, $4, 'C4 proof item', 'EA', 1, 1, 0, 'NOT_APPLICABLE', 0, 1, 0, 1)`,
      [extra.posOrderLine, ids.organization, extra.posSalesOrder, ids.item],
    );
    await client.query(
      `INSERT INTO invoice_lines (id, organization_id, invoice_id, line_index, item_id, item_name_snapshot, unit_snapshot, quantity, unit_price, discount_amount, tax_mode, tax_rate, net_amount, tax_amount, gross_amount)
       VALUES ($1, $2, $3, 1, $4, 'C4 proof item', 'EA', 1, 1, 0, 'NOT_APPLICABLE', 0, 1, 0, 1)`,
      [extra.posInvoiceLine, ids.organization, extra.posInvoice, ids.item],
    );
    await client.query(
      `INSERT INTO payment_records (id, organization_id, establishment_id, invoice_id, amount, currency, method_code)
       VALUES ($1, $2, $3, $4, 1, 'USD', 'CASH')`,
      [extra.posPayment, ids.organization, ids.establishment, extra.posInvoice],
    );
    await client.query(
      `INSERT INTO pos_sales (id, organization_id, establishment_id, product_code, terminal_id, cash_session_id, created_by_user_id, sales_order_id, invoice_id, payment_record_id, currency, amount_tendered, amount_applied, change_due, idempotency_key, input_hash, confirmed_at)
       VALUES ($1, $2, $3, 'MONARQUE_CONNECT', $4, $5, $6, $7, $8, $9, 'USD', 1, 1, 0, 'C4-SCHEMA-PROOF', repeat('d', 64), now())`,
      [extra.sale, ids.organization, ids.establishment, extra.terminal, extra.session, ids.user, extra.posSalesOrder, extra.posInvoice, extra.posPayment],
    );
    await client.query(
      `INSERT INTO pos_sale_lines (id, organization_id, product_code, pos_sale_id, sales_order_id, invoice_id, line_index, pricing_quote_id, sales_order_line_id, invoice_line_id)
       VALUES ($1, $2, 'MONARQUE_CONNECT', $3, $4, $5, 1, $6, $7, $8)`,
      [extra.saleLine, ids.organization, extra.sale, extra.posSalesOrder, extra.posInvoice, extra.quote, extra.posOrderLine, extra.posInvoiceLine],
    );
    await client.query(
      `INSERT INTO pos_sale_tenders (id, organization_id, product_code, pos_sale_id, method, currency, amount_tendered, amount_applied, change_due)
       VALUES ($1, $2, 'MONARQUE_CONNECT', $3, 'CASH', 'USD', 1, 1, 0)`,
      [extra.tender, ids.organization, extra.sale],
    );
    await client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, pos_sale_id, direction, amount, currency, occurred_at, reason, source_type, source_id, created_by_user_id)
       VALUES ($1, $2, $3, $4, 'MONARQUE_CONNECT', $5, $6, 'IN', 1, 'USD', now(), 'C4 POS schema proof', 'PAYMENT_RECORD', $7, $8)`,
      [extra.posCashMovement, ids.organization, ids.establishment, ids.cashAccount, extra.session, extra.sale, extra.posPayment, ids.user],
    );
    await client.query(
      `INSERT INTO inventory_movements (id, organization_id, establishment_id, warehouse_id, product_code, pos_sale_line_id, item_id, movement_type, source_type, quantity_delta, occurred_at, created_by_user_id)
       VALUES ($1, $2, $3, $4, 'MONARQUE_CONNECT', $5, $6, 'SALE_OUT', 'SALE', -1, now(), $7)`,
      [extra.posInventoryMovement, ids.organization, ids.establishment, ids.warehouse, extra.saleLine, ids.item, ids.user],
    );
    await client.query(
      `INSERT INTO sales_orders (id, organization_id, establishment_id, number, currency, total_net, total_tax, total_gross, updated_at)
       VALUES ($1, $2, $3, 'C4-POS-SCHEMA-SO-2', 'USD', 1, 0, 1, now())`,
      [extra.posSalesOrder2, ids.organization, ids.establishment],
    );
    await client.query(
      `INSERT INTO invoices (id, organization_id, establishment_id, number, source_order_id, currency, total_net, total_tax, total_gross, updated_at)
       VALUES ($1, $2, $3, 'C4-POS-SCHEMA-INV-2', $4, 'USD', 1, 0, 1, now())`,
      [extra.posInvoice2, ids.organization, ids.establishment, extra.posSalesOrder2],
    );
    await client.query(
      `INSERT INTO payment_records (id, organization_id, establishment_id, invoice_id, amount, currency, method_code)
       VALUES ($1, $2, $3, $4, 1, 'USD', 'CASH')`,
      [extra.posPayment2, ids.organization, ids.establishment, extra.posInvoice2],
    );
    await client.query(
      `INSERT INTO pos_sales (id, organization_id, establishment_id, product_code, terminal_id, cash_session_id, created_by_user_id, sales_order_id, invoice_id, payment_record_id, currency, amount_tendered, amount_applied, change_due, idempotency_key, input_hash, confirmed_at)
       VALUES ($1, $2, $3, 'MONARQUE_CONNECT', $4, $5, $6, $7, $8, $9, 'USD', 1, 1, 0, 'C4-SCHEMA-PROOF-2', repeat('1', 64), now())`,
      [extra.sale2, ids.organization, ids.establishment, extra.terminal, extra.session, ids.user, extra.posSalesOrder2, extra.posInvoice2, extra.posPayment2],
    );
    const businessType = await client.query('SELECT code FROM business_types ORDER BY code LIMIT 1');
    await client.query(
      `INSERT INTO organizations (id, business_type_code, name, handle, default_currency, updated_at)
       VALUES ($1, $2, 'C4 second tenant proof', $3, 'USD', now())`,
      [extra.otherOrganization, businessType.rows[0].code, `c4-pos-${extra.otherOrganization}`],
    );
    await client.query('COMMIT');

    await expectRejected('POS sale with inconsistent tender/change arithmetic', '23514', () => client.query(
      `INSERT INTO pos_sales (id, organization_id, establishment_id, product_code, terminal_id, cash_session_id, created_by_user_id, sales_order_id, invoice_id, payment_record_id, currency, amount_tendered, amount_applied, change_due, idempotency_key, input_hash, confirmed_at)
       VALUES ('c4000000-0000-4000-8000-000000000054', $1, $2, 'MONARQUE_CONNECT', $3, $4, $5, $6, $7, $8, 'USD', 1, 1, 1, 'INVALID-AMOUNTS', repeat('e', 64), now())`,
      [ids.organization, ids.establishment, extra.terminal, extra.session, ids.user, ids.salesOrder, ids.invoice, ids.payment],
    ));
    await expectRejected('POS applied amount differs from canonical payment', '23514', () => client.query(
      `INSERT INTO pos_sales (id, organization_id, establishment_id, product_code, terminal_id, cash_session_id, created_by_user_id, sales_order_id, invoice_id, payment_record_id, currency, amount_tendered, amount_applied, change_due, idempotency_key, input_hash, confirmed_at)
       VALUES ('c4000000-0000-4000-8000-000000000060', $1, $2, 'MONARQUE_CONNECT', $3, $4, $5, $6, $7, $8, 'USD', 0.5, 0.5, 0, 'PAYMENT-AMOUNT-MISMATCH', repeat('f', 64), now())`,
      [ids.organization, ids.establishment, extra.terminal, extra.session, ids.user, ids.salesOrder, ids.invoice, ids.payment],
    ));
    await expectRejected('POS line inserted for another tenant', '23503', () => client.query(
      `INSERT INTO pos_sale_lines (id, organization_id, product_code, pos_sale_id, sales_order_id, invoice_id, line_index, pricing_quote_id, sales_order_line_id, invoice_line_id)
       VALUES ('c4000000-0000-4000-8000-000000000076', $1, 'MONARQUE_CONNECT', $2, $3, $4, 2, $5, $6, $7)`,
      [extra.otherOrganization, extra.sale, extra.posSalesOrder, extra.posInvoice, extra.quote, extra.posOrderLine, extra.posInvoiceLine],
    ));
    await expectRejected('POS line inserted for another product', '23503', () => client.query(
      `INSERT INTO pos_sale_lines (id, organization_id, product_code, pos_sale_id, sales_order_id, invoice_id, line_index, pricing_quote_id, sales_order_line_id, invoice_line_id)
       VALUES ('c4000000-0000-4000-8000-000000000077', $1, 'ZAMUREK', $2, $3, $4, 2, $5, $6, $7)`,
      [ids.organization, extra.sale, extra.posSalesOrder, extra.posInvoice, extra.quote, 'c4000000-0000-4000-8000-000000000078', 'c4000000-0000-4000-8000-000000000079'],
    ));
    await expectRejected('duplicate POS tender', '23505', () => client.query(
      `INSERT INTO pos_sale_tenders (id, organization_id, product_code, pos_sale_id, method, currency, amount_tendered, amount_applied, change_due)
       VALUES ('c4000000-0000-4000-8000-000000000057', $1, 'MONARQUE_CONNECT', $2, 'CASH', 'USD', 1, 1, 0)`,
      [ids.organization, extra.sale],
    ));
    await expectRejected('POS tender amounts differ from confirmed sale', '23514', () => client.query(
      `INSERT INTO pos_sale_tenders (id, organization_id, product_code, pos_sale_id, method, currency, amount_tendered, amount_applied, change_due)
       VALUES ('c4000000-0000-4000-8000-000000000064', $1, 'MONARQUE_CONNECT', $2, 'CASH', 'USD', 2, 1, 1)`,
      [ids.organization, extra.sale],
    ));
    await expectRejected('cash movement inserted with a different session', '23503', () => client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, pos_sale_id, direction, amount, currency, occurred_at, reason, source_type, source_id, created_by_user_id)
       VALUES ('c4000000-0000-4000-8000-000000000084', $1, $2, $3, 'MONARQUE_CONNECT', 'c4000000-0000-4000-8000-000000000065', $4, 'IN', 1, 'USD', now(), 'invalid C4 session proof', 'PAYMENT_RECORD', $5, $6)`,
      [ids.organization, ids.establishment, ids.cashAccount, extra.sale2, extra.posPayment2, ids.user],
    ));
    await expectRejected('POS cash movement amount differs from net applied amount', '23514', () => client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, pos_sale_id, direction, amount, currency, occurred_at, reason, source_type, source_id, created_by_user_id)
       VALUES ('c4000000-0000-4000-8000-000000000085', $1, $2, $3, 'MONARQUE_CONNECT', $4, $5, 'IN', 2, 'USD', now(), 'invalid C4 net amount proof', 'PAYMENT_RECORD', $6, $7)`,
      [ids.organization, ids.establishment, ids.cashAccount, extra.session, extra.sale2, extra.posPayment2, ids.user],
    ));
    await expectRejected('POS cash movement source differs from canonical payment', '23503', () => client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, pos_sale_id, direction, amount, currency, occurred_at, reason, source_type, source_id, created_by_user_id)
       VALUES ('c4000000-0000-4000-8000-000000000086', $1, $2, $3, 'MONARQUE_CONNECT', $4, $5, 'IN', 1, 'USD', now(), 'invalid C4 source proof', 'PAYMENT_RECORD', 'c4000000-0000-4000-8000-000000000063', $6)`,
      [ids.organization, ids.establishment, ids.cashAccount, extra.session, extra.sale2, ids.user],
    ));
    await expectRejected('inventory movement inserted against another product line', '23503', () => client.query(
      `INSERT INTO inventory_movements (id, organization_id, establishment_id, warehouse_id, product_code, pos_sale_line_id, item_id, movement_type, source_type, quantity_delta, occurred_at, created_by_user_id)
       VALUES ('c4000000-0000-4000-8000-000000000075', $1, $2, $3, 'ZAMUREK', $4, $5, 'SALE_OUT', 'SALE', -1, now(), $6)`,
      [ids.organization, ids.establishment, ids.warehouse, extra.saleLine, ids.item, ids.user],
    ));

    await expectRejected('second open session for the same physical account', '23505', () => insertSession({
      id: 'c4000000-0000-4000-8000-000000000031', terminalId: extra.terminal2, cashAccountId: ids.cashAccount, operatorUserId: extra.user,
    }));
    await expectRejected('second open session for the same terminal', '23505', () => insertSession({
      id: 'c4000000-0000-4000-8000-000000000032', terminalId: extra.terminal, cashAccountId: extra.account, operatorUserId: extra.user,
    }));
    await expectRejected('second open session for the same operator', '23505', () => insertSession({
      id: 'c4000000-0000-4000-8000-000000000033', terminalId: extra.terminal2, cashAccountId: extra.account, operatorUserId: ids.user,
    }));
    await expectRejected('session product/terminal mismatch', '23503', () => insertSession({
      id: 'c4000000-0000-4000-8000-000000000034', terminalId: extra.zamurekTerminal, cashAccountId: extra.account, operatorUserId: extra.user2,
    }));
    await expectRejected('session currency/account mismatch', '23503', () => insertSession({
      id: 'c4000000-0000-4000-8000-000000000035', terminalId: extra.terminal2, cashAccountId: extra.account, operatorUserId: extra.user, currency: 'EUR',
    }));
    await expectRejected('closed session without close evidence', '23514', () => insertSession({
      id: 'c4000000-0000-4000-8000-000000000036', terminalId: extra.terminal2, cashAccountId: extra.account, operatorUserId: extra.user, status: 'CLOSED',
    }));
    await expectRejected('inconsistent closing variance', '23514', () => insertSession({
      id: 'c4000000-0000-4000-8000-000000000037', terminalId: extra.terminal2, cashAccountId: extra.account, operatorUserId: extra.user,
      status: 'CLOSED', closingValues: ['100', '90', '2', new Date(), extra.user],
    }));

    await client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, direction, amount, currency, occurred_at, reason, created_by_user_id)
       VALUES ($1, $2, $3, $4, 'MONARQUE_CONNECT', $5, 'IN', 1, 'USD', now(), 'C4.2b session link proof', $6)`,
      [extra.movement, ids.organization, ids.establishment, ids.cashAccount, extra.session, ids.user],
    );
    await expectRejected('cash movement session from a different product', '23503', () => client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, direction, amount, currency, occurred_at, reason, created_by_user_id)
       VALUES ('c4000000-0000-4000-8000-000000000038', $1, $2, $3, 'ZAMUREK', $4, 'IN', 1, 'USD', now(), 'invalid C4.2b scope proof', $5)`,
      [ids.organization, ids.establishment, extra.account, extra.session, ids.user],
    ));
    await expectRejected('cash movement session attached to another drawer', '23503', () => client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, direction, amount, currency, occurred_at, reason, created_by_user_id)
       VALUES ('c4000000-0000-4000-8000-000000000039', $1, $2, $3, 'MONARQUE_CONNECT', $4, 'IN', 1, 'USD', now(), 'invalid C4.2b account proof', $5)`,
      [ids.organization, ids.establishment, extra.account, extra.session, ids.user],
    ));
    await expectRejected('cash movement currency differs from the session', '23503', () => client.query(
      `INSERT INTO cash_movements (id, organization_id, establishment_id, cash_account_id, product_code, cash_session_id, direction, amount, currency, occurred_at, reason, created_by_user_id)
       VALUES ('c4000000-0000-4000-8000-000000000040', $1, $2, $3, 'MONARQUE_CONNECT', $4, 'IN', 1, 'EUR', now(), 'invalid C4.2b currency proof', $5)`,
      [ids.organization, ids.establishment, ids.cashAccount, extra.session, ids.user],
    ));
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

async function structuralProof(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const expectedTables = [
      'metric_snapshots', 'insight_alerts', 'external_identities', 'external_identity_link_challenges',
      'measure_units', 'currency_definitions', 'item_variants', 'commercial_offers', 'catalog_command_receipts',
      'commercial_price_versions', 'pricing_policy_versions', 'tax_policy_versions',
      'pos_sales', 'pos_sale_lines', 'pos_sale_tenders', 'commercial_document_renders',
      'pilot_access_grants',
    ];
    const projectionTables = ['metric_snapshots', 'insight_alerts'];
    const tables = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1::text[])",
      [expectedTables],
    );
    const foundTables = new Set(tables.rows.map((row) => row.table_name));
    for (const table of expectedTables) if (!foundTables.has(table)) throw new Error(`Missing required migration-proof table ${table}`);

    const pilotGrantShape = await pool.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'pilot_access_grants'`,
    );
    const pilotGrantColumns = new Map(pilotGrantShape.rows.map((row) => [row.column_name, row.is_nullable]));
    for (const column of ['organization_id', 'product_code', 'idempotency_key', 'request_hash', 'starts_at', 'ends_at', 'replaced_subscription_id', 'pilot_subscription_id', 'fallback_subscription_id', 'created_by_actor']) {
      if (pilotGrantColumns.get(column) !== 'NO') throw new Error(`Pilot access migration is missing required non-null column ${column}`);
    }
    const pilotConstraints = await pool.query(
      `SELECT conname, contype, convalidated FROM pg_constraint
       WHERE conname = ANY($1::text[])`,
      [[
        'pilot_access_grants_replaced_subscription_id_fkey', 'pilot_access_grants_pilot_subscription_id_fkey',
        'pilot_access_grants_fallback_subscription_id_fkey',
      ]],
    );
    const pilotConstraintByName = new Map(pilotConstraints.rows.map((row) => [row.conname, row]));
    for (const required of ['pilot_access_grants_replaced_subscription_id_fkey', 'pilot_access_grants_pilot_subscription_id_fkey', 'pilot_access_grants_fallback_subscription_id_fkey']) {
      const constraint = pilotConstraintByName.get(required);
      if (!constraint || constraint.convalidated !== true) throw new Error(`Pilot access migration is missing validated constraint ${required}`);
    }
    const pilotGrantIndexes = await pool.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'pilot_access_grants_organization_product_key'`);
    if (pilotGrantIndexes.rowCount !== 1) throw new Error('Pilot access migration is missing one-grant-per-organization/product uniqueness');
    const pilotAuditActions = await pool.query(
      `SELECT enumlabel FROM pg_enum JOIN pg_type ON pg_type.oid = pg_enum.enumtypid WHERE pg_type.typname = 'AuditAction'`,
    );
    const actionLabels = new Set(pilotAuditActions.rows.map((row) => row.enumlabel));
    for (const required of ['PILOT_ACCESS_GRANTED', 'PILOT_ACCESS_REVOKED']) if (!actionLabels.has(required)) throw new Error(`Pilot access audit action ${required} is missing`);

    const ledgerTables = ['sales_orders', 'invoices', 'payment_records', 'cash_movements', 'inventory_movements'];
    const ledgerColumns = await pool.query(
      `SELECT table_name, is_nullable, column_default FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'product_code' AND table_name = ANY($1::text[])`,
      [ledgerTables],
    );
    const ledgerColumnByTable = new Map(ledgerColumns.rows.map((row) => [row.table_name, row]));
    for (const table of ledgerTables) {
      const column = ledgerColumnByTable.get(table);
      if (!column || column.is_nullable !== 'NO' || !String(column.column_default).includes('MONARQUE_CONNECT')) {
        throw new Error(`Missing non-null legacy-safe product_code on ${table}`);
      }
    }
    const ledgerIndexes = await pool.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
      [[
        'sales_orders_id_org_product_key', 'invoices_id_org_product_key', 'payment_records_id_org_product_key',
        'cash_movements_id_org_product_key', 'inventory_movements_id_org_product_key',
        'sales_orders_org_product_est_created_idx', 'invoices_org_product_est_created_idx',
        'payment_records_org_product_invoice_recorded_idx', 'cash_movements_org_product_est_occurred_idx',
        'inventory_movements_org_product_est_occurred_idx',
      ]],
    );
    const ledgerIndexNames = new Set(ledgerIndexes.rows.map((row) => row.indexname));
    for (const required of [
      'sales_orders_id_org_product_key', 'invoices_id_org_product_key', 'payment_records_id_org_product_key',
      'cash_movements_id_org_product_key', 'inventory_movements_id_org_product_key',
      'sales_orders_org_product_est_created_idx', 'invoices_org_product_est_created_idx',
      'payment_records_org_product_invoice_recorded_idx', 'cash_movements_org_product_est_occurred_idx',
      'inventory_movements_org_product_est_occurred_idx',
    ]) if (!ledgerIndexNames.has(required)) throw new Error(`Missing C4 product provenance index ${required}`);
    const productConstraints = await pool.query(
      `SELECT conname, contype, convalidated FROM pg_constraint
       WHERE conname = ANY($1::text[])`,
      [[
        'sales_orders_product_code_fkey', 'invoices_product_code_fkey', 'payment_records_product_code_fkey',
        'cash_movements_product_code_fkey', 'inventory_movements_product_code_fkey',
        'invoices_source_order_product_fkey', 'payment_records_invoice_product_fkey', 'payment_records_reversal_product_fkey',
      ]],
    );
    const validatedProductConstraintNames = new Set(productConstraints.rows.filter((row) => row.contype === 'f' && row.convalidated).map((row) => row.conname));
    for (const required of [
      'sales_orders_product_code_fkey', 'invoices_product_code_fkey', 'payment_records_product_code_fkey',
      'cash_movements_product_code_fkey', 'inventory_movements_product_code_fkey',
      'invoices_source_order_product_fkey', 'payment_records_invoice_product_fkey', 'payment_records_reversal_product_fkey',
    ]) if (!validatedProductConstraintNames.has(required)) throw new Error(`Missing validated C4 product provenance constraint ${required}`);

    const posConstraints = await pool.query(
      `SELECT conname, contype, convalidated FROM pg_constraint
       WHERE conname = ANY($1::text[])`,
      [[
        'pos_sales_terminal_scope_fkey', 'pos_sales_session_scope_fkey', 'pos_sales_order_scope_fkey',
        'pos_sales_invoice_scope_fkey', 'pos_sales_payment_invoice_scope_fkey',
        'pos_sale_lines_sale_documents_scope_fkey', 'pos_sale_lines_quote_scope_fkey',
        'pos_sale_lines_order_line_scope_fkey', 'pos_sale_lines_invoice_line_scope_fkey',
        'pos_sale_tenders_sale_scope_fkey', 'cash_movements_pos_sale_scope_fkey', 'cash_movements_pos_sale_payment_fkey',
        'inventory_movements_pos_sale_line_scope_fkey', 'pos_sales_amounts_check',
        'pos_sale_tenders_amounts_check', 'inventory_movements_pos_sale_line_semantics_check',
      ]],
    );
    const posConstraintNames = new Set(posConstraints.rows
      .filter((row) => row.contype !== 'f' || row.convalidated)
      .map((row) => row.conname));
    for (const required of [
      'pos_sales_terminal_scope_fkey', 'pos_sales_session_scope_fkey', 'pos_sales_order_scope_fkey',
      'pos_sales_invoice_scope_fkey', 'pos_sales_payment_invoice_scope_fkey',
      'pos_sale_lines_sale_documents_scope_fkey', 'pos_sale_lines_quote_scope_fkey',
      'pos_sale_lines_order_line_scope_fkey', 'pos_sale_lines_invoice_line_scope_fkey',
      'pos_sale_tenders_sale_scope_fkey', 'cash_movements_pos_sale_scope_fkey', 'cash_movements_pos_sale_payment_fkey',
      'inventory_movements_pos_sale_line_scope_fkey', 'pos_sales_amounts_check',
      'pos_sale_tenders_amounts_check', 'inventory_movements_pos_sale_line_semantics_check',
    ]) if (!posConstraintNames.has(required)) throw new Error(`Missing validated C4 POS constraint ${required}`);
    const posTriggers = await pool.query(
      `SELECT c.relname AS table_name, t.tgname, pg_get_functiondef(t.tgfoid) AS function_definition
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relname = ANY($1::text[]) AND NOT t.tgisinternal`,
      [['pos_sales', 'pos_sale_tenders', 'cash_movements']],
    );
    if (!posTriggers.rows.some((row) => row.table_name === 'pos_sales' && row.tgname === 'pos_sales_payment_amount_guard' && row.function_definition.includes('must match its canonical cash payment amount and currency')) ||
        !posTriggers.rows.some((row) => row.table_name === 'pos_sale_tenders' && row.tgname === 'pos_sale_tenders_amount_guard' && row.function_definition.includes('must match the confirmed sale amounts and currency')) ||
        !posTriggers.rows.some((row) => row.table_name === 'cash_movements' && row.tgname === 'cash_movements_pos_sale_net_amount_guard' && row.function_definition.includes('must equal the net applied sale amount'))) {
      throw new Error('C4 POS sale/tender/payment/net cash amount guards are missing');
    }
    const posIndexes = await pool.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($1::text[])`,
      [['pos_sales', 'pos_sale_lines', 'pos_sale_tenders', 'cash_movements', 'inventory_movements']],
    );
    const posIndexNames = new Set(posIndexes.rows.map((row) => row.indexname));
    for (const required of [
      'pos_sales_org_product_idempotency_key', 'pos_sales_order_once_key', 'pos_sales_invoice_once_key',
      'pos_sales_order_relation_key', 'pos_sales_invoice_relation_key',
      'pos_sales_payment_once_key', 'pos_sales_payment_scope_invoice_key', 'pos_sale_lines_sale_line_index_key', 'pos_sale_lines_order_line_once_key',
      'pos_sale_lines_invoice_line_once_key', 'pos_sale_lines_order_relation_key', 'pos_sale_lines_invoice_relation_key',
      'pos_sale_tenders_one_per_sale_key', 'cash_movements_pos_sale_session_once_key',
      'cash_movements_pos_sale_payment_once_key', 'inventory_movements_pos_sale_line_once_key',
    ]) if (!posIndexNames.has(required)) throw new Error(`Missing C4 POS uniqueness/scope index ${required}`);

    const commercialRenderConstraints = await pool.query(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'public.commercial_document_renders'::regclass`,
    );
    const commercialRenderConstraintNames = new Set(commercialRenderConstraints.rows.map((row) => row.conname));
    for (const required of [
      'commercial_document_renders_snapshot_version_check', 'commercial_document_renders_revision_check',
      'commercial_document_renders_snapshot_hash_check', 'commercial_document_renders_document_scope_fkey',
      'commercial_document_renders_establishment_scope_fkey', 'commercial_document_renders_product_fkey',
      'commercial_document_renders_supersedes_fkey',
    ]) if (!commercialRenderConstraintNames.has(required)) throw new Error(`Missing C5 commercial render constraint ${required}`);
    const commercialRenderIndexes = await pool.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = ANY($1::text[])`,
      [['documents', 'commercial_document_renders']],
    );
    const commercialRenderIndexNames = new Set(commercialRenderIndexes.rows.map((row) => row.indexname));
    for (const required of [
      'documents_id_org_establishment_key', 'commercial_document_renders_document_scope_key',
      'commercial_document_renders_id_org_key', 'commercial_document_render_revision_key',
      'commercial_document_renders_source_idx',
    ]) if (!commercialRenderIndexNames.has(required)) throw new Error(`Missing C5 commercial render index ${required}`);
    const renderImmutability = await pool.query(
      `SELECT trigger_name FROM information_schema.triggers
       WHERE trigger_schema = 'public' AND event_object_table = 'commercial_document_renders'
         AND trigger_name = 'commercial_document_renders_immutable_update' AND event_manipulation = 'UPDATE'`,
    );
    if (renderImmutability.rowCount !== 1) throw new Error('C5 commercial render snapshot immutability trigger is missing');
    const renderLineage = await pool.query(
      `SELECT trigger_name FROM information_schema.triggers
       WHERE trigger_schema = 'public' AND event_object_table = 'commercial_document_renders'
         AND trigger_name = 'commercial_document_renders_revision_lineage' AND event_manipulation = 'INSERT'`,
    );
    if (renderLineage.rowCount !== 1) throw new Error('C5 commercial render revision lineage trigger is missing');

    const policyStructures = await pool.query(
      `SELECT conname AS name FROM pg_constraint WHERE conrelid = ANY($1::regclass[])
       UNION
       SELECT indexname AS name FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = ANY($2::text[])`,
      [['public.pricing_policy_versions', 'public.tax_policy_versions'], ['pricing_policy_versions', 'tax_policy_versions']],
    );
    const policyStructureNames = new Set(policyStructures.rows.map((row) => row.name));
    for (const required of [
      'pricing_policy_versions_code_check', 'pricing_policy_versions_rounding_mode_check',
      'pricing_policy_versions_calculation_scale_check', 'pricing_policy_versions_fx_age_check',
      'pricing_policy_versions_scope_code_version_key', 'tax_policy_versions_rate_check',
      'tax_policy_versions_activation_check', 'tax_policy_versions_scope_code_version_key',
    ]) if (!policyStructureNames.has(required)) throw new Error(`Missing C3 pricing policy constraint or index ${required}`);
    const policyTriggers = await pool.query(
      `SELECT c.relname AS table_name, t.tgname, pg_get_functiondef(t.tgfoid) AS function_definition
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relname = ANY($1::text[]) AND NOT t.tgisinternal`,
      [['pricing_policy_versions', 'tax_policy_versions']],
    );
    if (!policyTriggers.rows.some((row) => row.table_name === 'pricing_policy_versions' && row.function_definition.includes('pricing policy versions are immutable')) ||
        !policyTriggers.rows.some((row) => row.table_name === 'tax_policy_versions' && row.function_definition.includes('DRAFT to ACTIVE acknowledgement'))) {
      throw new Error('C3 pricing policy immutability/activation triggers are missing');
    }

    const priceConstraints = await pool.query(
      `SELECT conname, contype, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint WHERE conrelid = 'public.commercial_price_versions'::regclass`,
    );
    const priceConstraintNames = new Set(priceConstraints.rows.map((row) => row.conname));
    for (const required of [
      'commercial_price_versions_version_check', 'commercial_price_versions_amount_check',
      'commercial_price_versions_payload_hash_check', 'commercial_price_versions_offer_org_product_fkey',
      'commercial_price_versions_currency_code_fkey', 'commercial_price_versions_price_unit_code_fkey',
    ]) if (!priceConstraintNames.has(required)) throw new Error(`Missing commercial price constraint ${required}`);
    const priceIndexes = await pool.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'commercial_price_versions'`,
    );
    const priceIndexNames = new Set(priceIndexes.rows.map((row) => row.indexname));
    for (const required of [
      'commercial_price_versions_offer_currency_version_key',
      'commercial_price_versions_org_offer_currency_effective_key',
      'commercial_price_versions_price_scope_time_idx',
    ]) if (!priceIndexNames.has(required)) throw new Error(`Missing commercial price index ${required}`);
    const priceTriggers = await pool.query(
      `SELECT t.tgname, pg_get_functiondef(t.tgfoid) AS function_definition
       FROM pg_trigger t WHERE t.tgrelid = 'public.commercial_price_versions'::regclass AND NOT t.tgisinternal`,
    );
    const insertGuard = priceTriggers.rows.find((row) => row.tgname === 'commercial_price_versions_insert_guard');
    const immutableGuard = priceTriggers.rows.find((row) => row.tgname === 'commercial_price_versions_immutable');
    if (!insertGuard || !insertGuard.function_definition.includes('FOR UPDATE OF o')
      || !insertGuard.function_definition.includes('NEW."effective_from" <= latest_effective_from')
      || !insertGuard.function_definition.includes('commercial price effective times must increase strictly')) {
      throw new Error('Commercial price insertion guard is missing its offer lock or temporal-order check');
    }
    if (!immutableGuard || !immutableGuard.function_definition.includes('commercial price versions are immutable')) {
      throw new Error('Commercial price immutable update/delete guard is missing');
    }

    const checks = await pool.query(
      'SELECT conname FROM pg_constraint WHERE conrelid = ANY($1::regclass[]) AND contype = \'c\'',
      [projectionTables.map((table) => `public.${table}`)],
    );
    const checkNames = new Set(checks.rows.map((row) => row.conname));
    for (const required of [
      'metric_snapshots_temporal_mode_check', 'metric_snapshots_scope_consistency_check',
      'metric_snapshots_currency_consistency_check', 'metric_snapshots_value_representation_check',
      'insight_alerts_status_check', 'insight_alerts_resolution_check',
    ]) if (!checkNames.has(required)) throw new Error(`Missing projection check ${required}`);

    const foreignKeys = await pool.query(
      'SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = ANY($1::regclass[]) AND contype = \'f\'',
      [projectionTables.map((table) => `public.${table}`)],
    );
    for (const table of projectionTables) {
      const tenantFk = foreignKeys.rows.find((row) => row.conname === `${table}_establishment_id_organization_id_fkey`);
      if (!tenantFk || !tenantFk.definition.includes('(establishment_id, organization_id)') || !tenantFk.definition.includes('establishments(id, organization_id)')) {
        throw new Error(`Missing tenant-composite establishment FK on ${table}`);
      }
    }

    const products = await pool.query('SELECT code FROM product_catalog ORDER BY code');
    if (JSON.stringify(products.rows.map((row) => row.code)) !== JSON.stringify(['MONARQUE_CONNECT', 'ZAMUREK'])) {
      throw new Error('Product catalog does not contain exactly the initial server-controlled product codes');
    }
    for (const table of ['plans', 'plan_versions', 'price_versions', 'subscriptions', 'billing_subscription_terms', 'organization_module_activations', 'organization_entitlements', 'organization_quota_usages', 'quota_reservations', 'quota_ledgers']) {
      const result = await pool.query(`SELECT count(*)::int AS count FROM "${table}" WHERE product_code <> 'MONARQUE_CONNECT'`);
      if (result.rows[0].count !== 0) throw new Error(`Historical ${table} rows were not backfilled to MONARQUE_CONNECT`);
      const fk = await pool.query(
        `SELECT count(*)::int AS count FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'f' AND confrelid = 'product_catalog'::regclass AND pg_get_constraintdef(oid) LIKE '%product_code%'`,
        [table],
      );
      // C1.3 replaces direct product-code FKs on module-scoped records with a
      // composite (product_code, module_code) FK to product_modules. That
      // registry itself references product_catalog, so the product remains
      // constrained through the server-owned product/module mapping.
      const productModuleScoped = ['organization_module_activations', 'organization_entitlements'].includes(table);
      if (!productModuleScoped && fk.rows[0].count !== 1) throw new Error(`Missing product catalog foreign key on ${table}`);
    }
    const subscriptionConstraint = await pool.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = 'subscriptions'::regclass AND conname = 'subscriptions_no_overlapping_effective_periods'");
    if (!subscriptionConstraint.rows[0]?.definition.includes('product_code')) throw new Error('Subscription overlap constraint is not product scoped');
    const subscriptionLifecycleIndex = await pool.query("SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'subscriptions_one_open_org_product_key'");
    if (!subscriptionLifecycleIndex.rows[0]?.indexdef.includes('(organization_id, product_code)')) throw new Error('Open subscription lifecycle uniqueness is not product scoped');
    const billingConstraint = await pool.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = 'billing_subscription_terms'::regclass AND conname = 'billing_subscription_terms_no_overlap'");
    if (!billingConstraint.rows[0]?.definition.includes('product_code')) throw new Error('Billing term overlap constraint is not product scoped');

    const productModules = await pool.query("SELECT to_regclass('public.product_modules') IS NOT NULL AS exists");
    if (!productModules.rows[0]?.exists) throw new Error('Missing product_modules registry table');
    for (const [table, constraint] of [
      ['plan_version_modules', 'plan_version_modules_product_module_fkey'],
      ['organization_module_activations', 'organization_module_activations_product_module_fkey'],
      ['organization_entitlements', 'organization_entitlements_product_module_fkey'],
    ]) {
      const scopedFk = await pool.query(
        'SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = $1::regclass AND conname = $2 AND contype = \'f\' AND confrelid = \'product_modules\'::regclass',
        [table, constraint],
      );
      const definition = scopedFk.rows[0]?.definition ?? '';
      if (!definition.includes('(product_code, module_code)') || !definition.includes('product_modules(product_code, module_code)')) {
        throw new Error(`Missing product/module scoped foreign key ${table}.${constraint}`);
      }
    }

    const indexes = await pool.query(
      `SELECT c.relname AS name, i.indisunique AS is_unique, pg_get_expr(i.indpred, i.indrelid) AS predicate, pg_get_indexdef(i.indexrelid) AS definition
       FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
       WHERE i.indrelid = ANY($1::regclass[])`,
      [projectionTables.map((table) => `public.${table}`)],
    );
    const normalized = (value) => (value ?? '').replaceAll('"', '').replaceAll('(', '').replaceAll(')', '').replace(/::(?:text|character varying)/g, '').replace(/\s+/g, ' ').toLowerCase();
    const findPartialUnique = (name, columns, predicate) => {
      const index = indexes.rows.find((row) => row.name === name);
      return index?.is_unique && normalized(index.definition).includes(columns) && normalized(index.predicate).includes(predicate);
    };
    if (!findPartialUnique('metric_snapshots_period_key', 'organization_id, scope_key, metric_code, definition_version, dimension_key, currency_key, period_start, period_end', 'period_start is not null') ||
        !findPartialUnique('metric_snapshots_instant_key', 'organization_id, scope_key, metric_code, definition_version, dimension_key, currency_key, as_of', 'as_of is not null') ||
        !findPartialUnique('insight_alerts_open_dedupe_key', 'organization_id, dedupe_key', "status = 'open'")) {
      throw new Error('Missing one or more partial unique indexes for period, instant, or open-alert projection keys');
    }

    const identityIndexes = await pool.query(
      `SELECT c.relname AS name, i.indisunique AS is_unique, pg_get_indexdef(i.indexrelid) AS definition
       FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
       WHERE i.indrelid IN ('external_identities'::regclass, 'external_identity_link_challenges'::regclass, 'refresh_sessions'::regclass)`,
    );
    for (const required of [
      ['external_identities_issuer_subject_key', 'issuer, subject'],
      ['external_identities_id_user_id_key', 'id, user_id'],
      ['refresh_sessions_id_user_id_key', 'id, user_id'],
      ['external_identity_link_challenges_state_hash_key', 'state_hash'],
      ['external_identity_link_challenges_nonce_hash_key', 'nonce_hash'],
    ]) {
      const index = identityIndexes.rows.find((row) => row.name === required[0]);
      if (!index?.is_unique || !normalized(index.definition).includes(required[1])) {
        throw new Error(`Missing C2 unique identity index ${required[0]}`);
      }
    }
    const identityChecks = await pool.query(
      `SELECT conname FROM pg_constraint
       WHERE conrelid IN ('external_identities'::regclass, 'external_identity_link_challenges'::regclass) AND contype = 'c'`,
    );
    const identityCheckNames = new Set(identityChecks.rows.map((row) => row.conname));
    for (const required of [
      'external_identities_issuer_ascii_url_check', 'external_identities_issuer_octet_length_check',
      'external_identities_subject_ascii_check', 'external_identities_subject_octet_length_check',
      'external_identities_status_revocation_check', 'external_identity_link_challenges_state_hash_format_check',
      'external_identity_link_challenges_nonce_hash_format_check', 'external_identity_link_challenges_expiry_check',
      'external_identity_link_challenges_consumption_check',
    ]) if (!identityCheckNames.has(required)) throw new Error(`Missing C2 identity constraint ${required}`);
    const identityForeignKeys = await pool.query(
      `SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
       WHERE conrelid IN ('external_identities'::regclass, 'external_identity_link_challenges'::regclass) AND contype = 'f'`,
    );
    for (const required of [
      ['external_identities_user_id_fkey', 'users(id)', 'RESTRICT'],
      ['external_identities_created_by_user_id_fkey', 'users(id)', 'RESTRICT'],
      ['external_identities_revoked_by_user_id_fkey', 'users(id)', 'RESTRICT'],
      ['external_identity_link_challenges_session_user_fkey', 'refresh_sessions(id, user_id)', 'CASCADE'],
      ['external_identity_link_challenges_identity_user_fkey', 'external_identities(id, user_id)', 'RESTRICT'],
    ]) {
      const foreignKey = identityForeignKeys.rows.find((row) => row.conname === required[0]);
      if (!foreignKey?.definition.toUpperCase().includes(required[1].toUpperCase())
        || !foreignKey.definition.toUpperCase().includes(`ON DELETE ${required[2]}`)) {
        throw new Error(`Missing C2 identity foreign-key policy ${required[0]}`);
      }
    }
    const identityTriggers = await pool.query(
      `SELECT tgname FROM pg_trigger
       WHERE NOT tgisinternal AND tgrelid IN ('external_identities'::regclass, 'external_identity_link_challenges'::regclass)`,
    );
    const identityTriggerNames = new Set(identityTriggers.rows.map((row) => row.tgname));
    for (const required of ['external_identities_ownership_immutable', 'external_identity_link_challenges_proof_immutable']) {
      if (!identityTriggerNames.has(required)) throw new Error(`Missing C2 identity protection trigger ${required}`);
    }
    const identityAuditActions = await pool.query(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'AuditAction'`,
    );
    const identityAuditActionNames = new Set(identityAuditActions.rows.map((row) => row.enumlabel));
    for (const required of ['EXTERNAL_IDENTITY_LINKED', 'EXTERNAL_IDENTITY_REACTIVATED', 'EXTERNAL_IDENTITY_REVOKED', 'CATALOG_VARIANT_CREATED', 'CATALOG_OFFER_CREATED', 'CATALOG_OFFER_UPDATED', 'CATALOG_OFFER_STATUS_CHANGED']) {
      if (!identityAuditActionNames.has(required)) throw new Error(`Missing required audit action ${required}`);
    }

    const unitChecks = await pool.query(
      `SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid IN ('measure_units'::regclass, 'currency_definitions'::regclass, 'item_variants'::regclass, 'commercial_offers'::regclass, 'catalog_command_receipts'::regclass) AND contype = 'c'`,
    );
    const unitCheckNames = new Set(unitChecks.rows.map((row) => row.conname));
    for (const required of ['measure_units_factor_check', 'measure_units_registry_version_check', 'currency_definitions_minor_digits_check', 'item_variants_code_format_check', 'item_variants_attributes_object_check', 'commercial_offers_version_check', 'catalog_command_receipts_payload_hash_check']) {
      if (!unitCheckNames.has(required)) throw new Error(`Missing C3 catalog constraint ${required}`);
    }
    const attributesCheck = unitChecks.rows.find((row) => row.conname === 'item_variants_attributes_object_check')?.definition?.replaceAll('"', '').toLowerCase();
    if (!attributesCheck?.includes('jsonb_typeof(attributes_json) = \'object\'') || !attributesCheck.includes('jsonb_path_query_array') || !attributesCheck.includes('<= 30')) {
      throw new Error('Item variant JSON attributes are not constrained to a bounded object');
    }
    const attributeCountProbe = await pool.query(
      `SELECT jsonb_array_length(jsonb_path_query_array($1::jsonb, '$.keyvalue()')) AS count`,
      [JSON.stringify(Object.fromEntries(Array.from({ length: 31 }, (_, index) => [`field${index}`, 'value'])))],
    );
    if (Number(attributeCountProbe.rows[0]?.count) !== 31) throw new Error('PostgreSQL JSONPath key counting did not return the expected result');

    const units = await pool.query("SELECT code, dimension, base_unit_code, numerator::text, denominator::text, registry_version, source_revision FROM measure_units WHERE active ORDER BY code");
    const expectedUnits = [
      { code: 'CM', dimension: 'LENGTH', base_unit_code: 'M', numerator: '1', denominator: '100', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'EA', dimension: 'COUNT', base_unit_code: 'EA', numerator: '1', denominator: '1', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'G', dimension: 'MASS', base_unit_code: 'KG', numerator: '1', denominator: '1000', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'HOUR', dimension: 'TIME', base_unit_code: 'HOUR', numerator: '1', denominator: '1', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'KG', dimension: 'MASS', base_unit_code: 'KG', numerator: '1', denominator: '1', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'L', dimension: 'VOLUME', base_unit_code: 'L', numerator: '1', denominator: '1', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'M', dimension: 'LENGTH', base_unit_code: 'M', numerator: '1', denominator: '1', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'MG', dimension: 'MASS', base_unit_code: 'KG', numerator: '1', denominator: '1000000', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'MINUTE', dimension: 'TIME', base_unit_code: 'HOUR', numerator: '1', denominator: '60', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'ML', dimension: 'VOLUME', base_unit_code: 'L', numerator: '1', denominator: '1000', registry_version: 1, source_revision: 'monarque-measures-v1' },
      { code: 'MM', dimension: 'LENGTH', base_unit_code: 'M', numerator: '1', denominator: '1000', registry_version: 1, source_revision: 'monarque-measures-v1' },
    ];
    if (JSON.stringify(units.rows) !== JSON.stringify(expectedUnits)) throw new Error('C3 active measure registry differs from its reviewed exact rational allowlist');
    const invalidMeasureBases = await pool.query(
      `SELECT unit.code FROM measure_units unit
       LEFT JOIN measure_units base ON base.code = unit.base_unit_code
       WHERE base.code IS NULL OR base.dimension <> unit.dimension
          OR base.base_unit_code <> base.code OR base.numerator <> 1 OR base.denominator <> 1`,
    );
    if (invalidMeasureBases.rowCount !== 0) throw new Error('C3 measure registry contains an invalid dimension or non-canonical base unit');

    const currencies = await pool.query("SELECT code, minor_unit_digits, registry_version, source_revision FROM currency_definitions WHERE active ORDER BY code");
    if (JSON.stringify(currencies.rows) !== JSON.stringify([
      { code: 'CDF', minor_unit_digits: 2, registry_version: 1, source_revision: 'six-iso4217-list-one-2026-10' },
      { code: 'EUR', minor_unit_digits: 2, registry_version: 1, source_revision: 'six-iso4217-list-one-2026-10' },
      { code: 'USD', minor_unit_digits: 2, registry_version: 1, source_revision: 'six-iso4217-list-one-2026-10' },
    ])) {
      throw new Error('C3 supported currency registry differs from the reviewed initial allowlist');
    }

    const catalogForeignKeys = await pool.query(
      `SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid IN ('item_variants'::regclass, 'commercial_offers'::regclass, 'catalog_command_receipts'::regclass) AND contype = 'f'`,
    );
    for (const [name, references] of [
      ['item_variants_item_id_organization_id_fkey', '(item_id, organization_id) REFERENCES items(id, organization_id)'],
      ['commercial_offers_item_id_organization_id_fkey', '(item_id, organization_id) REFERENCES items(id, organization_id)'],
      ['commercial_offers_establishment_id_organization_id_fkey', '(establishment_id, organization_id) REFERENCES establishments(id, organization_id)'],
      ['commercial_offers_variant_id_item_id_organization_id_fkey', '(variant_id, item_id, organization_id) REFERENCES item_variants(id, item_id, organization_id)'],
      ['commercial_offers_product_code_fkey', '(product_code) REFERENCES product_catalog(code)'],
      ['commercial_offers_sell_unit_code_fkey', '(sell_unit_code) REFERENCES measure_units(code)'],
      ['catalog_command_receipts_organization_id_fkey', '(organization_id) REFERENCES organizations(id)'],
      ['catalog_command_receipts_actor_user_id_fkey', '(actor_user_id) REFERENCES users(id)'],
    ]) {
      const foreignKey = catalogForeignKeys.rows.find((row) => row.conname === name);
      if (!foreignKey?.definition.replaceAll('"', '').includes(references)) throw new Error(`Missing C3 tenant-scoped foreign key ${name}`);
    }
    const receiptUniqueIndex = await pool.query(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'catalog_command_receipts' AND indexname = 'catalog_command_receipts_organization_id_actor_user_id_operation_idempotency_key_key'`,
    );
    const receiptIndex = receiptUniqueIndex.rows[0]?.indexdef?.replaceAll('"', '').toLowerCase();
    if (!receiptIndex?.includes('unique') || !receiptIndex.includes('(organization_id, actor_user_id, operation, idempotency_key)')) {
      throw new Error('C3 catalog idempotency receipt uniqueness is not enforced by PostgreSQL');
    }
    const receiptResourceTypes = await pool.query(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = 'catalog_command_receipts'::regclass AND conname = 'catalog_command_receipts_resource_type_check'`,
    );
    if (!receiptResourceTypes.rows[0]?.definition.includes('CommercialPriceVersion')) {
      throw new Error('C3 idempotency receipts do not allow immutable commercial price versions');
    }
  } finally { await pool.end(); }
}

async function databaseExists(pool, name) {
  return (await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount === 1;
}
async function createDatabase(pool, name) {
  if (!await databaseExists(pool, name)) await pool.query(`CREATE DATABASE "${name}"`);
}
async function dropDatabase(pool, name) {
  if (await databaseExists(pool, name)) await pool.query(`DROP DATABASE "${name}" WITH (FORCE)`);
}

const adminPool = new Pool({ connectionString: adminUrl.toString() });
try {
  await createDatabase(adminPool, databaseNames.empty);
  await createDatabase(adminPool, databaseNames.upgrade);
  await createDatabase(adminPool, databaseNames.c1Upgrade);
  await createDatabase(adminPool, databaseNames.c4Upgrade);
  await createDatabase(adminPool, databaseNames.costUpgrade);
  await createDatabase(adminPool, databaseNames.tariffUpgrade);
  await createDatabase(adminPool, databaseNames.quotaBackfillUpgrade);

  await writeMigrationSet(migrationDirectories);
  await migrate(databaseUrls.empty);
  await structuralProof(databaseUrls.empty);
  await verifyConnectTariffV2(databaseUrls.empty);
  await seed(databaseUrls.empty);
  await seed(databaseUrls.empty);
  await verifyConnectCommercialResourceQuotas(databaseUrls.empty);
  await verifyDraftQuotaAddonCatalog(databaseUrls.empty);
  const emptyApplied = await appliedNames(databaseUrls.empty);
  assertMigrationSet(emptyApplied, migrationDirectories, 'Phase 10A empty database');

  await writeMigrationSet(baselineMigrationDirectories);
  await migrate(databaseUrls.upgrade);
  const upgradeBefore = await appliedNames(databaseUrls.upgrade);
  assertMigrationSet(upgradeBefore, baselineMigrationDirectories, 'Phase 9.6 upgrade baseline');
  const beforeCounts = await sourceCounts(databaseUrls.upgrade);

  await writeMigrationSet(migrationDirectories);
  await migrate(databaseUrls.upgrade);
  await structuralProof(databaseUrls.upgrade);
  await seed(databaseUrls.upgrade);
  await seed(databaseUrls.upgrade);
  await verifyConnectCommercialResourceQuotas(databaseUrls.upgrade);
  await verifyDraftQuotaAddonCatalog(databaseUrls.upgrade);
  await verifyConnectTariffV2(databaseUrls.upgrade);
  const upgradeAfter = await appliedNames(databaseUrls.upgrade);
  assertMigrationSet(upgradeAfter, migrationDirectories, 'Phase 10A upgrade');
  const afterCounts = await sourceCounts(databaseUrls.upgrade);
  if (JSON.stringify(beforeCounts) !== JSON.stringify(afterCounts)) throw new Error('Projection migration changed Phase 9.6 source-table row counts');

  const preC1MigrationDirectories = migrationDirectories.filter((name) => name < c1Start);
  await writeMigrationSet(preC1MigrationDirectories);
  await migrate(databaseUrls.c1Upgrade);
  const c1Before = await appliedNames(databaseUrls.c1Upgrade);
  assertMigrationSet(c1Before, preC1MigrationDirectories, 'C1 pre-migration main schema');
  const c1BeforeCounts = await sourceCounts(databaseUrls.c1Upgrade);
  await writeMigrationSet(migrationDirectories);
  await migrate(databaseUrls.c1Upgrade);
  await structuralProof(databaseUrls.c1Upgrade);
  await seed(databaseUrls.c1Upgrade);
  await seed(databaseUrls.c1Upgrade);
  await verifyConnectCommercialResourceQuotas(databaseUrls.c1Upgrade);
  await verifyDraftQuotaAddonCatalog(databaseUrls.c1Upgrade);
  assertMigrationSet(await appliedNames(databaseUrls.c1Upgrade), migrationDirectories, 'C1 main upgrade');
  const c1AfterCounts = await sourceCounts(databaseUrls.c1Upgrade);
  if (JSON.stringify(c1BeforeCounts) !== JSON.stringify(c1AfterCounts)) throw new Error('C1 migration changed historical source-table row counts');

  await writeMigrationSet(preC4MigrationDirectories);
  await migrate(databaseUrls.c4Upgrade);
  assertMigrationSet(await appliedNames(databaseUrls.c4Upgrade), preC4MigrationDirectories, 'C4 pre-migration main schema');
  await addQuotaAddonSeedCompatibility(databaseUrls.c4Upgrade);
  await seed(databaseUrls.c4Upgrade);
  const legacyLedgerIds = await insertLegacyLedgerFixture(databaseUrls.c4Upgrade);
  const legacyOutboxEventId = await insertLegacyOutboxFixture(databaseUrls.c4Upgrade);
  const c4BeforeCounts = await sourceCounts(databaseUrls.c4Upgrade);
  await writeMigrationSet(migrationDirectories);
  await migrate(databaseUrls.c4Upgrade);
  await structuralProof(databaseUrls.c4Upgrade);
  await seed(databaseUrls.c4Upgrade);
  await seed(databaseUrls.c4Upgrade);
  await verifyConnectCommercialResourceQuotas(databaseUrls.c4Upgrade);
  await verifyDraftQuotaAddonCatalog(databaseUrls.c4Upgrade);
  assertMigrationSet(await appliedNames(databaseUrls.c4Upgrade), migrationDirectories, 'C4 main upgrade');
  const c4AfterCounts = await sourceCounts(databaseUrls.c4Upgrade);
  if (JSON.stringify(c4BeforeCounts) !== JSON.stringify(c4AfterCounts)) throw new Error('C4 product provenance migration changed historical source-table row counts');
  await verifyLegacyLedgerProductProvenance(databaseUrls.c4Upgrade, legacyLedgerIds);
  await verifyCashSessionSchema(databaseUrls.c4Upgrade, legacyLedgerIds);
  await verifyLegacyOutboxProductScope(databaseUrls.c4Upgrade, legacyOutboxEventId);

  await writeMigrationSet(preCostCategoryMigrationDirectories);
  await migrate(databaseUrls.costUpgrade);
  await seed(databaseUrls.costUpgrade);
  const legacyEconomicCostId = await insertLegacyEconomicCostFixture(databaseUrls.costUpgrade);
  await writeMigrationSet(migrationDirectories);
  await migrate(databaseUrls.costUpgrade);
  await assertMigrationSet(await appliedNames(databaseUrls.costUpgrade), migrationDirectories, 'Economic cost category upgrade');
  await verifyEconomicCostCategoryUpgrade(databaseUrls.costUpgrade, legacyEconomicCostId);
  await verifyEconomicCostAllocationSchema(databaseUrls.costUpgrade);

  // Simulate an already-installed production database whose schema migrations
  // are current but whose FairScale catalog still contains only v1. The seed
  // is run only to establish the supported reference/catalog baseline; v2 is
  // then removed from this disposable database before applying its delivery
  // migration. Version 1 snapshots must remain byte-for-byte unchanged.
  await writeMigrationSet(preConnectTariffV2MigrationDirectories);
  await migrate(databaseUrls.tariffUpgrade);
  await seed(databaseUrls.tariffUpgrade);
  await removeV2TariffFixture(databaseUrls.tariffUpgrade);
  const legacyPriceSnapshot = await readConnectLegacyPriceSnapshot(databaseUrls.tariffUpgrade);
  if (legacyPriceSnapshot.prices.length !== 8) throw new Error(`Expected eight seeded legacy Connect price rows, found ${legacyPriceSnapshot.prices.length}`);
  if (legacyPriceSnapshot.components.length !== 6) throw new Error(`Expected six seeded legacy Connect establishment add-ons, found ${legacyPriceSnapshot.components.length}`);
  await writeMigrationSet(migrationDirectories);
  await migrate(databaseUrls.tariffUpgrade);
  const migratedLegacyPriceSnapshot = await readConnectLegacyPriceSnapshot(databaseUrls.tariffUpgrade);
  if (JSON.stringify(migratedLegacyPriceSnapshot) !== JSON.stringify(legacyPriceSnapshot)) {
    throw new Error('Connect tariff v2 migration changed an existing v1 price or add-on snapshot');
  }
  await verifyConnectTariffV2(databaseUrls.tariffUpgrade);
  await seed(databaseUrls.tariffUpgrade);
  await verifyConnectTariffV2(databaseUrls.tariffUpgrade);

  // Simulate the current production deployment path: all migrations through
  // quota activation have run, the broad seed created the published baseline,
  // but the later v8/v9 rows were not present when the activation migration
  // ran. Remove only these unreferenced versions in this disposable fixture,
  // then prove the additive follow-up migration reconstructs them from v2/v3.
  await writeMigrationSet(preConnectQuotaSeedMigrationDirectories);
  await migrate(databaseUrls.quotaBackfillUpgrade);
  await seed(databaseUrls.quotaBackfillUpgrade);
  await removeConnectResourceQuotaVersionsFixture(databaseUrls.quotaBackfillUpgrade);
  await writeMigrationSet(migrationDirectories);
  await migrate(databaseUrls.quotaBackfillUpgrade);
  await verifyConnectCommercialResourceQuotas(databaseUrls.quotaBackfillUpgrade);
  const quotaPool = new Pool({ connectionString: databaseUrls.quotaBackfillUpgrade });
  try {
    const quotaVersions = await quotaPool.query(
      `SELECT COUNT(*)::int AS count FROM plan_versions WHERE product_code = 'MONARQUE_CONNECT'
       AND version IN (8, 9) AND status = 'ACTIVE' AND published_at = '2026-12-07T00:00:00Z'::timestamptz`,
    );
    if (quotaVersions.rows[0].count !== 8) throw new Error('Additive quota backfill did not publish all eight Connect v8/v9 versions');
  } finally { await quotaPool.end(); }

  console.log(`Phase 10A.5 migration proof passed: empty database (${migrationDirectories.length} migrations), Phase 9.6 upgrade, C1 main upgrade, pre-C4 main upgrade, current production-like quota baseline without seeded v8/v9 rows and additive quota backfill, and synthetic historical sales/invoice/payment/cash/inventory/Outbox rows; C4 product provenance/defaults and same-product PostgreSQL constraints; C4.2b POS terminal/session scopes, currency binding, closure checks, open-session concurrency constraints, CashMovement session linkage, and C4.2b.2 POS sale/line/tender constraints with valid and rejected cross-scope ledger links; C6 nullable Outbox product provenance preserving unclassified historical rows and product-catalog FK; product catalog/backfill, scoped entitlements, identity registry/challenges and immutability, exact C3 measure/currency registries, tenant-scoped catalog and pricing policy constraints/idempotency/immutability, audit enum values, projection constraints, economic cost-category and shared-allocation upgrade preserving historical cost data, append-only allocation triggers, Connect tariff v2 on empty/upgrade databases, exact no-discount price values and add-ons, unchanged legacy v1 price/add-on snapshots, idempotent seed, and historical source-row preservation verified.`);
} finally {
  await dropDatabase(adminPool, databaseNames.empty);
  await dropDatabase(adminPool, databaseNames.upgrade);
  await dropDatabase(adminPool, databaseNames.c1Upgrade);
  await dropDatabase(adminPool, databaseNames.c4Upgrade);
  await dropDatabase(adminPool, databaseNames.costUpgrade);
  await dropDatabase(adminPool, databaseNames.tariffUpgrade);
  await dropDatabase(adminPool, databaseNames.quotaBackfillUpgrade);
  await adminPool.end();
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
