# Economic usage measurement — Connect

**Status: IMPLEMENTED in PR #297, subject to the recorded PR and post-merge CI results.**

## Purpose and boundary

The platform-only endpoint `GET /api/v1/platform/economics/organizations/{organizationId}/usage` supplies an on-demand resource baseline for a single organization. It is read-only, requires a configured platform administrator, and returns aggregate counts and byte totals without filenames, user IDs, member details, document contents, or customer financial records.

It distinguishes organization-shared capacity from product-scoped usage. Shared members, establishments, canonical Items, and variants are not mechanically attributed to or counted once per product. Product-scoped records are grouped by their persisted product code. This measurement does not resolve the allocation policy in [issue #259](https://github.com/jupi-z/Monarque-Connect/issues/259), activate plan quotas, or authorize a product entitlement.

## Measured values

- Current active membership and establishment counts for the organization.
- Current active canonical Items and variants, reported as shared organization resources because those models are not product-owned.
- Current available, non-revoked document count and `byteSize` sum by product.
- Available documents created in the requested interval by product.
- Persisted commercial document renders in the requested interval by product.
- Active commercial offers by product.

The interval is UTC, start-inclusive and end-exclusive, and may not exceed 366 days. Stored bytes are exact database `byteSize` metadata in decimal byte units. They are not provider-billed bytes and do not include object versions, abandoned multipart fragments, backups, network transfer, or storage-provider overhead.

## Explicitly unmeasured

Provider invoice costs, compute time, API requests, network egress, backups, actual S3/provider bytes, payment costs, revenue recognition, and contribution margin remain `NOT_MEASURED`. The report does not estimate missing values, apportion shared infrastructure, infer costs from plan prices, or claim profitability. Provider cost sources and an auditable allocation rule must be established before a margin result can be reported.

This report has not been run against production data by this change. Its integration tests use isolated synthetic PostgreSQL fixtures. A future cost-import or allocation feature requires a separate reviewed contract and must retain the distinction between observed usage and invoiced cost.

## Commercial state

Connect v2 prices remain represented by versioned FairScale price rows. Quota plan versions v4–v7 remain DRAFT, and the pilot billing guard remains unchanged. No checkout, PSP, extension purchase, automatic overage, or paid subscription activation is enabled by this measurement endpoint. MYM Advisor has no active accounting or commission scope. ZAMUREK prices and runtime are unchanged.

## Validation

- PR #296 storage quota head: [CI run #47674168546](https://github.com/jupi-z/Monarque-Connect/actions/runs/47674168546), SHA `5290348c1a2995a9e453f08fd433b8f6f941b19b` — passed.
- PR #296 post-merge: [CI run #47675564978](https://github.com/jupi-z/Monarque-Connect/actions/runs/47675564978), SHA `56f5a0e25f7d09dced7a4b8a3daaf1b15902bfb5` — passed.
- PR #297 head `fda5824ccfdeb3ec6d7b9790f560d166d92c49a5`: [CI run #47677801265](https://github.com/jupi-z/Monarque-Connect/actions/runs/47677801265) — passed.
- PR #297 merge `d6f5517f64f5855b43afb1ddc9c947ab887c4b25`: post-merge [CI run #47678929333](https://github.com/jupi-z/Monarque-Connect/actions/runs/47678929333) — passed.
- Core deployment image built from that merge SHA: [run #47680810697](https://github.com/jupi-z/Monarque-Connect/actions/runs/47680810697) — passed.
- The Core merge SHA is deployed to the limited pilot. The migration status is up to date at 86 migrations. The report endpoint itself has **not** been queried against production data; all endpoint assertions remain backed by isolated synthetic PostgreSQL E2E fixtures. Actual provider costs, API volume, egress, backup costs, payment costs, revenue attribution and contribution margin remain `NOT_MEASURED`.

## Cost evidence extension (implemented; production deployment pending)

The additive extension documented in [Docs/160](160_ECONOMIC_COST_EVIDENCE_LEDGER.md) was merged in PR #299 at `0561fe74f62815607e6421ad013d62d66239a74d`; PR-head run [#47694942756](https://github.com/jupi-z/Monarque-Connect/actions/runs/47694942756) and post-merge run [#47695973225](https://github.com/jupi-z/Monarque-Connect/actions/runs/47695973225) passed. It supplies a platform-only manual evidence workflow with source-line deduplication, decimal amounts, separate currencies, direct-versus-unallocated scope, audit/Outbox and independent review. It does not connect a provider, inspect evidence documents, infer missing amounts, allocate shared costs, or calculate contribution margin. This merge SHA is not yet deployed to production; deployment is pending completion of the economic-policy tranche.
