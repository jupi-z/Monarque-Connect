# C7 — Public & Merchant API Facade Contract

**Status: C7 DONE.** C7.1–C7.4 are implemented and merged; exact closure evidence remains in [Docs/142](142_C7_CLOSURE_EVIDENCE.md). This contract is maintained for follow-up corrections without reopening C7. Public catalog operations are in [`contracts/phase10a5-c7-proposed.openapi.yaml`](../contracts/phase10a5-c7-proposed.openapi.yaml) and the canonical [`openapi/openapi.yaml`](../openapi/openapi.yaml). The authenticated merchant allowlist is derived from that canonical source into [`contracts/phase10a5-c7-merchant.openapi.yaml`](../contracts/phase10a5-c7-merchant.openapi.yaml) using [`contracts/phase10a5-c7-merchant.operations.json`](../contracts/phase10a5-c7-merchant.operations.json).

## 1. Code audit and ownership

| Capability | Existing owner and evidence | C7 decision |
|---|---|---|
| Tenant items | `Item` / `ItemService`; `prisma/schema.prisma` (`Item`); `src/referentials/item.controller.ts` | Keep `Item` as the canonical record. Never copy it into a public catalog table. |
| Commercial offers and variants | `CommercialOffer`, `ItemVariant`; `src/referentials/commercial-catalog.controller.ts`, `commercial-catalog.service.ts` | Reuse these models and services; publication is a visibility projection only. |
| Versioned commercial prices | `CommercialPriceVersion`; `src/pricing/commercial-price.service.ts` | Public listing may expose only the current eligible source price; it does not create a quote, convert currency, calculate tax, or accept a client total. |
| Staff authorization | `AuthGuard`, `AuthorizationService.requireModuleForProduct`; `src/tenancy/authorization.service.ts` | Keep all merchant mutations behind the existing authenticated staff principal and product-scoped permission checks. |
| Product rights | `EffectiveEntitlementsService.resolveForProduct` and `SubscriptionService.resolveEffectiveForProduct` | Public listings fail closed when the organization is inactive/suspended, product inactive/suspended, or its product entitlement is not effective. No cross-product fallback. |
| Existing public network profile | `OrganizationNetworkProfile`, `NetworkProfileController`, `NetworkProfileService.getPublic`, `NetworkDiscoveryService.list` | Preserve its historical contract. It is not a commercial offer publication or proof that an offer, establishment, price, or inventory is public. |
| Sales/POS/Finance/Documents | Existing Sales, POS, Cash and Documents controllers/services, including `POST /organizations/{organizationId}/pos/sales/confirm` | Merchant API means these existing staff APIs and their existing contracts. C7 adds no aliases or parallel transaction endpoints. |
| Slots and reservations | No canonical booking/slot aggregate found in the audited schema/controllers | `NOT_AVAILABLE` in C7. Do not infer availability from stock, sessions, or a channel identifier. |

The relevant existing runtime routes use the global `/api/v1` prefix. Catalog and pricing routes are authenticated under `/organizations/{organizationId}/...`; POS confirmation and refunds, cash sessions, Sales documents, and commercial documents are also authenticated. The existing public Network routes are `/network/organizations...`; they remain separate and unchanged.

## 2. API boundary and versioning

- Existing staff APIs remain the canonical merchant/staff API surface at `/api/v1/organizations/...`. C7 documents and verifies their existing OpenAPI coverage; it does not duplicate them beneath a second `/merchant` tree.
- New anonymous read-only commerce routes use `/api/v1/public/v1/...`. The nested `v1` versions the public projection independently while the server-wide `/api/v1` and all historic operations remain unchanged.
- The candidate contract is explicitly `proposed-not-runtime`. It becomes a runtime claim only after the matching endpoint, tests and OpenAPI changes are merged and post-merge CI is green.
- Breaking changes require a new public contract version. Additive response fields are allowed only when schemas remain tolerant; existing legacy operations and response shapes are not changed by C7.
- All errors use the existing `application/problem+json` Problem Details filter. Anonymous endpoints do not reveal whether a hidden organization, establishment, product, offer, price or publication exists; inaccessible records resolve as `404`.

### Merchant contract allowlist

The standalone Merchant API contract is version `1.0.0` and contains 62 explicitly allowlisted operations sourced from the canonical OpenAPI document. Its allowlist covers catalog and price administration, Pricing quotes, Sales quotes/orders/invoices and invoice payments, Cash accounts/movements, POS terminals/sessions/sale/refund/receipt operations, and Documents. It excludes anonymous routes, Network discovery, Billing SaaS, platform administration, and all other Core operations.

