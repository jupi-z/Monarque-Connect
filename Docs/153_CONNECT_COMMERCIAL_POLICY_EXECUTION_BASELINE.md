# Connect commercial policy — implementation baseline

**Baseline captured at Core `main` `684f0d2179f5931ebe2025f63b1c28d3946135ce`; an additive quota period-basis change is proposed separately.** This report records code and repository state, not commercial activation or a profitability finding. See [quota period-basis contract](154_QUOTA_PERIOD_BASIS.md); commercial limits remain inactive until their enforcement and compatibility gates pass.

Normative decision: [ADR — Monarque Connect commercial policy](ADR_CONNECT_COMMERCIAL_POLICY_2026-12-05.md). For future Connect offers it takes precedence over incompatible historical pricing text. Historical subscriptions, quotes, invoices, payments and price snapshots remain unchanged.

## Verified current state

| Area | Evidence in code at baseline | Finding and compatibility constraint |
|---|---|---|
| FairScale plan prices | `prisma/seed.ts` (`fairScalePriceVersions`, lines 126–134) seeds OPERATIONS at USD 15/month, BUSINESS at USD 45/month, ENTERPRISE at USD 180/month, with welcome and annual discount amounts. | These are existing catalog rows, not the approved future grid. Do not edit a published version or rewrite an accepted quote/financial snapshot. Introduce future versions only after the usage/cost baseline and catalog-contract changes are ready. |
| Discount execution | `src/billing/billing.service.ts` (lines 17–18, 58–67, 189–213) reserves `WELCOME_MONTHLY15` or `ANNUAL20` while creating quotes and passes them to `calculateFairScaleQuote`. `src/billing/fairscale-pricing.ts` applies the stored discount amounts. | Removing promotions requires a new-version/no-discount path in quote creation, not just hiding a frontend control. Existing quote/redemption rows stay auditable and unchanged; no retroactive repricing. |
| Public Billing contract | `BillingService.catalog()` in `src/billing/billing.service.ts` serializes `welcomeAmountMinor` and `annualDiscountAmountMinor`. Billing quotes persist discount and promotion snapshots (`prisma/schema.prisma`, `BillingQuote` and `BillingQuoteLine`). | Consumers may depend on these fields. Preserve old API behavior for existing versions; define an additive or version-aware contract before changing the response. |
| Plan capacity | `prisma/seed.ts` (lines 91–122) currently defines CONNECT/OPERATIONS/BUSINESS/ENTERPRISE at 5/15/50/500 users and 1/3/10/100 establishments. | The approved target is 2/3/8/20 members and 1/1/3/5 establishments. Existing plan versions and pilot entitlements must not be silently tightened. A new plan version plus explicit migration/consent policy is required. |
| Quota foundation | `src/entitlements/quota.service.ts`; `OrganizationQuotaUsage`, `QuotaReservation`, `QuotaLedger` in `prisma/schema.prisma`; `prisma/migrations/20261012000000_add_quota_reservations/migration.sql`. | PostgreSQL already stores atomic usage/reservations and an append-only operation ledger scoped by organization, product, quota and period. `QuotaService` is used by membership and establishment operations (`src/tenancy/invitation.service.ts`, `src/tenancy/organization.service.ts`). Current configured quotas are only `MAX_USERS` and `MAX_ESTABLISHMENTS`; no storage/document/API/transaction/media counters were found in the current plan catalog. |
| Legacy quota exception | `src/entitlements/quota.service.ts` (lines 63, 122, 168, 235) bypasses `MAX_USERS` for verified paid FairScale customers; `tests/entitlements/quotas.integration.test.ts` includes that behavior. | Preserve it for existing versions and existing customers during transition. New Connect plan versions must use the approved caps without inheriting the bypass; implement behind version-aware rules and prove legacy compatibility. |
| Product isolation | Quota usage, reservations and ledgers include `productCode`; resolver calls are product-scoped. Billing quote/catalog flows currently use the Connect legacy product code. | Keep Connect and ZAMUREK subscriptions and commercial rights independent. Do not sum the products' plan entitlements or bill the same shared resource twice. Shared-cost allocation is an accounting measure, not an entitlement grant. |
| Resource evidence | `src/documents/document.service.ts` persists document `byteSize` and tenant scope; `src/documents/s3-storage.adapter.ts` verifies actual upload size/checksum and accepts an individual object up to 5,000,000,000 bytes. | There is no plan-level aggregate storage meter or evidence that the ADR's per-file/storage allowances are enforced. Introduce aggregate measurement and enforcement additively; don't turn the adapter's technical ceiling into a commercial allowance. |
| Cost attribution | No tenant/product cost ledger or provider-cost import/measurement path was found in `src/` or `prisma/schema.prisma`; quota usage records quantity, not infrastructure cost. The existing Intelligence metrics are business KPIs. | Hosting, database, object storage/traffic, support, PDF, event processing, external services, payment/FX and shared network costs remain `NOT_MEASURED` until invoices or metered provider data are supplied and allocated. No margin or break-even claim is currently supported by repository evidence. |
| Pilot and payments | `src/billing/billing-mode.ts` rejects commercial checkout when `PILOT_FREE_MODE` is enabled. The approved ADR says keep `FAIRSCALE_BILLING_PROVIDER=DISABLED` and PILOT free mode until the separate release gates. | Preserve the free 90-day pilot: no required payment and no automatic paid conversion. UBA remains pending; do not configure or call a live PSP. |
| PSP fees | A provider port exists (`src/billing/billing-provider.port.ts`), but no approved live PSP is configured and no fee-policy/pass-through control was found in the FairScale quote contract. | A future fee must be server-configured, versioned and shown before explicit consent; apply it only when the payment network, contract and applicable law allow it. Do not add a fee, PSP call or payment behavior in the baseline lot. |
| Partner accounting | No MYM Advisor partner commission ledger or settlement workflow was found in the Core schema/services. | ADR's 20% target (maximum 25% subject to terms) is a proposal, not a signed agreement or payment instruction. Any later implementation is Connect-only, based on eligible receipts reconciled after refunds/fees, and must not include ZAMUREK or third-party principal. |

