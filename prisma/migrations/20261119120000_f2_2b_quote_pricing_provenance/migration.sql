ALTER TABLE "quote_lines"
  ADD COLUMN "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT',
  ADD COLUMN "pricing_quote_id" UUID;

ALTER TABLE "quote_lines"
  ADD CONSTRAINT "quote_lines_pricing_quote_scope_fkey"
  FOREIGN KEY ("pricing_quote_id", "organization_id", "product_code")
  REFERENCES "pricing_quotes" ("id", "organization_id", "product_code")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "quote_lines_organization_id_product_code_pricing_quote_id_idx"
  ON "quote_lines"("organization_id", "product_code", "pricing_quote_id");
