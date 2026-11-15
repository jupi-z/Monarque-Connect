-- C4.2b.2 adds POS receipt/line/tender tables and scoped references to the
-- canonical cash and inventory ledgers. It introduces no POS command/runtime.

CREATE TYPE "PosSaleTenderMethod" AS ENUM ('CASH');

ALTER TABLE "cash_sessions"
  ADD CONSTRAINT "cash_sessions_id_scope_product_currency_key"
  UNIQUE ("id", "organization_id", "establishment_id", "product_code", "currency");
ALTER TABLE "pricing_quotes"
  ADD CONSTRAINT "pricing_quotes_id_org_product_key"
  UNIQUE ("id", "organization_id", "product_code");
ALTER TABLE "sales_order_lines"
  ADD CONSTRAINT "sales_order_lines_id_scope_order_key"
  UNIQUE ("id", "organization_id", "sales_order_id");
ALTER TABLE "invoice_lines"
  ADD CONSTRAINT "invoice_lines_id_scope_invoice_key"
  UNIQUE ("id", "organization_id", "invoice_id");
ALTER TABLE "payment_records"
  ADD CONSTRAINT "payment_records_id_scope_invoice_key"
  UNIQUE ("id", "organization_id", "product_code", "invoice_id");

CREATE TABLE "pos_sales" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "establishment_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "terminal_id" UUID NOT NULL,
  "cash_session_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "sales_order_id" UUID NOT NULL,
  "invoice_id" UUID NOT NULL,
  "payment_record_id" UUID NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "amount_tendered" DECIMAL(19,4) NOT NULL,
  "amount_applied" DECIMAL(19,4) NOT NULL,
  "change_due" DECIMAL(19,4) NOT NULL,
  "idempotency_key" VARCHAR(200) NOT NULL,
  "input_hash" VARCHAR(64) NOT NULL,
  "confirmed_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_sales_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_sales_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_establishment_scope_fkey"
    FOREIGN KEY ("establishment_id", "organization_id") REFERENCES "establishments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_terminal_scope_fkey"
    FOREIGN KEY ("terminal_id", "organization_id", "establishment_id", "product_code")
    REFERENCES "pos_terminals"("id", "organization_id", "establishment_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_session_scope_fkey"
    FOREIGN KEY ("cash_session_id", "organization_id", "establishment_id", "product_code", "currency")
    REFERENCES "cash_sessions"("id", "organization_id", "establishment_id", "product_code", "currency") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_order_scope_fkey"
    FOREIGN KEY ("sales_order_id", "organization_id", "product_code")
    REFERENCES "sales_orders"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_invoice_scope_fkey"
    FOREIGN KEY ("invoice_id", "organization_id", "product_code")
    REFERENCES "invoices"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_payment_invoice_scope_fkey"
    FOREIGN KEY ("payment_record_id", "organization_id", "product_code", "invoice_id")
    REFERENCES "payment_records"("id", "organization_id", "product_code", "invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sales_amounts_check" CHECK (
    "amount_tendered" >= 0 AND "amount_applied" >= 0 AND "change_due" >= 0
    AND "amount_tendered" = "amount_applied" + "change_due"
  ),
  CONSTRAINT "pos_sales_idempotency_key_check" CHECK (length(btrim("idempotency_key")) > 0),
  CONSTRAINT "pos_sales_input_hash_check" CHECK ("input_hash" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "pos_sales_id_org_product_key"
  ON "pos_sales"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "pos_sales_id_scope_session_key"
  ON "pos_sales"("id", "organization_id", "product_code", "cash_session_id");
CREATE UNIQUE INDEX "pos_sales_id_scope_currency_key"
  ON "pos_sales"("id", "organization_id", "product_code", "currency");
CREATE UNIQUE INDEX "pos_sales_id_scope_session_currency_key"
  ON "pos_sales"("id", "organization_id", "product_code", "cash_session_id", "currency");
CREATE UNIQUE INDEX "pos_sales_id_scope_documents_key"
  ON "pos_sales"("id", "organization_id", "product_code", "sales_order_id", "invoice_id");
CREATE UNIQUE INDEX "pos_sales_id_scope_payment_key"
  ON "pos_sales"("id", "organization_id", "product_code", "payment_record_id");
CREATE UNIQUE INDEX "pos_sales_payment_scope_invoice_key"
  ON "pos_sales"("payment_record_id", "organization_id", "product_code", "invoice_id");
CREATE UNIQUE INDEX "pos_sales_org_product_idempotency_key"
  ON "pos_sales"("organization_id", "product_code", "idempotency_key");
CREATE UNIQUE INDEX "pos_sales_order_once_key"
  ON "pos_sales"("organization_id", "product_code", "sales_order_id");
CREATE UNIQUE INDEX "pos_sales_invoice_once_key"
  ON "pos_sales"("organization_id", "product_code", "invoice_id");
CREATE UNIQUE INDEX "pos_sales_order_relation_key"
  ON "pos_sales"("sales_order_id", "organization_id", "product_code");
CREATE UNIQUE INDEX "pos_sales_invoice_relation_key"
  ON "pos_sales"("invoice_id", "organization_id", "product_code");
CREATE UNIQUE INDEX "pos_sales_payment_once_key"
  ON "pos_sales"("organization_id", "product_code", "payment_record_id");
CREATE INDEX "pos_sales_org_product_est_confirmed_idx"
  ON "pos_sales"("organization_id", "product_code", "establishment_id", "confirmed_at", "id");

CREATE FUNCTION "validate_pos_sale_payment_amount"() RETURNS trigger AS $$
DECLARE
  payment_amount DECIMAL(19,4);
  payment_currency CHAR(3);
  payment_method VARCHAR(40);
BEGIN
  SELECT "amount", "currency", "method_code" INTO payment_amount, payment_currency, payment_method
  FROM "payment_records"
  WHERE "id" = NEW."payment_record_id"
    AND "organization_id" = NEW."organization_id"
    AND "product_code" = NEW."product_code"
    AND "invoice_id" = NEW."invoice_id";
  IF payment_amount IS NULL OR payment_amount <> NEW."amount_applied"
    OR payment_currency <> NEW."currency" OR payment_method <> 'CASH' THEN
    RAISE EXCEPTION 'POS sale must match its canonical cash payment amount and currency' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "pos_sales_payment_amount_guard"
  BEFORE INSERT OR UPDATE ON "pos_sales"
  FOR EACH ROW EXECUTE FUNCTION "validate_pos_sale_payment_amount"();

CREATE TABLE "pos_sale_lines" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "pos_sale_id" UUID NOT NULL,
  "sales_order_id" UUID NOT NULL,
  "invoice_id" UUID NOT NULL,
  "line_index" INTEGER NOT NULL,
  "pricing_quote_id" UUID NOT NULL,
  "sales_order_line_id" UUID NOT NULL,
  "invoice_line_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_sale_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_sale_lines_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_lines_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_lines_sale_documents_scope_fkey"
    FOREIGN KEY ("pos_sale_id", "organization_id", "product_code", "sales_order_id", "invoice_id")
    REFERENCES "pos_sales"("id", "organization_id", "product_code", "sales_order_id", "invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_lines_quote_scope_fkey"
    FOREIGN KEY ("pricing_quote_id", "organization_id", "product_code")
    REFERENCES "pricing_quotes"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_lines_order_line_scope_fkey"
    FOREIGN KEY ("sales_order_line_id", "organization_id", "sales_order_id")
    REFERENCES "sales_order_lines"("id", "organization_id", "sales_order_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_lines_invoice_line_scope_fkey"
    FOREIGN KEY ("invoice_line_id", "organization_id", "invoice_id")
    REFERENCES "invoice_lines"("id", "organization_id", "invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_lines_line_index_check" CHECK ("line_index" > 0)
);

CREATE UNIQUE INDEX "pos_sale_lines_id_org_product_key"
  ON "pos_sale_lines"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "pos_sale_lines_sale_line_index_key"
  ON "pos_sale_lines"("pos_sale_id", "line_index");
CREATE UNIQUE INDEX "pos_sale_lines_order_line_once_key"
  ON "pos_sale_lines"("organization_id", "sales_order_line_id");
CREATE UNIQUE INDEX "pos_sale_lines_invoice_line_once_key"
  ON "pos_sale_lines"("organization_id", "invoice_line_id");
CREATE UNIQUE INDEX "pos_sale_lines_order_relation_key"
  ON "pos_sale_lines"("sales_order_line_id", "organization_id", "sales_order_id");
CREATE UNIQUE INDEX "pos_sale_lines_invoice_relation_key"
  ON "pos_sale_lines"("invoice_line_id", "organization_id", "invoice_id");
CREATE INDEX "pos_sale_lines_quote_scope_idx"
  ON "pos_sale_lines"("organization_id", "product_code", "pricing_quote_id");

CREATE TABLE "pos_sale_tenders" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "pos_sale_id" UUID NOT NULL,
  "method" "PosSaleTenderMethod" NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "amount_tendered" DECIMAL(19,4) NOT NULL,
  "amount_applied" DECIMAL(19,4) NOT NULL,
  "change_due" DECIMAL(19,4) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_sale_tenders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_sale_tenders_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_tenders_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_tenders_sale_scope_fkey"
    FOREIGN KEY ("pos_sale_id", "organization_id", "product_code", "currency")
    REFERENCES "pos_sales"("id", "organization_id", "product_code", "currency") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_tenders_amounts_check" CHECK (
    "amount_tendered" >= 0 AND "amount_applied" >= 0 AND "change_due" >= 0
    AND "amount_tendered" = "amount_applied" + "change_due"
  )
);

CREATE UNIQUE INDEX "pos_sale_tenders_one_per_sale_key"
  ON "pos_sale_tenders"("pos_sale_id", "organization_id", "product_code");
CREATE UNIQUE INDEX "pos_sale_tenders_sale_currency_key"
  ON "pos_sale_tenders"("pos_sale_id", "organization_id", "product_code", "currency");
CREATE INDEX "pos_sale_tenders_scope_created_idx"
  ON "pos_sale_tenders"("organization_id", "product_code", "created_at", "id");

CREATE FUNCTION "validate_pos_sale_tender_amounts"() RETURNS trigger AS $$
DECLARE
  sale_tendered DECIMAL(19,4);
  sale_applied DECIMAL(19,4);
  sale_change DECIMAL(19,4);
  sale_currency CHAR(3);
BEGIN
  SELECT "amount_tendered", "amount_applied", "change_due", "currency"
    INTO sale_tendered, sale_applied, sale_change, sale_currency
  FROM "pos_sales"
  WHERE "id" = NEW."pos_sale_id"
    AND "organization_id" = NEW."organization_id"
    AND "product_code" = NEW."product_code";
  IF sale_tendered IS NULL OR sale_tendered <> NEW."amount_tendered"
    OR sale_applied <> NEW."amount_applied" OR sale_change <> NEW."change_due"
    OR sale_currency <> NEW."currency" THEN
    RAISE EXCEPTION 'POS tender must match the confirmed sale amounts and currency' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "pos_sale_tenders_amount_guard"
  BEFORE INSERT OR UPDATE ON "pos_sale_tenders"
  FOR EACH ROW EXECUTE FUNCTION "validate_pos_sale_tender_amounts"();

ALTER TABLE "cash_movements" ADD COLUMN "pos_sale_id" UUID;
ALTER TABLE "cash_movements"
  ADD CONSTRAINT "cash_movements_pos_sale_scope_fkey"
  FOREIGN KEY ("pos_sale_id", "organization_id", "product_code", "cash_session_id", "currency")
  REFERENCES "pos_sales"("id", "organization_id", "product_code", "cash_session_id", "currency")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "cash_movements" VALIDATE CONSTRAINT "cash_movements_pos_sale_scope_fkey";
ALTER TABLE "cash_movements"
  ADD CONSTRAINT "cash_movements_pos_sale_payment_fkey"
  FOREIGN KEY ("pos_sale_id", "organization_id", "product_code", "source_id")
  REFERENCES "pos_sales"("id", "organization_id", "product_code", "payment_record_id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "cash_movements" VALIDATE CONSTRAINT "cash_movements_pos_sale_payment_fkey";
ALTER TABLE "cash_movements"
  ADD CONSTRAINT "cash_movements_pos_sale_semantics_check" CHECK (
    "pos_sale_id" IS NULL OR (
      "cash_session_id" IS NOT NULL AND "direction" = 'IN' AND "source_type" = 'PAYMENT_RECORD' AND "source_id" IS NOT NULL
    )
  );
CREATE UNIQUE INDEX "cash_movements_pos_sale_session_once_key"
  ON "cash_movements"("pos_sale_id", "organization_id", "product_code", "cash_session_id");
CREATE UNIQUE INDEX "cash_movements_pos_sale_currency_once_key"
  ON "cash_movements"("pos_sale_id", "organization_id", "product_code", "cash_session_id", "currency");
CREATE UNIQUE INDEX "cash_movements_pos_sale_payment_once_key"
  ON "cash_movements"("pos_sale_id", "organization_id", "product_code", "source_id");

CREATE FUNCTION "validate_pos_cash_movement_net_amount"() RETURNS trigger AS $$
DECLARE
  applied_amount DECIMAL(19,4);
BEGIN
  IF NEW."pos_sale_id" IS NULL THEN RETURN NEW; END IF;
  SELECT "amount_applied" INTO applied_amount
  FROM "pos_sales"
  WHERE "id" = NEW."pos_sale_id"
    AND "organization_id" = NEW."organization_id"
    AND "product_code" = NEW."product_code";
  IF applied_amount IS NULL OR applied_amount <> NEW."amount" THEN
    RAISE EXCEPTION 'POS cash movement must equal the net applied sale amount' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cash_movements_pos_sale_net_amount_guard"
  BEFORE INSERT OR UPDATE ON "cash_movements"
  FOR EACH ROW EXECUTE FUNCTION "validate_pos_cash_movement_net_amount"();

ALTER TABLE "inventory_movements" ADD COLUMN "pos_sale_line_id" UUID;
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_pos_sale_line_scope_fkey"
  FOREIGN KEY ("pos_sale_line_id", "organization_id", "product_code")
  REFERENCES "pos_sale_lines"("id", "organization_id", "product_code")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "inventory_movements" VALIDATE CONSTRAINT "inventory_movements_pos_sale_line_scope_fkey";
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_pos_sale_line_semantics_check" CHECK (
    "pos_sale_line_id" IS NULL OR (
      "source_type" = 'SALE' AND "movement_type" = 'SALE_OUT' AND "quantity_delta" < 0
    )
  );
CREATE UNIQUE INDEX "inventory_movements_pos_sale_line_once_key"
  ON "inventory_movements"("pos_sale_line_id", "organization_id", "product_code");
