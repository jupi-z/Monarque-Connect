import assert from 'node:assert/strict';

const baseUrl = (process.env.CONNECT_PRODUCTION_BASE_URL ?? 'https://connect.monarquegrp.com').replace(/\/$/, '');
async function get(path) {
  return fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json' } });
}

for (const path of ['/api/v1/health/live', '/api/v1/health/ready']) {
  const response = await get(path);
  assert.equal(response.status, 200, `${path} should return HTTP 200`);
  assert.equal((await response.json()).status, 'ok', `${path} should report status=ok`);
}

const catalogResponse = await get('/api/v1/billing/catalog');
assert.equal(catalogResponse.status, 200, 'billing catalog should return HTTP 200');
const catalog = await catalogResponse.json();
assert.equal(catalog.catalogVersion, 2, 'the active catalog should be version 2');
assert.equal(catalog.currency, 'USD');
assert.equal(catalog.plans.length, 8, 'only one active row per plan and billing period should be returned');
assert.ok(catalog.plans.every((plan) => plan.catalogVersion === 2), 'historical catalog versions must not appear as selectable prices');

const expectedMonthly = new Map([
  ['CONNECT', 0],
  ['OPERATIONS', 2500],
  ['BUSINESS', 5500],
  ['ENTERPRISE', 15000],
]);
for (const [planCode, amount] of expectedMonthly) {
  const plan = catalog.plans.find((candidate) => candidate.planCode === planCode && candidate.billingPeriod === 'MONTHLY');
  assert.ok(plan, `monthly ${planCode} price should exist`);
  assert.equal(plan.baseAmountMinor, amount, `monthly ${planCode} base price`);
  assert.equal(plan.welcomeAmountMinor, amount, `monthly ${planCode} must not have a welcome discount`);
  assert.equal(plan.annualDiscountAmountMinor, 0, `monthly ${planCode} must not advertise a discount`);

  const annual = catalog.plans.find((candidate) => candidate.planCode === planCode && candidate.billingPeriod === 'YEARLY');
  assert.ok(annual, `annual ${planCode} price should exist`);
  assert.equal(annual.baseAmountMinor, amount * 12, `annual ${planCode} must equal twelve monthly prices`);
  assert.equal(annual.welcomeAmountMinor, annual.baseAmountMinor, `annual ${planCode} must not have a welcome discount`);
  assert.equal(annual.annualDiscountAmountMinor, 0, `annual ${planCode} must not advertise a discount`);
}

assert.equal(catalog.addons.length, 6, 'only v2 establishment add-ons should be returned');
assert.ok(catalog.addons.every((addon) => addon.catalogVersion === 2), 'historical add-on prices must not appear in the active catalog');
assert.ok(catalog.addons.every((addon) => addon.code === 'ESTABLISHMENT' && addon.capacityUnits === 1), 'only one-establishment add-ons should be returned');
assert.ok(catalog.addons.every((addon) => addon.amountMinor === (addon.billingPeriod === 'MONTHLY' ? 800 : 9600)), 'establishment add-on must be USD 8/month or USD 96/year');

const protectedResponse = await get('/api/v1/organizations');
assert.equal(protectedResponse.status, 401, 'organization API must reject unauthenticated access');

console.log(`Pilot production smoke passed: ${baseUrl}; API ready; active catalog v2 only; ${catalog.plans.length} plan prices; no discounts; unauthenticated organization access denied.`);
