ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ECONOMIC_COST_ALLOCATION_RECORDED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ECONOMIC_COST_ALLOCATION_VERIFIED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ECONOMIC_COST_ALLOCATION_REJECTED';

CREATE TYPE "EconomicCostAllocationStatus" AS ENUM (
  'PENDING_REVIEW',
  'VERIFIED',
  'REJECTED'
);

CREATE TABLE "economic_cost_allocations" (
  "id" UUID NOT NULL,
  "source_cost_record_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "amount" DECIMAL(20,6) NOT NULL,
  "rationale" VARCHAR(500) NOT NULL,
  "status" "EconomicCostAllocationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "idempotency_key" VARCHAR(200) NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "reviewed_by_user_id" UUID,
  "review_idempotency_key" VARCHAR(200),
  "review_reason" VARCHAR(500),
  "reviewed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "economic_cost_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "economic_cost_allocations_positive_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "economic_cost_allocations_rationale_check" CHECK (length(btrim("rationale")) >= 10),
  CONSTRAINT "economic_cost_allocations_source_cost_record_id_fkey"
    FOREIGN KEY ("source_cost_record_id") REFERENCES "economic_cost_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "economic_cost_allocations_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "economic_cost_allocations_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "economic_cost_allocations_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "economic_cost_allocations_reviewed_by_user_id_fkey"
    FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "economic_cost_allocations_creator_idempotency_key"
  ON "economic_cost_allocations"("created_by_user_id", "idempotency_key");
CREATE UNIQUE INDEX "economic_cost_allocations_reviewer_idempotency_key"
  ON "economic_cost_allocations"("reviewed_by_user_id", "review_idempotency_key");
CREATE INDEX "economic_cost_allocations_source_status_idx"
  ON "economic_cost_allocations"("source_cost_record_id", "status");
CREATE INDEX "economic_cost_allocations_org_product_status_idx"
  ON "economic_cost_allocations"("organization_id", "product_code", "status", "created_at");

CREATE OR REPLACE FUNCTION "protect_economic_cost_allocation_immutability"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Economic cost allocations are append-only' USING ERRCODE = '23000';
  END IF;
  IF OLD."status" <> 'PENDING_REVIEW'
     OR NEW."status" NOT IN ('VERIFIED', 'REJECTED')
     OR NEW."reviewed_by_user_id" IS NULL
     OR NEW."reviewed_by_user_id" = OLD."created_by_user_id"
     OR NEW."review_idempotency_key" IS NULL
     OR NEW."review_reason" IS NULL
     OR NEW."reviewed_at" IS NULL THEN
    RAISE EXCEPTION 'Economic cost allocations allow one complete review transition only' USING ERRCODE = '23000';
  END IF;
  IF ROW(NEW."id", NEW."source_cost_record_id", NEW."organization_id", NEW."product_code", NEW."amount", NEW."rationale", NEW."idempotency_key", NEW."created_by_user_id", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."source_cost_record_id", OLD."organization_id", OLD."product_code", OLD."amount", OLD."rationale", OLD."idempotency_key", OLD."created_by_user_id", OLD."created_at") THEN
    RAISE EXCEPTION 'Economic cost allocation source fields are immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "validate_economic_cost_allocation_capacity"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  source_scope "EconomicCostAllocationScope";
  source_status "EconomicCostStatus";
  source_amount DECIMAL(20,6);
  reserved_amount DECIMAL(20,6);
BEGIN
  IF NEW."status" <> 'PENDING_REVIEW'
     OR NEW."reviewed_by_user_id" IS NOT NULL
     OR NEW."review_idempotency_key" IS NOT NULL
     OR NEW."review_reason" IS NOT NULL
     OR NEW."reviewed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'New economic cost allocations must start pending review' USING ERRCODE = '23514';
  END IF;

  SELECT "allocation_scope", "status", "amount"
    INTO source_scope, source_status, source_amount
    FROM "economic_cost_records"
    WHERE "id" = NEW."source_cost_record_id"
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Economic cost source record not found' USING ERRCODE = '23503';
  END IF;
  IF source_scope <> 'SHARED_UNALLOCATED' OR source_status <> 'VERIFIED' OR source_amount <= 0 THEN
    RAISE EXCEPTION 'Only positive, verified shared cost records can be allocated' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM("amount"), 0)
    INTO reserved_amount
    FROM "economic_cost_allocations"
    WHERE "source_cost_record_id" = NEW."source_cost_record_id"
      AND "status" IN ('PENDING_REVIEW', 'VERIFIED');

  IF reserved_amount + NEW."amount" > source_amount THEN
    RAISE EXCEPTION 'Economic cost allocations exceed the verified source amount' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "economic_cost_allocations_capacity"
  BEFORE INSERT ON "economic_cost_allocations"
  FOR EACH ROW EXECUTE FUNCTION "validate_economic_cost_allocation_capacity"();

CREATE TRIGGER "economic_cost_allocations_immutable"
  BEFORE UPDATE OR DELETE ON "economic_cost_allocations"
  FOR EACH ROW EXECUTE FUNCTION "protect_economic_cost_allocation_immutability"();
