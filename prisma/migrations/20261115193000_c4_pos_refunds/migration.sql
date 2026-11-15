CREATE TYPE "PosRefundLineDisposition" AS ENUM ('NOT_APPLICABLE', 'NOT_RESTOCKED', 'RESTOCKED');

ALTER TYPE "AuditAction" ADD VALUE 'POS_SALE_REFUNDED';

CREATE UNIQUE INDEX "pos_sales_refund_scope_key"
  ON "pos_sales"("id", "organization_id", "product_code", "establishment_id", "currency");

CREATE TABLE "pos_refunds" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "establishment_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "pos_sale_id" UUID NOT NULL,
  "invoice_id" UUID NOT NULL,
  "cash_session_id" UUID NOT NULL,
  "cash_account_id" UUID NOT NULL,
  "original_payment_record_id" UUID NOT NULL,
  "reversal_payment_record_id" UUID NOT NULL,
  "cash_movement_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "amount" DECIMAL(19,4) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "idempotency_key" VARCHAR(200) NOT NULL,
  "input_hash" VARCHAR(64) NOT NULL,
  "refunded_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_refunds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_refunds_amount_positive_check" CHECK ("amount" > 0),
  CONSTRAINT "pos_refunds_reason_nonempty_check" CHECK (char_length(btrim("reason")) BETWEEN 1 AND 500),
  CONSTRAINT "pos_refunds_input_hash_check" CHECK ("input_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "pos_refunds_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "pos_refunds_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_establishment_scope_fkey" FOREIGN KEY ("establishment_id", "organization_id") REFERENCES "establishments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_product_fkey" FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_sale_scope_fkey" FOREIGN KEY ("pos_sale_id", "organization_id", "product_code", "establishment_id", "currency") REFERENCES "pos_sales"("id", "organization_id", "product_code", "establishment_id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_invoice_scope_fkey" FOREIGN KEY ("invoice_id", "organization_id", "product_code") REFERENCES "invoices"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_session_scope_fkey" FOREIGN KEY ("cash_session_id", "organization_id", "establishment_id", "product_code", "cash_account_id", "currency") REFERENCES "cash_sessions"("id", "organization_id", "establishment_id", "product_code", "cash_account_id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_original_payment_scope_fkey" FOREIGN KEY ("original_payment_record_id", "organization_id", "product_code", "invoice_id") REFERENCES "payment_records"("id", "organization_id", "product_code", "invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_reversal_payment_scope_fkey" FOREIGN KEY ("reversal_payment_record_id", "organization_id", "product_code", "invoice_id") REFERENCES "payment_records"("id", "organization_id", "product_code", "invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_cash_movement_scope_fkey" FOREIGN KEY ("cash_movement_id", "organization_id", "product_code") REFERENCES "cash_movements"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refunds_created_by_user_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "pos_refunds_id_org_product_key" ON "pos_refunds"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "pos_refunds_sale_once_key" ON "pos_refunds"("organization_id", "product_code", "pos_sale_id");
CREATE UNIQUE INDEX "pos_refunds_idempotency_key" ON "pos_refunds"("organization_id", "product_code", "idempotency_key");
CREATE UNIQUE INDEX "pos_refunds_reversal_payment_once_key" ON "pos_refunds"("organization_id", "product_code", "reversal_payment_record_id");
CREATE UNIQUE INDEX "pos_refunds_cash_movement_once_key" ON "pos_refunds"("organization_id", "product_code", "cash_movement_id");
CREATE INDEX "pos_refunds_scope_refunded_idx" ON "pos_refunds"("organization_id", "product_code", "establishment_id", "refunded_at", "id");

CREATE TABLE "pos_refund_lines" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "pos_refund_id" UUID NOT NULL,
  "pos_sale_line_id" UUID NOT NULL,
  "inventory_movement_id" UUID,
  "disposition" "PosRefundLineDisposition" NOT NULL,
  "quantity" DECIMAL(19,6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_refund_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_refund_lines_quantity_positive_check" CHECK ("quantity" > 0),
  CONSTRAINT "pos_refund_lines_disposition_movement_check" CHECK (("disposition" = 'RESTOCKED' AND "inventory_movement_id" IS NOT NULL) OR ("disposition" <> 'RESTOCKED' AND "inventory_movement_id" IS NULL)),
  CONSTRAINT "pos_refund_lines_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refund_lines_product_fkey" FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refund_lines_refund_scope_fkey" FOREIGN KEY ("pos_refund_id", "organization_id", "product_code") REFERENCES "pos_refunds"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refund_lines_sale_line_scope_fkey" FOREIGN KEY ("pos_sale_line_id", "organization_id", "product_code") REFERENCES "pos_sale_lines"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_refund_lines_inventory_scope_fkey" FOREIGN KEY ("inventory_movement_id", "organization_id", "product_code") REFERENCES "inventory_movements"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "pos_refund_lines_id_org_product_key" ON "pos_refund_lines"("id", "organization_id", "product_code");
CREATE UNIQUE INDEX "pos_refund_lines_sale_line_once_key" ON "pos_refund_lines"("organization_id", "pos_sale_line_id");
CREATE UNIQUE INDEX "pos_refund_lines_inventory_once_key" ON "pos_refund_lines"("organization_id", "inventory_movement_id");
CREATE INDEX "pos_refund_lines_refund_idx" ON "pos_refund_lines"("pos_refund_id", "organization_id", "product_code");

CREATE FUNCTION "validate_pos_refund_financial_graph"() RETURNS trigger AS $$
DECLARE
  sale_amount DECIMAL(19,4);
  sale_payment UUID;
  sale_invoice UUID;
  sale_currency CHAR(3);
  original_status "PaymentRecordStatus";
  original_method VARCHAR(40);
  original_amount DECIMAL(19,4);
  reversal_status "PaymentRecordStatus";
  reversal_parent UUID;
  reversal_method VARCHAR(40);
  reversal_amount DECIMAL(19,4);
  original_currency CHAR(3);
  movement_direction "CashMovementDirection";
  movement_amount DECIMAL(19,4);
  movement_currency CHAR(3);
  movement_source_type "CashMovementSourceType";
  movement_source_id UUID;
  movement_session UUID;
  movement_account UUID;
BEGIN
  SELECT "amount_applied", "payment_record_id", "invoice_id", "currency"
    INTO sale_amount, sale_payment, sale_invoice, sale_currency
    FROM "pos_sales"
    WHERE "id" = NEW."pos_sale_id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code";
  IF sale_amount IS NULL OR sale_payment <> NEW."original_payment_record_id" OR sale_invoice <> NEW."invoice_id"
     OR sale_currency <> NEW."currency" OR sale_amount <> NEW."amount" THEN
    RAISE EXCEPTION 'POS refund must equal the original sale and payment' USING ERRCODE = '23514';
  END IF;
  SELECT "status", "method_code", "amount", "currency"
    INTO original_status, original_method, original_amount, original_currency
    FROM "payment_records"
    WHERE "id" = NEW."original_payment_record_id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code" AND "invoice_id" = NEW."invoice_id";
  SELECT "status", "reversal_of_id", "method_code", "amount"
    INTO reversal_status, reversal_parent, reversal_method, reversal_amount
    FROM "payment_records"
    WHERE "id" = NEW."reversal_payment_record_id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code" AND "invoice_id" = NEW."invoice_id";
  IF original_status <> 'REVERSED' OR original_method <> 'CASH' OR reversal_status <> 'REVERSED'
     OR reversal_parent <> NEW."original_payment_record_id" OR reversal_method <> 'REVERSAL'
     OR original_amount <> NEW."amount" OR reversal_amount <> NEW."amount" OR original_currency <> NEW."currency" THEN
    RAISE EXCEPTION 'POS refund requires the matching full cash-payment reversal' USING ERRCODE = '23514';
  END IF;
  SELECT "direction", "amount", "currency", "source_type", "source_id", "cash_session_id", "cash_account_id"
    INTO movement_direction, movement_amount, movement_currency, movement_source_type, movement_source_id, movement_session, movement_account
    FROM "cash_movements"
    WHERE "id" = NEW."cash_movement_id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code";
  IF movement_direction <> 'OUT' OR movement_amount <> NEW."amount" OR movement_currency <> NEW."currency"
     OR movement_source_type <> 'PAYMENT_RECORD' OR movement_source_id <> NEW."reversal_payment_record_id"
     OR movement_session <> NEW."cash_session_id" OR movement_account <> NEW."cash_account_id" THEN
    RAISE EXCEPTION 'POS refund requires the exact outgoing cash movement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "pos_refunds_financial_graph_guard"
  BEFORE INSERT ON "pos_refunds"
  FOR EACH ROW EXECUTE FUNCTION "validate_pos_refund_financial_graph"();

CREATE FUNCTION "validate_pos_refund_line_graph"() RETURNS trigger AS $$
DECLARE
  sale_id UUID;
  invoice_line UUID;
  line_quantity DECIMAL(19,6);
  original_movement RECORD;
  return_movement RECORD;
BEGIN
  SELECT s."pos_sale_id", l."invoice_line_id", il."quantity"
    INTO sale_id, invoice_line, line_quantity
    FROM "pos_sale_lines" l
    JOIN "pos_refunds" r ON r."id" = NEW."pos_refund_id" AND r."organization_id" = NEW."organization_id" AND r."product_code" = NEW."product_code"
    JOIN "pos_sales" s ON s."id" = r."pos_sale_id" AND s."organization_id" = r."organization_id" AND s."product_code" = r."product_code"
    JOIN "invoice_lines" il ON il."id" = l."invoice_line_id" AND il."organization_id" = l."organization_id" AND il."invoice_id" = r."invoice_id"
    WHERE l."id" = NEW."pos_sale_line_id" AND l."organization_id" = NEW."organization_id" AND l."product_code" = NEW."product_code" AND l."pos_sale_id" = s."id";
  IF sale_id IS NULL OR line_quantity <> NEW."quantity" THEN
    RAISE EXCEPTION 'POS refund line must exactly match an original sale line quantity' USING ERRCODE = '23514';
  END IF;
  SELECT "id", "warehouse_id", "item_id", "quantity_delta", "source_line_id", "establishment_id"
    INTO original_movement
    FROM "inventory_movements"
    WHERE "pos_sale_line_id" = NEW."pos_sale_line_id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code";
  IF NOT FOUND THEN
    IF NEW."disposition" <> 'NOT_APPLICABLE' OR NEW."inventory_movement_id" IS NOT NULL THEN
      RAISE EXCEPTION 'Non-stock POS line cannot have an inventory disposition movement' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."disposition" = 'NOT_APPLICABLE' THEN
    RAISE EXCEPTION 'Stocked POS line requires an explicit return disposition' USING ERRCODE = '23514';
  END IF;
  IF NEW."disposition" = 'NOT_RESTOCKED' THEN RETURN NEW; END IF;
  SELECT "movement_type", "source_type", "source_id", "source_line_id", "source_revision", "warehouse_id", "item_id", "quantity_delta", "establishment_id"
    INTO return_movement
    FROM "inventory_movements"
    WHERE "id" = NEW."inventory_movement_id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POS refund references a missing restock movement' USING ERRCODE = '23503';
  END IF;
  IF return_movement."movement_type" <> 'RECEIPT_IN' OR return_movement."source_type" <> 'SALE'
     OR return_movement."source_id" <> sale_id OR return_movement."source_line_id" <> original_movement."source_line_id"
     OR return_movement."source_revision" <> 'POS_RETURN_V1' OR return_movement."warehouse_id" <> original_movement."warehouse_id"
     OR return_movement."item_id" <> original_movement."item_id" OR return_movement."quantity_delta" <> -original_movement."quantity_delta"
     OR return_movement."establishment_id" <> original_movement."establishment_id" THEN
    RAISE EXCEPTION 'POS return stock entry does not compensate the original movement exactly' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "pos_refund_lines_graph_guard"
  BEFORE INSERT ON "pos_refund_lines"
  FOR EACH ROW EXECUTE FUNCTION "validate_pos_refund_line_graph"();

CREATE FUNCTION "validate_pos_refund_complete_lines"() RETURNS trigger AS $$
DECLARE
  expected_count INTEGER;
  actual_count INTEGER;
BEGIN
  SELECT count(*) INTO expected_count FROM "pos_sale_lines" WHERE "pos_sale_id" = NEW."pos_sale_id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code";
  SELECT count(*) INTO actual_count FROM "pos_refund_lines" WHERE "pos_refund_id" = NEW."id" AND "organization_id" = NEW."organization_id" AND "product_code" = NEW."product_code";
  IF expected_count = 0 OR actual_count <> expected_count THEN
    RAISE EXCEPTION 'POS refund must preserve a disposition for every original sale line' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "pos_refunds_complete_lines_guard"
  AFTER INSERT ON "pos_refunds"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "validate_pos_refund_complete_lines"();

CREATE FUNCTION "pos_refunds_immutable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'POS refund provenance is immutable' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "pos_refunds_append_only_update" BEFORE UPDATE OR DELETE ON "pos_refunds"
  FOR EACH ROW EXECUTE FUNCTION "pos_refunds_immutable"();
CREATE TRIGGER "pos_refund_lines_append_only_update" BEFORE UPDATE OR DELETE ON "pos_refund_lines"
  FOR EACH ROW EXECUTE FUNCTION "pos_refunds_immutable"();
