# Purchase receipts without a catalog item

## Finding

The two pilot receipts `GR-2026-000001` and `GR-2026-000005` were confirmed purchase receipts whose sole lines have `itemId: null`. The authenticated production API returned both facts explicitly. Their descriptions are free-text purchase-line snapshots, not links to two canonical catalog products.

The inventory event consumer previously created `PENDING_ASSIGNMENT` links and inventory entries for every confirmed receipt line, including lines with no catalog item. Inventory assignment then could not create a stock movement for a null `itemId`; the frontend correctly disabled the operation. This left valid purchasing history in an impossible inventory queue.

## Behavior after the fix

- A confirmed receipt with one or more catalog-linked lines remains assignable. Free-text lines in a mixed receipt remain in receipt history but are skipped by the inventory ledger.
- A confirmed receipt whose lines have no catalog item receives the terminal inventory disposition `NOT_APPLICABLE`, with decision source `NO_CATALOG_ITEM` and an audit event.
- No stock movement or balance is created for an unlinked line. Purchase orders, receipt lines, quantities, prices and correction history remain unchanged.
- The additive migration moves existing pending links to `NOT_APPLICABLE` only when the confirmed receipt has at least one line, every line has a null `item_id`, and no inventory movement exists. It records an audit event for each changed link.
- Historical import and explicit assignment reject a receipt with no catalog-linked items.

## Scope and verification

This change does not decide whether a physical good should be stock tracked. It addresses only receipt lines that have no canonical catalog item identifier. Users must select/link a catalog item when inventory tracking is required. Product tracking configuration is a separate catalog decision.

The database migration is additive and does not delete receipt facts or inventory entries. Forward recovery is to correct the code/migration and deploy a new additive migration; no historical migration is rewritten.

## Mixed-receipt follow-up (2026-12-02)

Production browser verification found that a receipt containing both an inventory-tracked catalog item and a free-text line was still blocked by the frontend, while the Core assignment path rejected a legacy null-item projection entry. The follow-up keeps every purchase and receipt line intact, retains free-text lines in the audit projection, and creates inventory projection entries for catalog items only when their `trackInventory` flag is true. Free-text and non-tracked catalog lines produce no inventory movement. A receipt with no trackable lines remains `NOT_APPLICABLE`. The Core integration test covers a tracked catalog item, a non-tracked catalog item and a free-text line; it verifies their receipt facts are preserved, exactly one movement is created, and replay is idempotent.
