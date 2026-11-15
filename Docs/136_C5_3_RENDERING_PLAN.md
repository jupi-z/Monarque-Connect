# C5.3 Commercial Receipt Rendering — Implementation Plan

> Execution method: dedicated branch, draft PR, GitHub-hosted CI, controlled merge, post-merge CI. Do not use the overheating local machine for tests, builds, migrations, or containers.

**Verification addendum (2026-11-15):** The full PR workflow passed on `1656ca5a27295371ad6f587333b2bfa88d311f75` in [run #43767808431](https://github.com/jupi-z/Monarque-Connect/actions/runs/43767808431). This proves the checks executed by that workflow, including migration proofs, PostgreSQL/unit/E2E suites, OpenAPI/contracts, lint/typecheck, dependency audit, production build and HTTP smoke. PR merge and post-merge CI remain pending; see [Docs/137](137_C5_3_RENDERING_EVIDENCE.md). Do not treat any checklist item requiring the merged `main` SHA as complete yet.

**Goal:** Deliver deterministic sale and full-refund receipt PDFs in A4, 58 mm, and 80 mm formats from immutable C4 source snapshots, stored through the C5.2 adapter and protected by the existing Documents authorization policy.

**Architecture:** Keep rendering as a pure server-side component over validated snapshot DTOs. A scoped orchestration service reads canonical POS/Invoice/Payment data, records one immutable render job and its Outbox event, renders outside SQL transactions, writes through the existing `StorageAdapter`, then finalizes the existing `Document` and `CommercialDocumentRender` lifecycle in a short PostgreSQL transaction. Existing document read/content routes remain authoritative for status and downloads. A small additive job table is required because `Document.byteSize` is mandatory and cannot truthfully be populated before rendering; a `PENDING_UPLOAD` document must not be created with a fabricated size.

**Tech Stack:** NestJS, Prisma/PostgreSQL, `pdf-lib` with `@pdf-lib/fontkit`, a repository-bundled Noto Sans font under its SIL OFL notice, SHA-256, existing `StorageAdapter`, Vitest and HTTP/PostgreSQL CI.

**Spec:** `Docs/133_C5_COMMERCIAL_DOCUMENTS_CONTRACT.md`, sections 2–10.

## Global Constraints

- Use only immutable C4 sale/refund, invoice, tender and line snapshots; never read current catalogue prices to reconstruct a receipt.
- Restrict C5.3 document types to commercial `RECEIPT`; do not emit or label output as an official `TAX_INVOICE`.
- Keep organization, establishment, product, actor and resource authorization server-side; the product is `MONARQUE_CONNECT`.
- Preserve `Document` and `CommercialDocumentRender` as the only document registries; do not add a financial ledger or modify C4 rows.
- Keep request/revision metadata immutable and publish minimized audit/Outbox events atomically with PostgreSQL mutations.
- Run intensive checks only on GitHub-hosted CI. Do not configure production storage, PSP, fiscalization, or physical printing.
- Enforce explicit upper bounds for snapshot bytes, line count, and output bytes; the renderer must not load external resources, HTML, or executable templates.

## Review Focus

1. Live Item, PriceVersion, or FX updates must not alter a receipt rendered later from a completed POS sale; test by changing/deactivating live catalogue data after the sale.
2. A malformed or cross-scoped sale/refund snapshot must fail closed without inserting an `AVAILABLE` document; test invalid source references and snapshot fields.
3. Unicode merchant, establishment, and line labels must render without lossy replacement; test French accents and extended Latin with the bundled font.
4. Same snapshot, format, locale, and template version must yield byte-identical PDF output; test bytes and SHA-256 across independent renderer instances.
5. Unauthorized tenant, establishment, product, or permission contexts must not reveal document existence or content; exercise HTTP responses as STAFF with changed/out-of-scope authorization.

---

### Task 1: Canonical POS receipt snapshots

**Files:**
- Create: `src/documents/commercial-receipt-snapshot.ts`
- Test: `tests/documents/commercial-receipt-snapshot.test.ts`
- Test: `tests/documents/commercial-receipt-snapshot.integration.test.ts`
- Modify: `prisma/schema.prisma` and add an additive migration for immutable seller/establishment presentation snapshots on newly confirmed POS sales. Existing sales keep these fields null and are not rendered using present-day organization names.

**Interfaces:**
- Produces `CommercialReceiptSnapshotV1`, a JSON-safe immutable DTO with source type/id, organization/establishment/product, source timestamp, seller and establishment presentation snapshots, currency, canonical sale or refund number, invoice reference, snapshot line descriptions/quantity/unit/amount/tax, CASH tender applied/tendered/change, and original-sale reference for refund receipts.
- Produces `buildSaleReceiptSnapshot(tx, scope, posSaleId)` and `buildRefundReceiptSnapshot(tx, scope, posRefundId)`; each loads only canonical C4 relations scoped by organization, product, and establishment, and rejects non-final or inconsistent records.

- [x] Add unit tests for valid snapshot mapping, exact decimal strings and missing/mismatched source references; zero line and bounded line checks are covered by renderer validation tests.
- [ ] Add PostgreSQL integration tests using the real C4 fixture: update live catalogue and organization presentation data after confirmation and prove the receipt remains sourced from the immutable sale snapshot and order/invoice lines; verify tenant/establishment/product mismatch returns not-found semantics. Legacy sales without the new presentation snapshot fail closed with a non-available receipt and are never backfilled from current labels.
- [x] Implement the two snapshot builders with stable property ordering and no floating-point monetary values; persist seller/establishment labels in the same transaction that confirms a new sale.
- [ ] Verify tests on GitHub-hosted CI; no source read outside the transaction snapshot is allowed.

### Task 2: Deterministic PDF renderer

**Files:**
- Create: `src/documents/commercial-receipt.renderer.ts`
- Add pinned dependencies: `pdf-lib`, `@pdf-lib/fontkit`
- Add font asset/license notice under `src/documents/fonts/`
- Test: `tests/documents/commercial-receipt.renderer.test.ts`

**Interfaces:**
- Produces `renderReceiptPdf(snapshot: CommercialReceiptSnapshotV1, format: CommercialDocumentFormat, locale: string): Promise<Uint8Array>`.
- Supports `A4`, `THERMAL_58`, and `THERMAL_80` page dimensions; output is PDF, uses only bundled font bytes, fixed metadata derived from the immutable source timestamp, and contains no network, HTML, filesystem input, or arbitrary template execution.

- [x] Add tests for PDF signature, each page size, sale/refund labels and monetary content, Unicode labels, upper-bound handling, and exact byte/hash reproducibility from separate renderer instances.
- [x] Implement one bounded layout renderer with shared typography and format-specific page geometry; all displayed amounts come from the snapshot and use decimal strings.
- [x] Add the Noto Sans SIL OFL notice alongside the font asset; source URL and SHA-256 are recorded in the C5.3 evidence document.
- [ ] Verify renderer unit tests and dependency audit on hosted CI; confirm package-lock pinning and no font is fetched at runtime.

### Task 3: Authorized render request and storage lifecycle

**Files:**
- Create: `src/documents/commercial-document-render.service.ts`
- Modify: `prisma/schema.prisma` and add an additive migration for durable render-request state/idempotency, with bounded retry/lease fields and immutable snapshot data.
- Modify: `src/documents/documents.module.ts`
- Modify: `src/documents/documents.dto.ts` only if existing route DTOs are insufficient
- Test: `tests/documents/commercial-document-render.integration.test.ts`

**Interfaces:**
- Consumes the snapshot builders and renderer; injects existing Prisma, AuthorizationService, Outbox writer and `STORAGE_ADAPTER`.
- Provides `createSaleReceipt(principal, organizationId, posSaleId, input, idempotencyKey)` and `createRefundReceipt(...)`.
- Creates an immutable `CommercialDocumentRenderJob` request and minimized `commercial_document.render_requested.v1` event atomically. The job has no `Document` until rendered bytes exist; this avoids inventing the required `Document.byteSize`. Rendering and adapter I/O happen after commit. Finalization creates `Document` and `CommercialDocumentRender`, binds the job, stores verified checksum/size/status, and writes `commercial_document.available.v1` atomically.
- Retries return the existing revision for identical authorized commands; divergent reuse returns 409. Failed storage leaves the document non-available and retryable; no phantom `AVAILABLE` state.

- [x] Add PostgreSQL tests for persisted job snapshot immutability, actor/source uniqueness, and bounded retry/lease constraints; E2E covers request/finalization Outbox atomicity and storage failure leaving no available document while preserving a retryable job.
- [x] Add and execute authorization tests for wrong tenant, establishment scope, and the distinct POS sale report permission. The route E2E covers unauthenticated 401, cross-tenant 404, out-of-scope establishment and missing POS report permission; refusals create no render job. Product and Documents entitlement boundaries are enforced by the existing service authorization calls and the full regression suite passed.
- [x] Implement request transaction, bounded rendering, adapter upload/verification, and finalization without network or object-store operations inside a SQL transaction.
- [ ] Verify with the real S3-compatible CI service and PostgreSQL; keep all failed/retryable states explicit.

### Task 4: HTTP commands, OpenAPI, and end-to-end proof

**Files:**
- Create or extend: `src/documents/commercial-document-render.controller.ts`
- Modify: `src/documents/documents.module.ts`
- Modify: `openapi/openapi.yaml`
- Test: `tests/documents/commercial-document-render.e2e.test.ts`
- Modify: `Docs/134_C5_EXECUTION_STATUS.md`, `Docs/107_PHASE_10A5_ACCEPTANCE_GATES.md`, `Docs/21_EXECUTION_ROADMAP.md`

**Interfaces:**
- Implements frozen routes from Docs/133: `POST .../pos/sales/{posSaleId}/receipt` and `POST .../pos/refunds/{posRefundId}/receipt` with `Idempotency-Key` and `format/locale`.
- Existing `GET .../documents/{documentId}` and `/content` remain the metadata and exact-binary endpoints; authorization continues through `DocumentService` and source-target checks.

- [x] Add HTTP E2E tests for sale and full-refund receipts, exact binary checksum, immutable presentation after live data changes, available status, replay, concurrent duplicate requests, divergent payload 409, unauthenticated 401, cross-tenant 404, establishment-scope 403, missing POS-report-permission 403, and storage failure/retry. These tests passed in hosted PR CI #43767808431.
- [x] Implement controllers/guards and align the response with the frozen OpenAPI status/body schema.
- [x] Add and execute OpenAPI and contract assertions; no financial endpoint or `TAX_INVOICE` issuance path was added.
- [x] Run complete hosted CI and inspect the exact SHA: PR run #43767808431 passed on `1656ca5a27295371ad6f587333b2bfa88d311f75`.
- [x] Merge after final review and verify post-merge CI on the exact `main` merge SHA: PR #208, merge `d0cb1a7703ab4c53cc659fcfda5154081c116f64`, post-merge CI #43770074907 passed.
- [x] Update C5.3 status after merge and post-merge CI proof. C5.4 remains planned and external production gates remain open.

### Task 5: Review and handoff

- [x] Review the diff for tenant/resource authorization, snapshot immutability, decimal handling, template resource bounds, bundled-font license notice, and no external calls inside transactions.
- [x] Add exact PR/merge SHA and CI run links to the C5.3 evidence document; print hardware, tax certification, and production storage remain unverified.
- [ ] Stop before C5.4 unless separately authorized by the active C5 plan.
