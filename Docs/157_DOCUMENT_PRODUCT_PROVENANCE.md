# Document product provenance

**Status: implemented additively; no storage allowance is activated by this contract.**

## Ownership rule

Every persisted document records its owning product in `documents.product_code`. The value is assigned by the Core, never accepted from a client. Existing rows and the generic document API are assigned to `MONARQUE_CONNECT`: the current generic write path requires the legacy Connect `DOCUMENTS` entitlement, and the receipt renderer uses the server-controlled product code already recorded on its render job. ZAMUREK has no document write path in this Core at this revision.

The product catalog foreign key rejects unknown product codes. The organization scope and all existing document identifiers, links, bytes, checksums, status, and audit history are preserved. `productCode` remains internal metadata and is not added to the HTTP document response contract.

## Migration and compatibility

Migration `20261206100000_document_product_provenance` adds a non-null column with the legacy-compatible Connect default, which backfills existing rows without rewriting them. It adds a product catalog foreign key and an organization/product/status index for future usage aggregation. No historical document is deleted, renamed, or exposed cross-tenant.

The generic document API explicitly writes `MONARQUE_CONNECT` based on its server-side authorization boundary. Commercial receipt document rows use the trusted `productCode` on the persisted render job. Neither path accepts a caller-supplied product code.

## Quota boundary

This provenance supports later storage attribution but does not itself measure or enforce aggregate bytes. A storage quota still requires an atomic reservation lifecycle covering upload initiation, verified completion, revocation, expired/pending uploads, retries, and reconciliation with actual storage. Do not configure low storage limits until that lifecycle and a backfill of existing stored bytes are tested. Existing plans, pilot access, product entitlements, document APIs, and stored objects are unchanged by this migration.

## Evidence expected

- PostgreSQL migration from supported historical states and an empty database.
- HTTP E2E assertion that a generic document upload is persisted as `MONARQUE_CONNECT`.
- Prisma generation, API contract checks, and the existing document/C4/C8 regression suite.
