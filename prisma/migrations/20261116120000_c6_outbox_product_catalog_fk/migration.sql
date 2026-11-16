-- Non-null event provenance must reference a registered Core product.
-- Historical rows remain NULL and are not inferred or backfilled.
ALTER TABLE "outbox_events"
  ADD CONSTRAINT "outbox_events_product_code_fkey"
  FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE;
