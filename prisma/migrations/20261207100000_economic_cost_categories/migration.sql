CREATE TYPE "EconomicCostCategory" AS ENUM (
  'COMPUTE',
  'DATABASE',
  'OBJECT_STORAGE',
  'NETWORK_EGRESS',
  'BACKUP',
  'PAYMENT_PROCESSING',
  'MESSAGING',
  'AI_INFERENCE',
  'SUPPORT',
  'SECURITY',
  'OTHER',
  'UNSPECIFIED'
);

ALTER TABLE "economic_cost_records"
  ADD COLUMN "cost_category" "EconomicCostCategory" NOT NULL DEFAULT 'UNSPECIFIED';

CREATE OR REPLACE FUNCTION "protect_economic_cost_record_immutability"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Economic cost records are append-only' USING ERRCODE = '23000';
  END IF;
  IF OLD."status" <> 'PENDING_REVIEW' OR NEW."status" NOT IN ('VERIFIED', 'REJECTED') THEN
    RAISE EXCEPTION 'Economic cost records allow one review transition only' USING ERRCODE = '23000';
  END IF;
  IF ROW(NEW."id", NEW."provider_code", NEW."source_key_sha256", NEW."period_start", NEW."period_end", NEW."amount", NEW."currency", NEW."allocation_scope", NEW."cost_category", NEW."organization_id", NEW."product_code", NEW."evidence_sha256", NEW."evidence_reference", NEW."idempotency_key", NEW."created_by_user_id", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."provider_code", OLD."source_key_sha256", OLD."period_start", OLD."period_end", OLD."amount", OLD."currency", OLD."allocation_scope", OLD."cost_category", OLD."organization_id", OLD."product_code", OLD."evidence_sha256", OLD."evidence_reference", OLD."idempotency_key", OLD."created_by_user_id", OLD."created_at") THEN
    RAISE EXCEPTION 'Economic cost source fields are immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$;