The contract generator copies the selected operations and only their transitive OpenAPI component dependencies. CI checks that the generated file matches the canonical source and allowlist. Bearer authentication is required at the contract root; per-operation permission/module extensions are retained where the canonical contract defines them. Runtime authorization remains enforced by each existing Core service. No endpoint aliases or second transaction routes are introduced.

The C7.3 OpenAPI audit found that the canonical POS confirmation operation referenced `#/components/responses/Unprocessable`, which was not defined. The canonical OpenAPI now defines this existing `422 application/problem+json` response; this is a documentation repair and does not change runtime behavior.

## 3. Public catalog publication contract

### Read operations

The public projection supports a paginated list and a detail read scoped by product, organization and establishment. A public result may contain only the publication identifier, offer identifier, explicitly configured public display name, sell-unit code, one current source-price amount/currency/unit/version per active currency, and publication/update timestamps. Offers without a separate public display name are not publishable; the projection never falls back to an internal Item name. It excludes internal item description, variant attributes, tax category/rules, stock counts, customer/party data, order/invoice/payment/cash data, memberships, internal product entitlements, audit and storage references.

The offer UUID is an identifier, never a capability. No checkout, quote acceptance, buyer resource read or transaction is authorized by possession of an offer ID, `organizationId`, `establishmentId`, `productCode`, `channelCode`, query parameter or request header.

### Publication command

An authenticated STAFF member may publish/unpublish an existing offer for one establishment using the merchant publication operation. The server resolves the offer's tenant and product from the stored row; the request does not choose or override them. The command requires the existing product-scoped catalog publication permission, an active product entitlement, a valid establishment in the same organization, an active offer and an eligible current versioned price. It records actor and timestamps. Unpublish takes effect immediately and is idempotent; republishing requires a fresh authorized command.

Publication is opt-in for each offer/establishment pair. Offers scoped to a different establishment cannot be published into another establishment's public catalog. A tenant-wide offer may be published for a concrete establishment, but the publication record must still identify that establishment. This is publication state, not a second item/offer/price source of truth.

### Public eligibility, checked on every read

An offer is returned only if all conditions hold at read time:

1. Organization exists and is `ACTIVE`.
2. Product exists, is active, and has an effective entitlement for this organization at the evaluation instant. An organization-wide suspension or product-scoped suspension blocks the listing.
3. Establishment belongs to the organization and is active.
4. An explicit, active publication exists for this exact offer and establishment.
5. Offer, canonical Item, optional Variant and sell Unit are active and tenant-consistent.
6. A current, non-overlapping CommercialPriceVersion exists for the offer and currency policy; otherwise the offer is hidden. Client-supplied `asOf`, currency, tax, discount, FX or total cannot select or alter it.

`channelCode` may be supported as a non-authoritative filter only after publication scope has been enforced. `channelId`, `X-Zamurek-Channel`, host name and client metadata never grant access.

## 4. Merchant and staff authorization

All write, management, financial and document routes require the existing authenticated principal. The server checks, as applicable: actor category `STAFF`; active membership; role and action permission; organization and establishment scope; server-resolved product; effective product entitlement and suspension; resource ownership; and any operation-specific policy. `BUYER`, `AGENT`, anonymous callers and unverified external identity claims are not enabled by C7.

Existing POS and Sales endpoints continue to own their existing transaction and permission rules. C7 must not make an old staff route public, widen guards, weaken resource filters, or turn a product subscription into generic ERP permissions. Public catalog publication does not grant Sales/POS/Cash/Inventory or document access.

## 5. Pagination, filtering, quotas and abuse controls

- List pages are keyset-paginated with opaque HMAC-SHA-256 signed cursors bound to organization, product, establishment and stable ordering; public page size defaults to 20 and is capped at 50. Invalid, modified, malformed or cross-scope cursors return `400`. Configure a dedicated `PUBLIC_CATALOG_CURSOR_SECRET` of at least 32 random bytes; do not reuse JWT, billing or document secrets. Rotating this key invalidates previously issued cursors, which clients must treat as ephemeral pagination state and recover from by restarting at the first page.
- Public filtering is allowlisted (establishment is in the route; optional channel code is a display filter only). No arbitrary Prisma filters, `asOf`, internal status, price selection, or tenant-wide search are accepted.
- Publication writes require an `Idempotency-Key` of 16–200 characters; replay identity is scoped to organization, authenticated actor and operation. A divergent payload on a reused key returns `409`.
- The server caps page size and response fields. Merchant writes retain their current idempotency and product entitlement/quota checks.
- Anonymous request throttling is an explicit deployment gate. No distributed rate limiter is present in the audited application baseline; C7 must not claim per-IP quota enforcement until an effective shared limiter is implemented and tested or a verified gateway policy is supplied. If absent, the API must be documented as not production-ready for unrestricted public exposure.
- Public listing reads do not consume paid transaction quotas and cannot create PricingQuote or financial rows.

