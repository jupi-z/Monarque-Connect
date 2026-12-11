-- Every persisted document write path in the current Core is Connect-owned:
-- generic document APIs use the legacy Connect DOCUMENTS entitlement, and
-- commercial receipts already carry a server-derived productCode. Preserve
-- existing document IDs and bytes while recording that ownership explicitly.
ALTER TABLE "documents"
  ADD COLUMN "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT';

CREATE INDEX "documents_org_product_status_created_idx"
  ON "documents"("organization_id", "product_code", "status", "created_at", "id");

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_product_code_fkey"
  FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE;
