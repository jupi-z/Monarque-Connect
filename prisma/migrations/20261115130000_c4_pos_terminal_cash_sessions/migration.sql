-- C4.2b.1 introduces POS terminal/session provenance only. It does not add
-- sale orchestration, routes, or write behavior.
CREATE TYPE "PosTerminalStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE "CashSessionStatus" AS ENUM ('OPEN', 'CLOSED');

ALTER TABLE "cash_accounts"
  ADD CONSTRAINT "cash_accounts_id_org_est_currency_key"
  UNIQUE ("id", "organization_id", "establishment_id", "currency");

CREATE TABLE "pos_terminals" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "establishment_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "display_name" VARCHAR(160) NOT NULL,
  "status" "PosTerminalStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "pos_terminals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_terminals_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "pos_terminals_establishment_id_organization_id_fkey"
    FOREIGN KEY ("establishment_id", "organization_id") REFERENCES "establishments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_terminals_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_terminals_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "pos_terminals_org_product_code_key"
  ON "pos_terminals"("organization_id", "product_code", "code");
CREATE UNIQUE INDEX "pos_terminals_id_org_est_product_key"
  ON "pos_terminals"("id", "organization_id", "establishment_id", "product_code");
CREATE INDEX "pos_terminals_org_product_est_status_created_idx"
  ON "pos_terminals"("organization_id", "product_code", "establishment_id", "status", "created_at", "id");

CREATE TABLE "cash_sessions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "establishment_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "terminal_id" UUID NOT NULL,
  "cash_account_id" UUID NOT NULL,
  "operator_user_id" UUID NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "opening_count" DECIMAL(19,4) NOT NULL,
  "opened_at" TIMESTAMPTZ(6) NOT NULL,
  "status" "CashSessionStatus" NOT NULL DEFAULT 'OPEN',
  "expected_closing_amount" DECIMAL(19,4),
  "counted_closing_amount" DECIMAL(19,4),
  "closing_variance" DECIMAL(19,4),
  "closed_at" TIMESTAMPTZ(6),
  "closed_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "cash_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cash_sessions_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "cash_sessions_establishment_id_organization_id_fkey"
    FOREIGN KEY ("establishment_id", "organization_id") REFERENCES "establishments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_sessions_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_sessions_terminal_scope_fkey"
    FOREIGN KEY ("terminal_id", "organization_id", "establishment_id", "product_code")
    REFERENCES "pos_terminals"("id", "organization_id", "establishment_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_sessions_cash_account_scope_fkey"
    FOREIGN KEY ("cash_account_id", "organization_id", "establishment_id", "currency")
    REFERENCES "cash_accounts"("id", "organization_id", "establishment_id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_sessions_operator_user_id_fkey"
    FOREIGN KEY ("operator_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_sessions_closed_by_user_id_fkey"
    FOREIGN KEY ("closed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_sessions_opening_count_nonnegative_check" CHECK ("opening_count" >= 0),
  CONSTRAINT "cash_sessions_closing_amounts_nonnegative_check"
    CHECK ("expected_closing_amount" IS NULL OR "expected_closing_amount" >= 0),
  CONSTRAINT "cash_sessions_counted_amount_nonnegative_check"
    CHECK ("counted_closing_amount" IS NULL OR "counted_closing_amount" >= 0),
  CONSTRAINT "cash_sessions_closing_variance_check"
    CHECK ("closing_variance" IS NULL OR "closing_variance" = "counted_closing_amount" - "expected_closing_amount"),
  CONSTRAINT "cash_sessions_status_closure_fields_check" CHECK (
    ("status" = 'OPEN' AND "expected_closing_amount" IS NULL AND "counted_closing_amount" IS NULL
      AND "closing_variance" IS NULL AND "closed_at" IS NULL AND "closed_by_user_id" IS NULL)
    OR
    ("status" = 'CLOSED' AND "expected_closing_amount" IS NOT NULL AND "counted_closing_amount" IS NOT NULL
      AND "closing_variance" IS NOT NULL AND "closed_at" IS NOT NULL AND "closed_by_user_id" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "cash_sessions_id_org_est_product_key"
  ON "cash_sessions"("id", "organization_id", "establishment_id", "product_code");
CREATE UNIQUE INDEX "cash_sessions_id_scope_product_account_key"
  ON "cash_sessions"("id", "organization_id", "establishment_id", "product_code", "cash_account_id");
CREATE UNIQUE INDEX "cash_sessions_id_scope_product_account_currency_key"
  ON "cash_sessions"("id", "organization_id", "establishment_id", "product_code", "cash_account_id", "currency");
CREATE INDEX "cash_sessions_org_product_est_status_opened_idx"
  ON "cash_sessions"("organization_id", "product_code", "establishment_id", "status", "opened_at", "id");
CREATE INDEX "cash_sessions_org_account_opened_idx"
  ON "cash_sessions"("organization_id", "cash_account_id", "opened_at", "id");

-- Enforce one open session per physical drawer, terminal, and operator across
-- products, because those are shared operational resources.
CREATE UNIQUE INDEX "cash_sessions_one_open_per_account_idx"
  ON "cash_sessions"("organization_id", "cash_account_id") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "cash_sessions_one_open_per_terminal_idx"
  ON "cash_sessions"("organization_id", "terminal_id") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "cash_sessions_one_open_per_operator_idx"
  ON "cash_sessions"("organization_id", "operator_user_id") WHERE "status" = 'OPEN';

ALTER TABLE "cash_movements"
  ADD COLUMN "cash_session_id" UUID;
ALTER TABLE "cash_movements"
  ADD CONSTRAINT "cash_movements_session_scope_fkey"
  FOREIGN KEY ("cash_session_id", "organization_id", "establishment_id", "product_code", "cash_account_id", "currency")
  REFERENCES "cash_sessions"("id", "organization_id", "establishment_id", "product_code", "cash_account_id", "currency")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "cash_movements" VALIDATE CONSTRAINT "cash_movements_session_scope_fkey";
CREATE INDEX "cash_movements_org_session_occurred_idx"
  ON "cash_movements"("organization_id", "cash_session_id", "occurred_at", "id");
