# Connect commercial tariff v2 — implementation evidence

**Tariff status:** IMPLEMENTED and TESTED in PR #293; merged to `main` at `384de47141e26ea68278443eb3f03c7b63b71ebc`.
**Resource quota status:** catalog/document quotas merged in PR #295; storage and per-file limits merged in PR #296; member and establishment capacity definitions merged in PR #300. At the time those increments were published, v4–v9 were drafts. This implementation tranche publishes only the complete v8 monthly and v9 yearly Connect quota versions; historical v1–v7 remain unchanged. PR #296 head CI [run #47674168546](https://github.com/jupi-z/Monarque-Connect/actions/runs/47674168546) passed on `5290348c1a2995a9e453f08fd433b8f6f941b19b`; post-merge CI [run #47675564978](https://github.com/jupi-z/Monarque-Connect/actions/runs/47675564978) passed on merge SHA `56f5a0e25f7d09dced7a4b8a3daaf1b15902bfb5`.

**Extension catalog status:** a new additive draft catalog is being prepared for the five approved recurring extension types whose quota counters exist in the Core. Its prices remain unpublished and the extension lifecycle is not activated.

**Scope:** Monarque Connect FairScale tariff only.
At publication of this tariff increment, no live billing activation, provider configuration, or deployment was included. The later pilot deployment is recorded below; it did not activate billing or reprice historical data.

## Approved tariff represented in the catalog

| Plan | Monthly USD | Annual prepaid USD | Included establishments in the price snapshot |
|---|---:|---:|---:|
| CONNECT | 0 | 0 | 1 |
| OPERATIONS | 25 | 300 | 1 |
| BUSINESS | 55 | 660 | 3 |
| ENTERPRISE | 150 | 1,800 | 5 |

The annual amount is exactly twelve monthly amounts. Version 2 sets the legacy-compatible welcome amount equal to the base amount and sets annual discount to zero. The establishment add-on in the current price component is USD 8/month or USD 96/year. This does not activate other extensions from the policy table.

## Implemented in this increment

- The idempotent seed adds v2 price rows; it does not update or delete v1 rows.
- The public Billing catalog returns the latest published, effective, non-retired price for each plan and billing period, rather than duplicating historical and current versions.
- New quotes select the effective v2 price and create no promotion reservation or promotion eligibility for these no-discount prices. Existing promotion records and quote snapshots remain unchanged.
- The platform price-publication operation rejects new discounted versions. Historical price rows are retained for audit and existing terms.
- Renewal invoices use the version recorded on the subscription term, avoiding a silent repricing when a newer catalog version is published. A future price transition requires an explicit customer-approved change path.
- Recurring establishment add-ons on existing subscription terms use that term's catalog version as well; legacy add-on prices remain stable, while v2 terms use the approved USD 8 price.
- The existing pilot checkout guard remains unchanged; this catalog is not permission to charge pilot users.

## Resource quota increment in progress

PR #295 added catalog/document quotas in draft Connect `PlanVersion` records v4 monthly and v5 yearly. PR #296 adds a complete new draft set in v6 monthly and v7 yearly, preserving v1–v5. No historical plan or subscription snapshot is updated, and none of these drafts is active. Storage uses decimal SI bytes: 1 Mo = 1,000,000 bytes and 1 Go = 1,000,000,000 bytes. Each policy limit is therefore exactly reproducible; this does not claim the storage provider bills using the same unit. The v6/v7 limits are:

| Plan | Active catalog references | Commercial documents generated per UTC calendar month |
|---|---:|---:|
| CONNECT | 25 | 0 |
| OPERATIONS | 1,000 | 500 |
| BUSINESS | 10,000 | 3,000 |
| ENTERPRISE | 50,000 | 15,000 |

| Plan | Members | Establishments | Stored document bytes | Maximum bytes per file |
|---|---:|---:|---:|---:|
| CONNECT | 2 | 1 | 50,000,000 (50 Mo) | 2,000,000 (2 Mo) |
| OPERATIONS | 3 | 1 | 1,000,000,000 (1 Go) | 10,000,000 (10 Mo) |
| BUSINESS | 8 | 3 | 5,000,000,000 (5 Go) | 20,000,000 (20 Mo) |
| ENTERPRISE | 20 | 5 | 20,000,000,000 (20 Go) | 50,000,000 (50 Mo) |