### Contract and schema risks to address before catalog publication

1. `PriceVersion` stores mandatory welcome/annual-discount fields; `BillingService` currently selects annual promotion by billing period. A new no-discount catalog must explicitly produce zero discounts and no active promotion status/code while remaining readable by old clients.
2. `PlanVersion` and `PriceVersion` have global uniqueness declarations on `(planCode, version)` and `(planCode, version, billingPeriod)` alongside product-scoped IDs. Review product-scoped uniqueness before expanding same-code catalogs; resolve additively and check for collisions before adding constraints.
3. Quota periods currently derive from the subscription billing period in `QuotaService`. New usage allowances must use UTC calendar-month periods independently of monthly/yearly payment terms as required by the ADR; capacity quotas remain non-periodic.
4. Establish exact semantics and server-side enforcement points for active members, active establishments, active catalog references, stored/reserved bytes, monthly generated documents, third-party API calls, AI credits, transaction/media traffic, and global concurrency/rate limits before assigning any allowance.
5. Cost observations need source, invoice/measurement interval, currency, allocation rule/version, tenant/product attribution confidence and reconciliation status. Unknown and shared cost must remain visible as unmeasured/unallocated; no secrets or personal data belong in metrics.

## Inter-product alignment

ZAMUREK ADR-0029 is merged on `main` commit `280093bf7d2e1e621afe0d4041deb51e49f424b4` (PR #22, head `d2c4ceff88a480e3ceb8b994b710b74dcc3174b5`). Its target is ZAMUREK-specific: DEPART/ACTIVITE/CROISSANCE USD 19/39/79, annual exactly twelve monthly payments, no discounts, and separate quotas/add-ons. It explicitly excludes MYM Advisor from ZAMUREK and leaves publication gated on measured costs and other release evidence. This Connect policy does not change that catalog, activate ZAMUREK commercial behavior, or settle shared-capacity issue #259.

At this baseline, Core PRs #276 and #277 remain open on dependent branches; PR #277 changes ZAMUREK catalog entitlement/seed behavior. They are not merged or rebased by this report. Other open work includes Core #247, #253 and #260. ZAMUREK PR #14 is open and contains earlier product pricing documents; ADR-0029 itself says to reconcile it in a separate handoff/documentation lot. Do not merge or overwrite that work as part of this baseline.

Core issue [#259](https://github.com/jupi-z/Monarque-Connect/issues/259) is still `OPEN`: it documents that shared Membership/Establishment writes currently default to the legacy Connect quotas and asks for an explicit cross-product capacity model. Neither ADR decides whether such shared capacity is the maximum, a product allocation, or another model. This blocks activating the new member/site caps for dual-product organizations; `ECON-2` must preserve current behavior for those shared resources until the owner-approved capacity contract is resolved. It does not block implementing independently attributable meters. Issues [#257](https://github.com/jupi-z/Monarque-Connect/issues/257) and [#258](https://github.com/jupi-z/Monarque-Connect/issues/258) remain unapproved bundle studies; no bundle pricing or cross-product entitlement is part of this plan.

## Ordered implementation plan

Each lot is a separate, small PR. The lot must pass its relevant GitHub-hosted CI and compatibility checks before the next lot starts. Migrations are additive, and catalog activation remains separately gated.

| Lot | Scope | Required proof / boundary |
|---|---|---|
| **ECON-1 — Baseline and measurement** | Inventory all metered paths and provider cost sources; define cost attribution and unmeasured states; internal low-cardinality usage/cost reporting contract. Reuse quota ledgers for existing counts; do not create a duplicate quota ledger. | Source-backed inventory; tenant/product attribution and shared-cost rules; no PII/secrets; report distinguishes measured from unknown. External bills/data remain `NOT_MEASURED` until actually provided. |
| **ECON-2 — Resource quotas** | This change proposes the additive `QuotaPeriodBasis` foundation; remaining: versioned tenant/product limits, atomic monthly-UTC usage counters, consented prepaid extensions, cost reservations, bounded work and reconciliation. | Foundation test covers UTC month basis; full lot still requires PostgreSQL races/retries, commit/release, recovery, tenant/product isolation and legacy compatibility. Do not automatically charge overages or interrupt already committed financial transactions. |
| **ECON-3 — FairScale catalog** | Publish future Connect plan/price versions for CONNECT 0, OPERATIONS 25, BUSINESS 55, ENTERPRISE 150 USD monthly; annual at exactly 12×; no discounts/promotions for new versions. Add/version extension components without editing history. | Contract and frontend compatibility; tests for all quote paths, annual/monthly, renewal/change and idempotency; snapshots unchanged; pilot free mode and live provider disabled. Pricing publication/paid conversion is not enabled by this lot. |
| **ECON-4 — Lifecycle and frontend** | Display limits and measured usage, warnings, explicit extension/upgrade consent and safe downgrade behavior; align OpenAPI and frontend. | No client-authoritative limits/prices, no surprise billing, no deletion on downgrade, accessible and end-to-end tested. |
| **ECON-5 — Connect partner accounting** | Connect-only referral attribution, eligible-receipt basis, refund/chargeback correction and auditable payable calculation. | No payout or partner activation absent a signed agreement and lawful payment route. Never include ZAMUREK, taxes or third-party principal. |
| **ECON-6 — Commercial gates** | Cost and load evidence for each plan/add-on/channel; normal and stress margin; aggregate free budget; security, support, legal and payment gates. | `NOT_RUN` or failed evidence blocks only the affected commercial activation; it does not block the free pilot or ordinary deployment unless a separate safety issue requires it. UBA/live PSP remains external-pending. |

## Current acceptance status

| Gate | Status | Evidence / reason |
|---|---|---|
| Approved Connect price schedule recorded | `ACCEPTED` | ADR merged via PR #284; target amounts are 0/25/55/150 USD monthly. |
| Runtime catalog matches new prices and has no promotions | `PENDING` | Current seed and quote path still implement old prices/promotions. |
| Resource limits match approved plan targets | `PENDING` | Existing catalog versions use different values; do not rewrite them. |
| Tenant/product resource usage coverage | `PARTIAL` | Membership and establishment quotas exist; broader resource meters are absent. |
| Actual costs and contribution margin measured | `NOT_MEASURED` | No provider bill import/attribution evidence in the repository; actual bills/usage source required. |
| Free pilot remains unbilled | `IMPLEMENTED` | Billing mode guard exists; verify deployment configuration separately before any release. |
| Live PSP/UBA | `EXTERNAL_PENDING` | UBA response pending; no PSP activation authorized. |
| Configurable PSP-fee policy | `PENDING` | No runtime contract for conditional fee pass-through; design later and keep disabled until the PSP and legal/contractual gates pass. |
| MYM agreement/accounting | `PLANNED` | ADR target only; no signed contract, entitlement or payout. |
| ZAMUREK catalog and commissions | `PENDING` | ADR-0029 is accepted but its runtime policy is not implemented; no changes authorized by this Connect lot. |
| Frontend price/usage lifecycle | `PENDING` | Frontend `main` contains catalog pricing-policy setup for commercial quotes (not SaaS subscriptions), but no FairScale plan/discount display or usage-limit lifecycle; this must follow the stable API contract. |

## Adjacent work audited and preserved

- Core worktree `monarque/pricing-policy-read-api` is clean and has three local-only commits after merged PR #266 (`bdeb5f3`, `7196e41`, `1507b4f`). Its changes expose effective **C3 commercial item-pricing policy** data through OpenAPI and tests; they are distinct from FairScale SaaS plan prices. The branch has no open PR and was not changed or merged here.
- Core worktree `monarque/f2-2b-pricing-provenance` is clean and contains merged quote-pricing provenance plus local-only CI mirror changes; PR #248 is merged. It was not changed.
- Frontend worktree `monarque/pricing-policy-setup` is clean; PR #46 is merged, with follow-up commits on the local-only branch. It concerns the C3 quote-pricing setup UI, not FairScale subscription pricing. It was not changed.
- Frontend `main` has no open PR at audit time. The local commercial invoice lifecycle worktree corresponds to merged PR #35; no FairScale changes are included in this policy baseline.

These branches remain preserved for their owners to reconcile separately. No worktree was deleted, reset, or rebased.

## Verified repository and CI references

- Core `main`: `684f0d2179f5931ebe2025f63b1c28d3946135ce`; Backend CI run [47561760018](https://github.com/jupi-z/Monarque-Connect/actions/runs/47561760018) and Core deployment-image run [47565049872](https://github.com/jupi-z/Monarque-Connect/actions/runs/47565049872), both succeeded on that SHA.
- Commercial policy: [Core PR #284](https://github.com/jupi-z/Monarque-Connect/pull/284), merge commit `1c014cfac6b3f3134601c95bdd9bb183d4b5cebf`.
- ZAMUREK `main`: `280093bf7d2e1e621afe0d4041deb51e49f424b4`; specification check [47540293250](https://github.com/jupi-z/ZAMUREK/actions/runs/47540293250) succeeded on that SHA; ADR-0029 merged in [PR #22](https://github.com/jupi-z/ZAMUREK/pull/22).
- Frontend `main`: `29b86149d0a72812c08f10d6d75aa2d5afc690e2`; Frontend CI [47578474706](https://github.com/jupi-z/Monarque-Connect-Frontend/actions/runs/47578474706) succeeded on that SHA. No open frontend PR was reported by GitHub at audit time.

This baseline does not close any commercial, PSP, legal, operational, cost, backup/restore or production gate. No runtime pricing, quota, partner or PSP behavior is changed by this document.