## 6. Cache and invalidation

The first C7 runtime uses no shared response cache. Correctness takes priority over stale publication leakage. Publication, offer deactivation, Item/Variant/Unit deactivation, price-window change, establishment deactivation, product suspension and organization suspension must be reflected by read-time eligibility. If caching is added later, cache keys include contract version, product, organization, establishment and publication revision; every invalidating mutation must evict or version-bump before success is returned. A stale cache may never survive unpublish or suspension.

## 7. Data and migration plan

C7.2 may add an additive publication-state relation keyed by organization, product, offer and establishment, with composite foreign keys preventing cross-tenant/product attachment, active/revoked state, actor and timestamps, and uniqueness preventing duplicate active publication. Existing offers are **not** automatically published; existing Network `publishedItemIds` are not backfilled into commercial publication. No historical item, price, organization default currency or transaction is rewritten. Revoke/unpublish is append-only or otherwise auditable and must be safely replayable.

Migrations must pass empty-database and supported historical-upgrade proofs. If backfill is later needed, it is explicit, idempotent, measurable and opt-in; rollback is application rollback/forward-fix without deleting published financial history.

## 8. Adversarial test gates

- Anonymous public response has an explicit allowlist and contains no personal/financial/private fields.
- Publication is opt-in; unpublish is immediate; inactive offer/price/Item/Variant/Unit is hidden.
- Cross-organization and cross-establishment IDs return no data and cannot mutate publication.
- ProductCode tampering, inactive product, product suspension, global suspension, expired/no subscription and ZAMUREK-to-Monarque-Connect substitution fail closed.
- Unverified `channelId`, forwarded headers and forged principal fields never authorize access.
- Price changes, publication changes and suspension take effect without stale cache exposure.
- Cursor tampering, page-limit overflow and attempted arbitrary filter injection are rejected.
- Existing public Network, all staff endpoint contracts, POS/Cash/Sales/Document flows, C0–C6 tests and C1/C2 product/identity compatibility remain unchanged.
- Multi-tenant HTTP E2E uses at least two organizations, distinct establishments and independent staff principals; test assertions inspect returned fields and database ownership, not just status codes.

## 9. C7 delivery gates

| Lot | Acceptance |
|---|---|
| C7.1 | **Implemented and merged** by PR #218 at `912d1fc891eda99b3c0eb370bd99d0b75fe36ccc`; PR CI [run 44130012163](https://github.com/jupi-z/Monarque-Connect/actions/runs/44130012163) and post-merge CI [run 44131611641](https://github.com/jupi-z/Monarque-Connect/actions/runs/44131611641) passed. Contract boundaries and runtime ownership were frozen without a migration. |
| C7.2 | **Implemented and merged** by PR #219 at `cd6d6efe4e55fdefd08ce03797db2af8516a8811`; PR CI [run 44147225822](https://github.com/jupi-z/Monarque-Connect/actions/runs/44147225822) and post-merge CI [run 44149424773](https://github.com/jupi-z/Monarque-Connect/actions/runs/44149424773) passed. Anonymous public catalog, explicit establishment-scoped publication, authorization, audit/Outbox and HTTP E2E delivered. |
| C7.3 | **Implemented and merged** by PR #220 at `0a6dc759fdc1b0c0e901be2f2bfbf84efcb1e6b4`; CI PR [run 44153940438](https://github.com/jupi-z/Monarque-Connect/actions/runs/44153940438) and post-merge [run 44155988673](https://github.com/jupi-z/Monarque-Connect/actions/runs/44155988673) passed. The versioned 62-operation merchant contract is generated from the canonical OpenAPI allowlist; no duplicate runtime routes were added. |
| C7.4 | **Implemented and merged** by PR #221 (`74f66cc73eba20ab4f12f3edede3cf061e2dd7bc`) at `main@50a6d1db38350af8f25b9a007aec3f0a452d4660`; PR CI [run 44161312280](https://github.com/jupi-z/Monarque-Connect/actions/runs/44161312280) and post-merge CI [run 44163396469](https://github.com/jupi-z/Monarque-Connect/actions/runs/44163396469) passed. Adversarial HTTP E2E and quota/read-time invalidation assertions are in `tests/e2e/phase10a5-c7-public-catalog.e2e.test.ts`; see [Docs/142](142_C7_CLOSURE_EVIDENCE.md). |

Slots, reservations, public buyer identity/checkout, PSP payment, fiscal issuance, Monarque Auth, runtime AI, a distributed public rate limiter and production deployment remain `NOT_AVAILABLE`, `NOT_CONFIGURED` or externally gated; none is implied by the contract.