The existing server quota path enforces catalog capacity and reserves/commits monthly commercial-document counts; PostgreSQL integration tests exercise those paths after activating a draft plan inside an isolated test transaction. The storage increment adds byte-capacity reservations to uploaded documents and generated receipt PDFs, commits only after storage verification, and releases only after object deletion succeeds. Failed deletion retains capacity; the storage reconciler retries deletion and reconciles quota state idempotently. Legacy stored documents are included through a one-time aggregate baseline on first use. These counters use canonical document `byteSize` metadata; they do not measure provider-billed bytes, object versions, multipart fragments, backups, or provider overhead. Annual subscriptions reset document counts by UTC month; storage capacity does not reset. New seed rows are conflict-checked rather than overwritten, and the historical-schema seed path defers UTC-month rows until the additive `period_basis` column exists.

At the time this quota-definition section was first recorded, the approved Connect capacities were represented in v4–v9 draft rows: 2/3/8/20 active members and 1/1/3/5 active establishments for CONNECT/OPERATIONS/BUSINESS/ENTERPRISE. The shared Membership/Establishment counting algorithm across product subscriptions is implemented in PR #303 and covered by PostgreSQL CI. See the dated activation evidence at the end of this document for the current state of v8/v9; v4–v7 remain historical drafts.

The add-on catalog v3 is likewise **DRAFT**, with no publication date and no checkout visibility. For OPERATIONS, BUSINESS and ENTERPRISE it records the approved monthly / annual (12×) values: one active member $3/$36, one establishment $8/$96, 5 GB storage $5/$60, 1,000 monthly commercial documents $3/$36, and 10,000 catalogue references $5/$60. Each component maps to a quota code and an exact integer quota amount; storage is 5,000,000,000 bytes. CONNECT receives no paid add-ons. These are policy prices still subject to marginal-cost validation; they are not activated prices or evidence of profitability. A third-party API request extension is deliberately absent because there is no reliable per-tenant usage meter to enforce or reconcile it. AI credits also remain outside this catalog.

The additive schema maps draft quota components to `(quotaCode, quotaAmount)` while keeping legacy price components nullable and unchanged. Existing active v1/v2 price rows and subscription snapshots are not edited. The quota mapping is descriptive at this stage: extension purchases do not increase effective quota until a later lifecycle tranche adds immutable subscription snapshots, entitlement application and payment-confirmation gates. Shared member and establishment capacity is implemented by PR #303; this does not activate any draft plan or extension.

## Explicitly not delivered or not activated

- At the time of the 2026-12-06 progress snapshot, new-plan quota enforcement was not active and v4–v9 were drafts. PR #303 implements shared organization-wide member and establishment counting across effective product subscriptions and issue #259 is closed; no ZAMUREK quota or product entitlement was published by that change. The v3 extension catalog is not published and has no effective runtime lifecycle. API and AI caps remain unimplemented; do not represent any draft cap as active. See the dated execution evidence below for the subsequent v8/v9 publication.
- Storage quota measures canonical document records, not provider billing. S3 object versions, orphan bytes until cleanup, backups, transfer, and infrastructure storage costs need separate operational cost measurement.
- Automated tenant/product cost metering, provider invoice reconciliation, and measured margin. The manual direct-cost evidence workflow is implemented in PR #299, but actual cost coverage remains `NOT_MEASURED` until real evidence is entered, independently reviewed, and reconciled.
- UBA or another PSP credentials, merchant agreement, fee schedule, live checkout, webhooks, capture, refunds, or settlement.
- Customer-borne PSP fee configuration. The owner has selected the intended payer, but the amount and calculation require the selected PSP's verified fee schedule; application also depends on the merchant contract and applicable law. The feature remains disabled/unimplemented until those inputs exist and are approved. A customer must be shown and accept the exact amount before any applicable payment.
- MYM Advisor commissions, attribution, ledger, accounting, or settlement. No agreement exists and this work is out of scope unless separately authorized by a future decision.
- ZAMUREK pricing, quotas, subscription behavior, or application changes.

## Cost evidence ledger — 2026-12-06

