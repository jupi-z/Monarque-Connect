# Shared economic cost allocation contract

Status: `IN_PROGRESS` — implementation and PostgreSQL CI proof are pending.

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
