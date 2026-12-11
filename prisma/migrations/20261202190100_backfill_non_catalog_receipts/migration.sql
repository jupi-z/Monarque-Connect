WITH resolved AS (
    UPDATE "goods_receipt_inventory_links" link
    SET "status" = 'NOT_APPLICABLE',
        "decision_source" = 'NO_CATALOG_ITEM',
        "reason" = 'No catalog item is linked to this confirmed receipt; Inventory posting is not applicable.',
        "updated_at" = CURRENT_TIMESTAMP
    FROM "goods_receipts" receipt
    WHERE receipt."id" = link."goods_receipt_id"
      AND receipt."organization_id" = link."organization_id"
      AND receipt."status" = 'CONFIRMED'
      AND link."status" = 'PENDING_ASSIGNMENT'
      AND EXISTS (
          SELECT 1
          FROM "goods_receipt_lines" line
          WHERE line."goods_receipt_id" = receipt."id"
            AND line."organization_id" = receipt."organization_id"
      )
      AND NOT EXISTS (
          SELECT 1
          FROM "goods_receipt_lines" line
          WHERE line."goods_receipt_id" = receipt."id"
            AND line."organization_id" = receipt."organization_id"
            AND line."item_id" IS NOT NULL
      )
      AND NOT EXISTS (
          SELECT 1
          FROM "goods_receipt_inventory_entries" entry
          WHERE entry."goods_receipt_id" = receipt."id"
            AND entry."organization_id" = receipt."organization_id"
            AND entry."item_id" IS NOT NULL
      )
      AND NOT EXISTS (
          SELECT 1
          FROM "goods_receipt_inventory_entries" entry
          WHERE entry."goods_receipt_id" = receipt."id"
            AND entry."organization_id" = receipt."organization_id"
            AND entry."inventory_movement_id" IS NOT NULL
      )
    RETURNING link."id", link."organization_id", link."establishment_id", link."goods_receipt_id"
)
INSERT INTO "audit_events"
    ("id", "action", "organization_id", "establishment_id", "target_type", "target_id", "request_id", "correlation_id", "metadata_json", "occurred_at")
SELECT gen_random_uuid(),
       'GOODS_RECEIPT_INVENTORY_NOT_APPLICABLE',
       resolved."organization_id",
       resolved."establishment_id",
       'GoodsReceiptInventoryLink',
       resolved."id",
       'migration:non-catalog-receipt-disposition',
       gen_random_uuid(),
       jsonb_build_object(
           'goodsReceiptId', resolved."goods_receipt_id",
           'disposition', 'NOT_APPLICABLE',
           'reason', 'No catalog item is linked to the confirmed receipt',
           'inventoryMovementsCreated', 0
       ),
       CURRENT_TIMESTAMP
FROM resolved;
