-- Attribute the existing canonical ledgers to their owning product without
-- changing historical identifiers, amounts, currencies, or relationships.
-- PostgreSQL's immutable constant default assigns all legacy rows to the only
-- product that has written these ledgers to date.
ALTER TABLE "sales_orders"
  ADD COLUMN "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT';
ALTER TABLE "invoices"
  ADD COLUMN "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT';
ALTER TABLE "payment_records"
  ADD COLUMN "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT';
ALTER TABLE "cash_movements"
  ADD COLUMN "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT';
ALTER TABLE "inventory_movements"
  ADD COLUMN "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT';

CREATE UNIQUE INDEX "sales_orders_id_org_product_key"
  ON "sales_orders"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "invoices_id_org_product_key"
  ON "invoices"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "payment_records_id_org_product_key"
  ON "payment_records"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "cash_movements_id_org_product_key"
  ON "cash_movements"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "inventory_movements_id_org_product_key"
  ON "inventory_movements"("id", "organization_id", "product_code");

CREATE INDEX "sales_orders_org_product_est_created_idx"
  ON "sales_orders"("organization_id", "product_code", "establishment_id", "created_at", "id");
CREATE INDEX "invoices_org_product_est_created_idx"
  ON "invoices"("organization_id", "product_code", "establishment_id", "created_at", "id");
CREATE INDEX "payment_records_org_product_invoice_recorded_idx"
  ON "payment_records"("organization_id", "product_code", "invoice_id", "recorded_at", "id");
CREATE INDEX "cash_movements_org_product_est_occurred_idx"
  ON "cash_movements"("organization_id", "product_code", "establishment_id", "occurred_at", "id");
CREATE INDEX "inventory_movements_org_product_est_occurred_idx"
  ON "inventory_movements"("organization_id", "product_code", "establishment_id", "occurred_at", "id");

ALTER TABLE "sales_orders"
  ADD CONSTRAINT "sales_orders_product_code_fkey"
  FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_product_code_fkey"
  FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "payment_records"
  ADD CONSTRAINT "payment_records_product_code_fkey"
  FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "cash_movements"
  ADD CONSTRAINT "cash_movements_product_code_fkey"
  FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_product_code_fkey"
  FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

ALTER TABLE "invoices"
  DROP CONSTRAINT "invoices_source_order_id_organization_id_fkey";
ALTER TABLE "payment_records"
  DROP CONSTRAINT "payment_records_invoice_id_organization_id_fkey";
ALTER TABLE "payment_records"
  DROP CONSTRAINT "payment_records_reversal_of_id_organization_id_fkey";

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_source_order_product_fkey"
  FOREIGN KEY ("source_order_id", "organization_id", "product_code")
  REFERENCES "sales_orders"("id", "organization_id", "product_code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "payment_records"
  ADD CONSTRAINT "payment_records_invoice_product_fkey"
  FOREIGN KEY ("invoice_id", "organization_id", "product_code")
  REFERENCES "invoices"("id", "organization_id", "product_code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "payment_records"
  ADD CONSTRAINT "payment_records_reversal_product_fkey"
  FOREIGN KEY ("reversal_of_id", "organization_id", "product_code")
  REFERENCES "payment_records"("id", "organization_id", "product_code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

ALTER TABLE "sales_orders" VALIDATE CONSTRAINT "sales_orders_product_code_fkey";
ALTER TABLE "invoices" VALIDATE CONSTRAINT "invoices_product_code_fkey";
ALTER TABLE "payment_records" VALIDATE CONSTRAINT "payment_records_product_code_fkey";
ALTER TABLE "cash_movements" VALIDATE CONSTRAINT "cash_movements_product_code_fkey";
ALTER TABLE "inventory_movements" VALIDATE CONSTRAINT "inventory_movements_product_code_fkey";
ALTER TABLE "invoices" VALIDATE CONSTRAINT "invoices_source_order_product_fkey";
ALTER TABLE "payment_records" VALIDATE CONSTRAINT "payment_records_invoice_product_fkey";
ALTER TABLE "payment_records" VALIDATE CONSTRAINT "payment_records_reversal_product_fkey";
