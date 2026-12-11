# Shared economic cost allocation contract

Status: `IMPLEMENTED / TESTED` — migration and full GitHub-hosted validation passed on the merged `main` SHA. This contract records shipped behavior; source-cost completeness and profitability remain `NOT_MEASURED`.

## Purpose

Allocate a verified shared provider cost to the organization and product that consumed it when a platform administrator can support the attribution with documented evidence. This is an internal accounting record, not a customer charge, subscription, entitlement, or statement of profitability.

## Rules

- Only a positive `SHARED_UNALLOCATED` source cost record with status `VERIFIED` may be allocated.
- Each allocation names one existing organization and one registered product, uses the source currency and period, and records a rationale. The source cost remains immutable.
- An allocation in `PENDING_REVIEW` reserves its amount. The sum of pending and verified allocations for one source may not exceed its verified amount. PostgreSQL serializes concurrent inserts against the source record.
- A platform administrator other than the creator must verify or reject the allocation. Only verified allocations affect product usage reports. Rejection releases the reserved amount; allocation records cannot be edited or deleted.
- Reports show the remaining unallocated source balance separately from verified allocations, preserve currency boundaries, and retain `NOT_MEASURED` contribution margin.
- Platform overhead, negative credits, automated allocation formulas, and direct provider integrations are not included. No allocation may be inferred solely from workload counters.

## Security and evidence

All endpoints are platform-admin-only. Mutations require an idempotency key and emit audit and outbox records in the same PostgreSQL transaction. The source provider reference remains opaque; organization usage reports disclose only verified allocated amount, category, product, and currency. This workflow does not make manually entered source evidence complete or independently prove the rationale.

## Compatibility

The migration is additive. Existing cost evidence, plan versions, subscriptions, pilot grants, tenant business records, and historical amounts remain unchanged. Existing direct cost records and their reporting remain separate from shared-cost allocations.

## Delivery evidence

- PR #308: https://github.com/jupi-z/Monarque-Connect/pull/308
- PR head: `c045c656116c07fa9ec75f1e2d404a5e3b63aecd`; GitHub-hosted PR validation run [#47758056060](https://github.com/jupi-z/Monarque-Connect/actions/runs/47758056060) passed on the final attempt, and full validation run [#47758285848](https://github.com/jupi-z/Monarque-Connect/actions/runs/47758285848) passed on the same SHA.
- Merge SHA: `272a839222e77c13b83950a349c63b472c990bfa`; post-merge full validation run [#47761163942](https://github.com/jupi-z/Monarque-Connect/actions/runs/47761163942) succeeded on this exact SHA.
- Additive migration: `20261207110000_economic_shared_cost_allocations`.
- The post-merge CI proves repository-configured validation, including PostgreSQL-backed migration and integration coverage. It does not verify actual provider invoices, completeness of manually entered costs, or contribution margin.
- The repository was restored to private after CI and its private visibility was verified.
