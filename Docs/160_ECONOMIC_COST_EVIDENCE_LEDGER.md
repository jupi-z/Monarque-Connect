# Economic provider cost evidence ledger

**Status: IMPLEMENTED, PR #299 merged to `main` at `0561fe74f62815607e6421ad013d62d66239a74d`. Not yet deployed to production. No provider feed is configured and no cost figures are asserted by this contract.**

## Purpose

The ledger provides a controlled way for platform administrators to record a provider statement line and have a second platform administrator review it. It is an evidence workflow, not a provider integration, accounting system, allocation engine, revenue ledger, or profitability claim.

## Record contract

- Each record represents one provider source line, identified by provider code and a SHA-256 source-line key. An exact replay returns the existing record; the same key with different values conflicts.
- Both write operations require `Idempotency-Key`. Exact creation and review replays return the original result; divergent reuse conflicts. Provider source-line uniqueness remains a second deduplication boundary.
- The platform-only list endpoint uses stable keyset pagination (`limit` 1–100 and the prior page's `nextCursor`). This prevents older records from disappearing behind a fixed 100-row cap; concurrent new records do not shift already-read pages.
- The amount is a decimal string with up to six fractional digits and is stored as `DECIMAL(20,6)`. A negative amount may represent a documented provider credit. Currency is retained as an uppercase three-letter code. There is no implicit FX conversion.
- The statement period is an explicit UTC interval of at most 366 days. The evidence reference is an opaque pointer to a separately controlled evidence store; only its SHA-256 digest and reference are stored in Core. Do not put invoices, credentials, personal data, or evidence files in Git.
- `DIRECT_ORG_PRODUCT` requires both an existing organization and product. `SHARED_UNALLOCATED` and `PLATFORM_OVERHEAD` must have neither. Shared or platform costs are never assigned to a tenant by assumption.
- Records are immutable after creation. A pending record can be verified or rejected once. Its creator cannot review it; review actor, time and reason are retained in audit and Outbox records. A correction is another source line/credit, never an edit or delete.
- Reusing a review idempotency key for another record returns a conflict and leaves the second record pending.
- The read, record, and review operations require a configured platform administrator. No tenant-facing endpoint is introduced.

## Reporting boundary

Only `VERIFIED` direct costs whose entire statement period is contained in the requested report interval appear in organization usage, grouped by product and currency. This produces a **partial** cost view; it does not imply provider-cost completeness. Shared unallocated costs and platform overhead remain outside tenant totals until an independently approved allocation methodology exists. Amounts are not prorated across partial periods.

Contribution margin remains `NOT_MEASURED`: verified costs alone are insufficient, and the system does not yet measure recognized subscription revenue and attributable payment/refund costs. No price, quota, or provider invoice amount is used as a substitute for actual usage or actual cost.

## Not delivered by this increment

- Automated provider billing imports, VPS/compute/egress/backup cost feeds, or cloud usage metering.
- Verification that a referenced statement is genuine; a separate authorized reviewer must inspect the controlled evidence outside the application.
- Shared-cost allocation, revenue recognition, PSP fees, contribution margin, or break-even dashboards.
- Active plan quota versions, paid extensions, overage billing, or paid subscription activation.
- Any ZAMUREK pricing, billing, or quota behavior.

The free pilot remains in force, FairScale live billing remains disabled, and MYM Advisor remains out of scope.