The platform-only cost evidence ledger is implemented by PR #299, merged at `0561fe74f62815607e6421ad013d62d66239a74d`. CI passed on the exact PR head (`0bb2690d7cecbabe6aaff0fd6a018b31abd626e5`, run [#47694942756](https://github.com/jupi-z/Monarque-Connect/actions/runs/47694942756)) and merge SHA (run [#47695973225](https://github.com/jupi-z/Monarque-Connect/actions/runs/47695973225)). It allows platform administrators to enter provider statement lines as pending evidence and requires independent review before direct-cost reporting. It does not connect a provider billing feed, independently prove source authenticity, allocate shared costs, or calculate contribution margin. Actual provider costs remain `NOT_MEASURED` until evidence is entered, reviewed and reconciled. The current production deployment does not contain PR #299; deployment remains pending the completion of the economic-policy tranche. No tariff, quota, checkout, PSP or MYM behavior is changed by PR #299.

## Compatibility and validation

- The extension-catalog tranche adds nullable quota mapping fields and an additive quota-component enum value; existing components remain valid with both fields null. The migration proof covers empty databases and supported upgrade baselines.
- Existing v1 `PriceVersion`, accepted quotes, subscription terms, invoices, payments, and historical promotion redemptions are preserved.
- Tariff PR #293 automated coverage includes exact monthly/annual catalog amounts; no discounts in new monthly and annual quotes; idempotent seeding and conflict detection; no promotion rows on the new quote path; renewal and add-on pricing pinned to the term's catalog version; legacy v1 renewal promotion and add-on price remain unchanged; and rejection of discounted price publication.
- PR #295 quota coverage checks catalog/document plan mapping, legacy version preservation, UTC-month annual-plan behavior, transaction limits, idempotent seeds, and conflict handling. PR #296 adds decimal byte mapping, file-size rejection, persisted baseline, concurrent reservations, release behavior, and quota reconciliation after revoked objects are deleted. PR-head and post-merge hosted CI both passed on the exact SHAs recorded above.
- PR-head CI: GitHub-hosted Backend CI run [#971](https://github.com/jupi-z/Monarque-Connect/actions/runs/47637633640) succeeded on `78a2a59833adf415816173af3a2028cbf4b617d3`.
- Post-merge CI: GitHub-hosted Backend CI run [#972](https://github.com/jupi-z/Monarque-Connect/actions/runs/47638668470) succeeded on merge commit `384de47141e26ea68278443eb3f03c7b63b71ebc`.
- The shared CI validation completed on both SHAs, including repository-configured Prisma, lint, typecheck, contract, PostgreSQL, integration/E2E, and production-build checks. No local test execution is claimed.

## PSP fee payer decision

The owner's requested payer is the customer, subject to verified PSP terms and legal/contractual permission. The RDC Central Bank's Instruction No. 42 Article 41(c) requires an acceptor to provide customers instructions on the payment process and all applicable fees; it does not itself establish that every merchant may add a surcharge. Accordingly, the application must not invent a fee or enable pass-through before the UBA agreement and fee schedule are available and reviewed. Current runtime: provider remains unconfigured and the pilot remains free.

## Production deployment — 2026-12-06

The validated Core `main` at `d6f5517f64f5855b43afb1ddc9c947ab887c4b25`
and frontend `main` at `e885d06eb49c50efcc8a61492275b7249c176b19` are now
deployed to the limited pilot. Evidence: Core post-merge CI
[run #47678929333](https://github.com/jupi-z/Monarque-Connect/actions/runs/47678929333),
Core image build [run #47680810697](https://github.com/jupi-z/Monarque-Connect/actions/runs/47680810697),
frontend CI [run #47678088833](https://github.com/jupi-z/Monarque-Connect-Frontend/actions/runs/47678088833),
and full frontend deployment bundle [run #47680811022](https://github.com/jupi-z/Monarque-Connect-Frontend/actions/runs/47680811022)
all succeeded on their exact SHAs. The deployment applied additive Prisma
migrations 85–86; `prisma migrate status` reports 86 migrations and an
up-to-date pilot database. Public readiness and principal application route
smokes passed, and all 23 shipped brand/icon SVGs matched their release
bundle hashes.

This is a technical pilot deployment, not commercial activation. The live
flags remain `PILOT_FREE_MODE=true`, provider `DISABLED`, and live billing
`false`; v4–v9 quota versions remain drafts. No PSP, checkout, paid plan,
overage, extension purchase, or MYM accounting was activated. No full
authenticated business-flow acceptance or cost/profitability proof is claimed.

## Cost coverage visibility — 2026-12-07

An additive platform-admin read endpoint, `GET /api/v1/platform/economics/cost-summary`, is being delivered to make the existing manually entered cost evidence easier to review across a period. It groups independently verified records by allocation scope and currency; it never adds different currencies together, allocates shared costs, or includes pending/rejected records in verified totals. It reports pending and rejected record counts and excludes records whose evidence period only partially intersects the requested window. It explicitly leaves contribution margin `NOT_MEASURED`. This endpoint is a review aid, not a provider billing feed, proof of evidence completeness, automatic resource-cost attribution, or profitability measurement. No billing activation or PSP configuration is involved.

PR #302 delivered the platform-admin cost-summary endpoint. Its PR-head and post-merge GitHub-hosted CI passed on the exact SHAs recorded in the PR and ADR addendum. The implementation was validated on a disposable PostgreSQL 17 database: all 89 migrations applied; the focused economic usage E2E suite passed 8/8; OpenAPI validation and contract suite passed 10/10; Prisma schema validation, lint, typecheck and build passed. This remains an evidence-review endpoint, not automated cost attribution or margin proof.

## Shared member and establishment capacity — 2026-12-07

PR #303, merged at `61fd237f7970725ee98cf38325650ca7a57e45e2`, implements the Core correction for issue #259. `Membership` and `Establishment` are organization-wide resources and are counted once from their active canonical rows. On a new activation/reactivation, the Core compares the resulting count with the **maximum effective capacity** among the organization's currently effective product subscriptions that explicitly define the corresponding capacity. It does not add product caps, allow a Connect cap to override a larger active product cap, or grant any product module permission. Per-product quotas, subscriptions, suspensions and entitlement resolution remain isolated; the legacy `resolveEffective(organizationId)` resolver is unchanged. Existing users, establishments, subscriptions and quota ledger rows are not rewritten.

The capacity check locks the organization row inside the caller's PostgreSQL transaction. Organization creation, establishment creation, invitation acceptance, membership reactivation and subscription lifecycle changes use the same lock order, so concurrent resource creation cannot exceed the shared cap across application instances. Quota reads report the shared active count and effective maximum for these two resource codes; other resource consumption remains product-scoped. No migration is introduced. A PostgreSQL integration test covers Connect cap 1 versus active ZAMUREK cap 3, the non-additive result, concurrent site creation and rejection beyond the shared capacity. GitHub-hosted full validation passed on implementation SHA `050049dbe7b9dffcf789f359d67d6605904ab4e5` (runs [#47719542486](https://github.com/jupi-z/Monarque-Connect/actions/runs/47719542486) and [#47719675040](https://github.com/jupi-z/Monarque-Connect/actions/runs/47719675040)), documentation PR-head SHA `8a5b240f77f29ab4926c67b0a751ed2dc6c552e4` (run [#47722484829](https://github.com/jupi-z/Monarque-Connect/actions/runs/47722484829)), final PR-head SHA `e4a60513bde14480e3475a7254202dbc9a63ea7a` (run [#47724018694](https://github.com/jupi-z/Monarque-Connect/actions/runs/47724018694)), and post-merge on `main` (run [#47725411624](https://github.com/jupi-z/Monarque-Connect/actions/runs/47725411624)).

This resolves the shared-capacity algorithm and write-path mismatch; it does **not** activate Connect plan versions v4–v9 or publish ZAMUREK plans. Those catalog versions remain drafts pending separate compatibility, data and commercial activation review. Product modules remain permission-gated independently of shared capacity. Deployment is not included in this increment.

## Product-scoped business workload counts — 2026-12-07 — IMPLEMENTED / TESTED

The platform-only organization usage report now uses schema version 2 with period-scoped counts of canonical product-tagged rows: sales orders and invoices by `createdAt`, payments by `recordedAt`, confirmed POS sales by `confirmedAt`, and cash/inventory movements by `occurredAt`. Counts are grouped by the persisted `productCode` and organization, over the report's half-open UTC interval `[from, toExclusive)`. They do not use client-supplied product scope, expose record identifiers or amounts, or infer unique transactions, revenue, provider consumption, costs, or margin. Separate domain rows may represent parts of one business transaction and must not be summed into a transaction total.

These counters improve workload visibility for Connect and ZAMUREK while preserving the existing report's organization-shared member/establishment attribution. They are operational indicators only: no quota is enforced, no draft plan is activated, no price or historical record is changed, and provider costs and contribution margin remain `NOT_MEASURED` unless independent direct-cost evidence has been verified. Quote rows and organization-level purchasing/expense/project records are deliberately excluded where the schema does not provide an unambiguous product owner. The response and OpenAPI both expose the same required fields; the schema version was incremented because the nested response contract is strict.

Validation on the implementation branch: lint, typecheck, Prisma validation, OpenAPI and contract validation passed. The focused E2E suite passed 8/8 against an isolated PostgreSQL 17 database after all 89 migrations were applied from an empty database. The test verified Connect and ZAMUREK counts, the half-open time boundary, and cross-organization isolation. No migration was added. PR #305 was merged at `57161d5f29484e25ba2db02ecc250351ba0cec98`; GitHub-hosted PR CI succeeded on exact head `879573eb53ca2b5a295732f88b28da896004e460` in run [#47736192799](https://github.com/jupi-z/Monarque-Connect/actions/runs/47736192799), and post-merge CI succeeded on the merge SHA in run [#47737567820](https://github.com/jupi-z/Monarque-Connect/actions/runs/47737567820). Both runs completed the validation job successfully; the repository is private again.

## Effective quota visibility — IMPLEMENTED / TESTED

PR #306 merged the current-effective-quota view into the platform-only usage report at `5a77bad255ec0a04ea0d08bf16c2b8dcd0e61913`. The report uses the canonical `QuotaService`, reports product-scoped tracked quota use and per-file maxima separately, and deduplicates shared member/establishment capacities at organization scope. Values are evaluated at `measuredAt`; the requested historical activity interval does not imply historical quota snapshots. Draft plan versions are excluded, missing definitions are not interpreted as unlimited, and shared capacities are not summed across products. This read-only report does not activate plans, quotas, add-ons, billing or payments. GitHub-hosted PR validation passed on head `18c3cd3048cf6a6d37472f7d5f794c993d2158de` in run [#47741290807](https://github.com/jupi-z/Monarque-Connect/actions/runs/47741290807). The automatic post-merge `push` run [#47742427071](https://github.com/jupi-z/Monarque-Connect/actions/runs/47742427071) could not start because GitHub reported an account payment/spending-limit block; a manual `workflow_dispatch` then passed the same full job on the exact merge SHA in run [#47742618452](https://github.com/jupi-z/Monarque-Connect/actions/runs/47742618452). The repository was restored to private after both validations.

## Economic cost categorization — IMPLEMENTED / TESTED

PR #307 merged at `b983638239911c26991125b4b7d2e635f6dd9ff5`. It adds an optional immutable category to manually entered cost evidence, with old rows mapped to `UNSPECIFIED`, and reports the category without combining currencies. GitHub-hosted PR CI passed on head `48b2d53aba3a85701791d35dd1d9ed39b10d0a99` in run [#47750002707](https://github.com/jupi-z/Monarque-Connect/actions/runs/47750002707). The automatic post-merge run [#47751087739](https://github.com/jupi-z/Monarque-Connect/actions/runs/47751087739) could not start because the account spending limit blocked runner startup; manual full validation passed on the exact merge SHA in run [#47751196653](https://github.com/jupi-z/Monarque-Connect/actions/runs/47751196653). The repository was restored to private after validation. Categorization does not provide provider telemetry, source completeness, shared-cost attribution or profitability measurement. Revenue and contribution margin remain `NOT_MEASURED`; no PSP, tariff, plan, quota or payment flow is activated.

## Shared cost attribution — IMPLEMENTED / TESTED

PR #308 adds an auditable allocation workflow for positive, independently verified shared cost records. An allocation names one organization and product, includes a documented rationale, reserves capacity while pending review, and requires a different platform administrator to verify or reject it. PostgreSQL serializes allocations on the source row and prevents pending plus verified allocations from exceeding the source amount. Rejected allocations release their reservation; source and allocation evidence remain append-only. Only verified allocations are attributed to the organization/product report; unallocated shared cost is reported as the residual. The additive migration is `20261207110000_economic_shared_cost_allocations`.

GitHub-hosted PR validation passed on exact PR head `c045c656116c07fa9ec75f1e2d404a5e3b63aecd` (run [#47758056060](https://github.com/jupi-z/Monarque-Connect/actions/runs/47758056060), final attempt 2). Full validation also passed on that exact SHA in run [#47758285848](https://github.com/jupi-z/Monarque-Connect/actions/runs/47758285848). PR #308 was squash-merged at `272a839222e77c13b83950a349c63b472c990bfa`; the automatic push run [#47761007338](https://github.com/jupi-z/Monarque-Connect/actions/runs/47761007338) could not start because of GitHub's account spending-limit block, then full GitHub-hosted post-merge validation passed on the exact merge SHA in workflow-dispatch run [#47761163942](https://github.com/jupi-z/Monarque-Connect/actions/runs/47761163942). The repository was restored to private and verified private after the run.

Platform overhead, negative provider credits, automatic allocation formulas and provider integrations remain outside this increment. Allocations do not establish complete cost coverage or measure contribution margin. Actual source costs remain manually evidenced; cost coverage and contribution margin are still `NOT_MEASURED` until evidence is complete, reviewed and reconciled. This work does not activate tariffs, quotas, extensions, checkout, PSP fees or customer billing.

## Tariff v2 migration delivery — IMPLEMENTED / TESTED

On 2026-12-07, a read-only request to the production billing catalog returned only FairScale catalog v1 (the legacy USD 15/45/180 monthly prices and promotion fields), while `main`'s seed contained approved v2 prices (USD 25/55/150 monthly with no discounts). The deployment image runs `prisma migrate deploy` but does not run `db:seed`, so a seed-only catalog change did not reach existing databases. This was a catalog persistence gap; checkout remains blocked by `PILOT_FREE_MODE`, and no payment or subscription was activated by this observation.

PR #310 adds additive migration `20261207130000_publish_connect_tariff_v2`. It publishes the approved Connect v2 catalog rows in the database, which the application image's migration step can apply without relying on `db:seed`. Monthly prices are CONNECT $0, OPERATIONS $25, BUSINESS $55 and ENTERPRISE $150; annual prices are exactly 12 times the monthly price. New rows have no welcome or annual discount. Paid-plan establishment add-ons are $8 monthly or $96 annually. Checkout and paid activation remain disabled by pilot-free controls.

The migration validates exact existing v2 row values and uses the actual persisted price-version key when inserting establishment components, so an idempotent price insert cannot leave a component pointing at a different or absent UUID. The migration proof covers an empty database and supported upgrade baselines; it also simulates an already-current schema whose v1 catalog exists without v2, applies the migration, confirms all eight v1 prices and their six add-on snapshots are unchanged, verifies exact v2 prices/add-ons, and reruns the seed idempotently.

PR #310 was squash-merged at `543a1c5ecc257143da538ac3172f189761578cbe`; PR head `64de35a79aaef605117227b466da9564c6dada74`. GitHub-hosted PR validation passed on that exact head in [Backend CI run #47768393955, attempt 3](https://github.com/jupi-z/Monarque-Connect/actions/runs/47768393955). The automatic post-merge push run [#47771385264](https://github.com/jupi-z/Monarque-Connect/actions/runs/47771385264) was blocked before runner startup by the account payment/spending limit. Full GitHub-hosted validation then passed on the exact merge SHA in [workflow-dispatch run #47771533530](https://github.com/jupi-z/Monarque-Connect/actions/runs/47771533530), including the migration proof. The repository was returned to private and verified private after validation.

This migration has been deployed to the pilot production Core at `main@49a2ac1fd2e472cdf824335d1a0cbe18b21b36a7` on 2026-12-07. The GitHub-hosted image build [#47779857006](https://github.com/jupi-z/Monarque-Connect/actions/runs/47779857006) completed successfully; its artifact SHA-256 was verified before loading on the VPS. The API and events worker now use the image tagged with that exact SHA. Prisma reports 92 migrations found and the production database up to date, including additive migration `20261207130000_publish_connect_tariff_v2`.

Post-deployment checks returned `200` for `/api/v1/health/live`, `/api/v1/health/ready`, the frontend root and `/icon.svg`; an unauthenticated request to `/api/v1/organizations` returned `401`. A read-only request to `/api/v1/billing/catalog` reported catalog version 2 with eight expected plan-period entries: CONNECT USD 0, OPERATIONS USD 25, BUSINESS USD 55 and ENTERPRISE USD 150 monthly, and annual amounts exactly twelve times monthly. Every v2 row has `welcomeAmountMinor = baseAmountMinor` and `annualDiscountAmountMinor = 0`; v2 establishment add-ons are USD 8/month or USD 96/year. Historical v1 rows remain stored and retain their original values for existing subscription, quote, invoice, payment, and promotion snapshots; the active catalog API returns only the latest effective version, and no historical snapshot was rewritten.

Pilot safeguards were verified after deployment: `PILOT_FREE_MODE=true`, `FAIRSCALE_BILLING_PROVIDER=DISABLED`, and `FAIRSCALE_BILLING_LIVE_ENABLED=false`. Therefore no checkout, PSP transaction, surcharge, or customer fee collection is active. The approved policy that customers bear PSP fees when contractually and legally permitted is not an operational fee configuration: UBA/provider terms and the applicable fee schedule remain unverified. This deployment does not complete quota/add-on activation, automated provider cost ingestion, cost coverage, contribution-margin measurement, or commercial release gates.

### Production ingress correction — 2026-12-07

The first public-edge verification after the `49a2ac1` release exposed a routing drift: the active API image (`monarque-connect-api:49a2ac1fd2e472cdf824335d1a0cbe18b21b36a7`) listened on loopback port `3410`, while the Nginx `/api/v1/` upstream still targeted port `3419`, an older candidate image. Direct checks of the active release returned the expected eight version-2 plan-period rows; the public domain returned 16 rows, mixing v1 and v2. This was an ingress mismatch, not a tariff-data or migration failure.

The Nginx API upstream was changed to `127.0.0.1:3410` after the active release passed readiness. `nginx -t` succeeded, Nginx reloaded, and the public production domain then returned HTTP 200 for live/ready, exactly eight catalog rows all at version 2, the approved monthly prices, six v2 establishment add-ons, and HTTP 401 for an unauthenticated organization request. The frontend root continued returning HTTP 200. The prior Nginx file was retained outside `sites-enabled`; no business data or billing configuration changed. This correction did not activate checkout, PSP fees, paid subscriptions, or quotas.

The deployed API implementation already had a PostgreSQL-backed E2E assertion for the eight-row current catalog. `npm run pilot:production-smoke` now provides a repeatable, read-only check through the public Nginx edge, including tariff and authentication assertions. A later release must keep the Nginx upstream aligned with its configured API port and rerun this check after the switch.

## Measurement coverage inventory — IMPLEMENTED / TESTED

The platform-only organization usage response now exposes a versioned `measurementCoverage` inventory. Each entry identifies the metric, attribution scope, measurement window, actual source, and limitation. It distinguishes canonical Core counts and effective quota state from provider-billed storage, outbound third-party API calls, compute time, network egress, backups, and B2B usage, which remain `NOT_MEASURED`. Cost evidence changes to `PARTIALLY_MEASURED` only when independently reviewed direct evidence or shared allocations exist for the requested window; manual evidence does not establish complete provider-bill coverage. The legacy `unmeasuredResources` field remains with its existing `API_REQUESTS` code for compatibility.

This is an internal reporting/contract increment only: no database migration, tariff, plan, quota, checkout, PSP, or customer billing behavior changes. `schemaVersion` is 6 because the response contract adds the required matrix. It does not calculate profitability or treat logical document bytes as provider-billed bytes. The source inventory and limitations are documented in ADR-Connect commercial policy and this progress record. PR #315 head `98fad396b50a8ade6b5d8554c0ceff07861439cd` passed GitHub-hosted validation in [run #47811115554](https://github.com/jupi-z/Monarque-Connect/actions/runs/47811115554); post-merge validation passed on `main@34e4119acbb318a9f5631bd2cc2aa3e500413e26` in [run #47812668765](https://github.com/jupi-z/Monarque-Connect/actions/runs/47812668765). Production deployment is tracked separately below.

## Quota publication — IMPLEMENTED / TESTED / DEPLOYED

The production database was inspected read-only on 2026-12-07 before deployment. It had 92 completed migrations through `20261207130000_publish_connect_tariff_v2`, zero incomplete migrations, and no Connect plan-version rows v8/v9. The four Connect plans had historical v1 and tariff-aligned v2/v3 snapshots; active/trial subscriptions referenced only v1. Migration `20261207140000_activate_connect_resource_quotas` had correctly returned without publishing rows because deployment applies migrations but does not run the broad reference-data seed. The earlier empty-database migration proof did not exercise this populated-database path.

PR #316 adds the forward-only migration `20261207150000_seed_connect_resource_quota_versions`. For a populated database with all eight published USD baselines v2/v3 and no v8/v9 rows, it creates the eight new plan versions, copies their module snapshots, inserts six approved quotas per version (48 total), validates the result, and publishes them. It does not alter subscriptions or historical plan versions, prices, quotes, invoices, or payments. A truly empty database remains compatible with the post-migration seed path; incomplete baselines, partial candidates, conflicting limits, and incompatible publication state fail the migration. The hosted migration proof simulates the deployment's seed-omission upgrade path.

PR #316 was squash-merged at `2f6680c304e7229fc98ca582f00ae5da933ae6ed`. GitHub-hosted PR validation passed on exact head `b76c3372cd4dc6156e1c53f262e2f490790bcb41` in [run #47817634331](https://github.com/jupi-z/Monarque-Connect/actions/runs/47817634331). The automatic post-merge push run [#47819324237](https://github.com/jupi-z/Monarque-Connect/actions/runs/47819324237) was blocked before runner startup by the GitHub spending-limit issue; the complete manual main validation passed on the exact merge SHA in [run #47819539843](https://github.com/jupi-z/Monarque-Connect/actions/runs/47819539843). The GitHub-hosted image build passed on the same SHA in [run #47821485681](https://github.com/jupi-z/Monarque-Connect/actions/runs/47821485681). Its private draft-release asset was checksum-verified as `864bec5864b6a667de32f2de9b32f531c7c8d47ef6e49480ef3542b58e1913f6` before import. Repository visibility was restored to private after each hosted run and is private.

The release was deployed to the pilot VPS from image `monarque-connect-api:2f6680c304e7229fc98ca582f00ae5da933ae6ed`. The release has a durable Compose file and environment file under the SHA-versioned release directory; the previous API remains available on its old port for rollback, the previous worker is stopped, and the prior Nginx configuration is retained at `/opt/monarque-connect-pilot/backups/nginx/monarque-connect-pilot-before-2f6680c304e7229fc98ca582f00ae5da933ae6ed.conf`. Nginx was validated with `nginx -t`, reloaded, and now routes the public API to port `3420`.

Post-deployment database checks report 94 completed migrations, zero incomplete migrations, the new quota migration present, eight active v8/v9 plan versions and exactly 48 quota rows (six per version). Existing subscription rows are unchanged and remain pinned to v1: two active and one canceled CONNECT, one trialing ENTERPRISE and one active ENTERPRISE. The public read-only production smoke passes: health and readiness return HTTP 200; the public catalog exposes the eight v2 tariff entries with no discounts and six establishment add-ons; unauthenticated organization access is denied; the frontend root returns HTTP 200. Candidate and previous API catalog responses were compared before cutover and matched. Pilot safeguards remain `PILOT_FREE_MODE=true`, `FAIRSCALE_BILLING_PROVIDER=DISABLED`, and `FAIRSCALE_BILLING_LIVE_ENABLED=false`. No payment, surcharge, subscription, or business transaction was initiated.

These versions establish the approved Connect limits for new subscriptions and complimentary grants. Existing subscriptions remain on their historical snapshots. Publishing quotas does not activate checkout, paid billing, extensions beyond the existing establishment add-on, PSPs, customer surcharges, or MYM accounting. Third-party API and AI consumption are not metered as chargeable quotas, and the remaining cost/revenue coverage and commercial release gates remain open.

## Pilot VPS memory cleanup — VERIFIED

After a VPS restart, the provider dashboard had shown memory at 92%. The live container inventory identified 14 running but unrouted Monarque Connect containers: old frontend instances and three API candidate releases. Nginx routed only to frontend port `3454` and API port `3410`; none of the old containers received production traffic. Their aggregate live memory was approximately 1.5 GiB in the before/after host readings. They were stopped without deleting containers, images, releases, or rollback assets. The active application processes remained available; memory changed from 3.2 GiB used / 4.6 GiB available to 1.7 GiB used / 6.0 GiB available before the new release, and was 2.3 GiB used / 5.5 GiB available after deployment. The new API and worker both remain at zero restarts, and the public readiness smoke passes. This is a point-in-time observation, not a hosting-provider 24-hour trend or a capacity guarantee. Stopped containers use the `unless-stopped` policy and are not expected to restart automatically; rollback images and prior API container were retained.
