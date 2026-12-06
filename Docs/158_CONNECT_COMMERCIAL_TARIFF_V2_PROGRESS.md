# Connect commercial tariff v2 — implementation evidence

**Tariff status:** IMPLEMENTED and TESTED in PR #293; merged to `main` at `384de47141e26ea68278443eb3f03c7b63b71ebc`.
**Resource quota status:** implementation in progress in the current PR; exact PR-head CI evidence will be recorded after the hosted checks complete.

**Scope:** Monarque Connect FairScale tariff only.
**No live billing activation, provider configuration, deployment, or historical repricing is included.**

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

This follow-up adds product-scoped quota rows only to new **DRAFT** Connect `PlanVersion` records (v4 monthly and v5 yearly). They are not active entitlements yet. Published v1–v3 records and subscription snapshots are not updated. The current draft limits are:

| Plan | Active catalog references | Commercial documents generated per UTC calendar month |
|---|---:|---:|
| CONNECT | 25 | 0 |
| OPERATIONS | 1,000 | 500 |
| BUSINESS | 10,000 | 3,000 |
| ENTERPRISE | 50,000 | 15,000 |

The existing server quota path enforces catalog capacity transactionally and reserves/commits rendered commercial documents; PostgreSQL integration tests exercise these behaviors after activating the draft plan inside an isolated test transaction. Annual subscriptions still reset the document quota by UTC calendar month. New seed rows are conflict-checked rather than overwritten, and the historical-schema seed path defers UTC-month rows until the additive `period_basis` column exists.

Membership and establishment caps are deliberately not copied into these versions: those resources are shared by products, and their allocation remains unresolved in [issue #259](https://github.com/jupi-z/Monarque-Connect/issues/259). Activating incomplete plan versions could either reject all member invitations (missing quota) or incorrectly constrain a cross-product tenant. Consequently, catalog/document limits are **configured in draft but not live-enforced for the approved tariff** until the shared-capacity policy is resolved and plan activation is reviewed. Storage byte limits, file size caps, third-party API usage, AI credits, provider-cost attribution and measured margin remain unimplemented or unmeasured.

## Explicitly not delivered or not activated

- New plan quota enforcement for members, establishments, storage, third-party API use, or AI. Existing plan versions and behavior are preserved. Shared Membership/Establishment allocation remains unresolved by [issue #259](https://github.com/jupi-z/Monarque-Connect/issues/259); do not represent those target caps as runtime-enforced limits yet.
- Tenant/product cost metering, provider invoice reconciliation, and measured margin. Costs remain `NOT_MEASURED`; the tariff catalog alone is not evidence that the offers are profitable or ready for general sale.
- UBA or another PSP credentials, merchant agreement, fee schedule, live checkout, webhooks, capture, refunds, or settlement.
- Customer-borne PSP fee configuration. The owner has selected the intended payer, but the amount and calculation require the selected PSP's verified fee schedule; application also depends on the merchant contract and applicable law. The feature remains disabled/unimplemented until those inputs exist and are approved. A customer must be shown and accept the exact amount before any applicable payment.
- MYM Advisor commissions, attribution, ledger, accounting, or settlement. No agreement exists and this work is out of scope unless separately authorized by a future decision.
- ZAMUREK pricing, quotas, subscription behavior, or application changes.

## Compatibility and validation

- No Prisma schema change or database migration is required for the additional catalog rows.
- Existing v1 `PriceVersion`, accepted quotes, subscription terms, invoices, payments, and historical promotion redemptions are preserved.
- Tariff PR #293 automated coverage includes exact monthly/annual catalog amounts; no discounts in new monthly and annual quotes; idempotent seeding and conflict detection; no promotion rows on the new quote path; renewal and add-on pricing pinned to the term's catalog version; legacy v1 renewal promotion and add-on price remain unchanged; and rejection of discounted price publication.
- Resource quota coverage in the current PR checks plan/version mapping, legacy version preservation, UTC-month annual-plan behavior, transactional limit enforcement, idempotent seed behavior, and safe conflict handling. Hosted CI result is pending.
- PR-head CI: GitHub-hosted Backend CI run [#971](https://github.com/jupi-z/Monarque-Connect/actions/runs/47637633640) succeeded on `78a2a59833adf415816173af3a2028cbf4b617d3`.
- Post-merge CI: GitHub-hosted Backend CI run [#972](https://github.com/jupi-z/Monarque-Connect/actions/runs/47638668470) succeeded on merge commit `384de47141e26ea68278443eb3f03c7b63b71ebc`.
- The shared CI validation completed on both SHAs, including repository-configured Prisma, lint, typecheck, contract, PostgreSQL, integration/E2E, and production-build checks. No local test execution is claimed.

## PSP fee payer decision

The owner's requested payer is the customer, subject to verified PSP terms and legal/contractual permission. The RDC Central Bank's Instruction No. 42 Article 41(c) requires an acceptor to provide customers instructions on the payment process and all applicable fees; it does not itself establish that every merchant may add a surcharge. Accordingly, the application must not invent a fee or enable pass-through before the UBA agreement and fee schedule are available and reviewed. Current runtime: provider remains unconfigured and the pilot remains free.
