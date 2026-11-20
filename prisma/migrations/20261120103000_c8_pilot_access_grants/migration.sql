CREATE TYPE "PilotAccessGrantStatus" AS ENUM ('GRANTED', 'REVOKED');

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PILOT_ACCESS_GRANTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PILOT_ACCESS_REVOKED';

CREATE TABLE "pilot_access_grants" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "product_code" VARCHAR(64) NOT NULL DEFAULT 'MONARQUE_CONNECT',
    "idempotency_key" VARCHAR(200) NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "status" "PilotAccessGrantStatus" NOT NULL DEFAULT 'GRANTED',
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "replaced_subscription_id" UUID NOT NULL,
    "pilot_subscription_id" UUID NOT NULL,
    "fallback_subscription_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_by_actor" VARCHAR(160) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    CONSTRAINT "pilot_access_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pilot_access_grants_organization_product_key"
    ON "pilot_access_grants"("organization_id", "product_code");
CREATE UNIQUE INDEX "pilot_access_grants_replaced_subscription_key"
    ON "pilot_access_grants"("replaced_subscription_id");
CREATE UNIQUE INDEX "pilot_access_grants_pilot_subscription_key"
    ON "pilot_access_grants"("pilot_subscription_id");
CREATE UNIQUE INDEX "pilot_access_grants_fallback_subscription_key"
    ON "pilot_access_grants"("fallback_subscription_id");
CREATE INDEX "pilot_access_grants_organization_product_status_ends_idx"
    ON "pilot_access_grants"("organization_id", "product_code", "status", "ends_at");

ALTER TABLE "pilot_access_grants"
    ADD CONSTRAINT "pilot_access_grants_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pilot_access_grants"
    ADD CONSTRAINT "pilot_access_grants_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pilot_access_grants"
    ADD CONSTRAINT "pilot_access_grants_replaced_subscription_id_fkey"
    FOREIGN KEY ("replaced_subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pilot_access_grants"
    ADD CONSTRAINT "pilot_access_grants_pilot_subscription_id_fkey"
    FOREIGN KEY ("pilot_subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pilot_access_grants"
    ADD CONSTRAINT "pilot_access_grants_fallback_subscription_id_fkey"
    FOREIGN KEY ("fallback_subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
