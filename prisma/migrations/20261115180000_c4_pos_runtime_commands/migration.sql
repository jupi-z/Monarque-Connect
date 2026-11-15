-- C4.3 runtime commands: durable idempotency for terminal and cash-session
-- lifecycle operations, plus audited lifecycle actions.
ALTER TYPE "AuditAction" ADD VALUE 'POS_TERMINAL_CREATED';
ALTER TYPE "AuditAction" ADD VALUE 'POS_TERMINAL_ACTIVATED';
ALTER TYPE "AuditAction" ADD VALUE 'POS_TERMINAL_DEACTIVATED';
ALTER TYPE "AuditAction" ADD VALUE 'POS_SESSION_OPENED';
ALTER TYPE "AuditAction" ADD VALUE 'POS_SESSION_CLOSED';

ALTER TABLE "cash_sessions"
  ADD COLUMN "closing_reason_code" VARCHAR(32),
  ADD COLUMN "closing_note" VARCHAR(500),
  ADD CONSTRAINT "cash_sessions_closing_reason_code_check"
    CHECK ("closing_reason_code" IS NULL OR "closing_reason_code" IN ('BALANCED', 'CASH_VARIANCE', 'OPERATOR_HANDOFF', 'OTHER')),
  ADD CONSTRAINT "cash_sessions_nonzero_variance_reason_check"
    CHECK ("closing_variance" IS NULL OR "closing_variance" = 0 OR "closing_reason_code" IS NULL OR "closing_reason_code" = 'CASH_VARIANCE'),
  ADD CONSTRAINT "cash_sessions_variance_note_check"
    CHECK ("closing_reason_code" IS DISTINCT FROM 'CASH_VARIANCE' OR ("closing_variance" IS NOT NULL AND "closing_variance" <> 0 AND "closing_note" IS NOT NULL AND length(btrim("closing_note")) > 0));

CREATE TABLE "pos_terminal_idempotency_keys" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "operation" VARCHAR(64) NOT NULL,
  "key" VARCHAR(200) NOT NULL,
  "payload_hash" VARCHAR(128) NOT NULL,
  "establishment_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "terminal_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_terminal_idempotency_keys_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_terminal_idempotency_keys_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "pos_terminal_idempotency_keys_actor_user_id_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_terminal_idempotency_terminal_scope_fkey"
    FOREIGN KEY ("terminal_id", "organization_id", "establishment_id", "product_code")
    REFERENCES "pos_terminals"("id", "organization_id", "establishment_id", "product_code") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_terminal_idempotency_command_key"
  ON "pos_terminal_idempotency_keys"("organization_id", "actor_user_id", "operation", "key");
CREATE INDEX "pos_terminal_idempotency_keys_org_terminal_created_idx"
  ON "pos_terminal_idempotency_keys"("organization_id", "terminal_id", "created_at");

CREATE TABLE "cash_session_idempotency_keys" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "operation" VARCHAR(64) NOT NULL,
  "key" VARCHAR(200) NOT NULL,
  "payload_hash" VARCHAR(128) NOT NULL,
  "establishment_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "cash_session_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cash_session_idempotency_keys_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cash_session_idempotency_keys_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "cash_session_idempotency_keys_actor_user_id_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_session_idempotency_session_scope_fkey"
    FOREIGN KEY ("cash_session_id", "organization_id", "establishment_id", "product_code")
    REFERENCES "cash_sessions"("id", "organization_id", "establishment_id", "product_code") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "cash_session_idempotency_command_key"
  ON "cash_session_idempotency_keys"("organization_id", "actor_user_id", "operation", "key");
CREATE INDEX "cash_session_idempotency_keys_org_session_created_idx"
  ON "cash_session_idempotency_keys"("organization_id", "cash_session_id", "created_at");
