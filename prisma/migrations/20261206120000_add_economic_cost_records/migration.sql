ALTER TYPE "AuditAction" ADD VALUE 'ECONOMIC_COST_RECORDED';
ALTER TYPE "AuditAction" ADD VALUE 'ECONOMIC_COST_VERIFIED';
ALTER TYPE "AuditAction" ADD VALUE 'ECONOMIC_COST_REJECTED';

CREATE TYPE "EconomicCostAllocationScope" AS ENUM (
  'DIRECT_ORG_PRODUCT',
  'SHARED_UNALLOCATED',
  'PLATFORM_OVERHEAD'
);

CREATE TYPE "EconomicCostStatus" AS ENUM (
  'PENDING_REVIEW',
  'VERIFIED',
  'REJECTED'
);

CREATE TABLE "economic_cost_records" (
  "id" UUID NOT NULL,
  "provider_code" VARCHAR(64) NOT NULL,
  "source_key_sha256" CHAR(64) NOT NULL,
  "period_start" TIMESTAMPTZ(6) NOT NULL,
  "period_end" TIMESTAMPTZ(6) NOT NULL,
  "amount" DECIMAL(20,6) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "allocation_scope" "EconomicCostAllocationScope" NOT NULL,
  "organization_id" UUID,
  "product_code" VARCHAR(64),
  "evidence_sha256" CHAR(64) NOT NULL,
  "evidence_reference" VARCHAR(200) NOT NULL,
  "idempotency_key" VARCHAR(200) NOT NULL,
  "status" "EconomicCostStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "created_by_user_id" UUID NOT NULL,
  "reviewed_by_user_id" UUID,
  "review_idempotency_key" VARCHAR(200),
  "review_reason" VARCHAR(500),
  "reviewed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "economic_cost_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "economic_cost_records_provider_code_check" CHECK ("provider_code" ~ '^[A-Z0-9][A-Z0-9_.-]{0,63}$'),
  CONSTRAINT "economic_cost_records_source_hash_check" CHECK ("source_key_sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "economic_cost_records_evidence_hash_check" CHECK ("evidence_sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "economic_cost_records_period_check" CHECK ("period_end" > "period_start"),
  CONSTRAINT "economic_cost_records_amount_check" CHECK ("amount" <> 0),
  CONSTRAINT "economic_cost_records_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "economic_cost_records_evidence_reference_check" CHECK ("evidence_reference" ~ '^[^[:cntrl:]]+$' AND length(btrim("evidence_reference")) BETWEEN 1 AND 200),
  CONSTRAINT "economic_cost_records_idempotency_key_check" CHECK ("idempotency_key" ~ '^[^[:cntrl:]]+$' AND length(btrim("idempotency_key")) BETWEEN 1 AND 200),
  CONSTRAINT "economic_cost_records_scope_check" CHECK (
    ("allocation_scope" = 'DIRECT_ORG_PRODUCT' AND "organization_id" IS NOT NULL AND "product_code" IS NOT NULL)
    OR ("allocation_scope" IN ('SHARED_UNALLOCATED', 'PLATFORM_OVERHEAD') AND "organization_id" IS NULL AND "product_code" IS NULL)
  ),
  CONSTRAINT "economic_cost_records_review_check" CHECK (
    ("status" = 'PENDING_REVIEW' AND "reviewed_by_user_id" IS NULL AND "review_idempotency_key" IS NULL AND "reviewed_at" IS NULL AND "review_reason" IS NULL)
    OR ("status" = 'VERIFIED' AND "reviewed_by_user_id" IS NOT NULL AND "review_idempotency_key" IS NOT NULL AND "review_idempotency_key" ~ '^[^[:cntrl:]]+$' AND length(btrim("review_idempotency_key")) BETWEEN 1 AND 200 AND "reviewed_at" IS NOT NULL AND "reviewed_by_user_id" <> "created_by_user_id" AND "review_reason" IS NOT NULL AND "review_reason" ~ '^[^[:cntrl:]]+$' AND length(btrim("review_reason")) BETWEEN 5 AND 500)
    OR ("status" = 'REJECTED' AND "reviewed_by_user_id" IS NOT NULL AND "review_idempotency_key" IS NOT NULL AND "review_idempotency_key" ~ '^[^[:cntrl:]]+$' AND length(btrim("review_idempotency_key")) BETWEEN 1 AND 200 AND "reviewed_at" IS NOT NULL AND "reviewed_by_user_id" <> "created_by_user_id" AND "review_reason" IS NOT NULL AND "review_reason" ~ '^[^[:cntrl:]]+$' AND length(btrim("review_reason")) BETWEEN 5 AND 500)
  ),
  CONSTRAINT "economic_cost_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "economic_cost_records_product_code_fkey" FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "economic_cost_records_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "economic_cost_records_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "economic_cost_records_provider_source_key" ON "economic_cost_records"("provider_code", "source_key_sha256");
CREATE UNIQUE INDEX "economic_cost_records_creator_idempotency_key" ON "economic_cost_records"("created_by_user_id", "idempotency_key");
CREATE UNIQUE INDEX "economic_cost_records_reviewer_idempotency_key" ON "economic_cost_records"("reviewed_by_user_id", "review_idempotency_key");
CREATE INDEX "economic_cost_records_status_period_idx" ON "economic_cost_records"("status", "period_start", "period_end");
CREATE INDEX "economic_cost_records_org_product_status_period_idx" ON "economic_cost_records"("organization_id", "product_code", "status", "period_start");

CREATE FUNCTION "protect_economic_cost_record_immutability"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Economic cost records are append-only' USING ERRCODE = '23000';
  END IF;
  IF OLD."status" <> 'PENDING_REVIEW' OR NEW."status" NOT IN ('VERIFIED', 'REJECTED') THEN
    RAISE EXCEPTION 'Economic cost records allow one review transition only' USING ERRCODE = '23000';
  END IF;
  IF ROW(NEW."id", NEW."provider_code", NEW."source_key_sha256", NEW."period_start", NEW."period_end", NEW."amount", NEW."currency", NEW."allocation_scope", NEW."organization_id", NEW."product_code", NEW."evidence_sha256", NEW."evidence_reference", NEW."idempotency_key", NEW."created_by_user_id", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."provider_code", OLD."source_key_sha256", OLD."period_start", OLD."period_end", OLD."amount", OLD."currency", OLD."allocation_scope", OLD."organization_id", OLD."product_code", OLD."evidence_sha256", OLD."evidence_reference", OLD."idempotency_key", OLD."created_by_user_id", OLD."created_at") THEN
    RAISE EXCEPTION 'Economic cost source fields are immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "economic_cost_records_immutable_update"
BEFORE UPDATE OR DELETE ON "economic_cost_records"
FOR EACH ROW EXECUTE FUNCTION "protect_economic_cost_record_immutability"();
