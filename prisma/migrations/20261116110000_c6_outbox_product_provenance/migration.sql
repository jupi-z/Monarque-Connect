-- Additive provenance for events whose producer has verified a product scope.
-- Existing rows remain NULL: their product cannot be asserted retroactively.
ALTER TABLE "outbox_events"
  ADD COLUMN "product_code" VARCHAR(64);

CREATE INDEX "outbox_events_organization_id_product_code_recorded_at_idx"
  ON "outbox_events"("organization_id", "product_code", "recorded_at");
