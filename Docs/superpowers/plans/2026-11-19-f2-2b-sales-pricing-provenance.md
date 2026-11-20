# F2.2b Sales Quote Pricing Provenance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add an additive Sales Quote creation path that accepts only a server-issued C3 `PricingQuote` snapshot for its financial values and persists line provenance.

**Architecture:** Keep the existing legacy `POST /quotes` contract unchanged for compatibility, but expose a separate priced command whose input contains no price, discount, tax, or total. The command resolves and validates an unexpired, non-revoked C3 quote inside the same transaction, copies its snapshot values, and stores a tenant-scoped provenance relation on each Sales Quote line.

**Tech Stack:** NestJS, Prisma 7, PostgreSQL, TypeScript, Vitest/Supertest, OpenAPI 3.1.

**Spec:** `Docs/122_C3_SHARED_CATALOG_PRICING_MEASURES_FX_CONTRACT.md`.

## Global Constraints

- C3 snapshot values are server authority; client monetary values are never accepted by the new command.
- The legacy Sales Quote route remains compatible and is not silently reinterpreted.
- Tenant, product, establishment, permission, expiry and revocation are checked server-side.
- Creation is idempotent and writes quote, line provenance, audit and outbox atomically.
- No Sales Order, Invoice, Payment, Inventory or Cash record is created.

## Review Focus

- A quote from another tenant or product must be indistinguishable from not-found.
- Expired and revoked pricing quotes must not create a Sales Quote.
- A repeated key must return the same result; divergent economic input must conflict.
- The stored Sales line must equal the C3 snapshot, not client-supplied values.
- Existing legacy quote tests and schema history must remain green.

### Task 1: Persist line provenance

**Files:** `prisma/schema.prisma`, additive migration, Prisma/schema integration test.

- [ ] Add nullable tenant-scoped `pricingQuoteId` to `QuoteLine` with a restrictive relation and index.
- [ ] Write the migration with no backfill and verify fresh/upgrade migration paths.
- [ ] Add a schema assertion for the nullable FK and restrictive behavior.

### Task 2: Add the priced Sales Quote command

**Files:** `src/sales/quote.dto.ts`, `src/sales/quote.controller.ts`, `src/sales/quote.service.ts`, `src/sales/sales.module.ts`, `openapi/openapi.yaml`.

- [ ] Add `POST /organizations/{organizationId}/quotes/priced` with `pricing:quote:create` plus Sales quote write authorization.
- [ ] Accept party, establishment, validUntil, productCode, pricingQuoteId and idempotency key only; derive line description/unit/quantity/amounts from the C3 snapshot.
- [ ] Use the C3 service/transaction read port and enforce one immutable C3 line per priced Sales Quote line.
- [ ] Return provenance identifiers and preserve existing response shape plus `pricingQuoteId`.

### Task 3: Prove behavior

**Files:** `tests/sales/quotes.integration.test.ts`, contract tests.

- [ ] Write failing tests for valid priced creation, forged monetary input rejection, tenant/product/expiry/revocation refusal and idempotent replay/conflict.
- [ ] Run the targeted test red, implement the smallest code, then run it green.
- [ ] Run typecheck, lint, Prisma validation/generation, OpenAPI/contract checks and the full suite.

### Task 4: Review and delivery

- [ ] Self-review the full branch against the C3 spec and this plan.
- [ ] Push a separate PR; do not deploy or merge the non-fused SHA.
