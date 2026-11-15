ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'DOCUMENT_RENDER_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'DOCUMENT_RENDER_AVAILABLE';

CREATE TYPE "CommercialDocumentRenderJobStatus" AS ENUM ('REQUESTED', 'RETRYABLE', 'AVAILABLE');

ALTER TABLE "pos_sales"
  ADD COLUMN "seller_name_snapshot" VARCHAR(200),
  ADD COLUMN "establishment_name_snapshot" VARCHAR(160),
  ADD CONSTRAINT "pos_sales_presentation_snapshot_pair_check" CHECK (
    ("seller_name_snapshot" IS NULL AND "establishment_name_snapshot" IS NULL)
    OR (length(btrim("seller_name_snapshot")) > 0 AND length(btrim("establishment_name_snapshot")) > 0)
  );

CREATE FUNCTION "reject_pos_sale_presentation_snapshot_update"() RETURNS trigger AS $$
BEGIN
  IF OLD."seller_name_snapshot" IS DISTINCT FROM NEW."seller_name_snapshot"
    OR OLD."establishment_name_snapshot" IS DISTINCT FROM NEW."establishment_name_snapshot" THEN
    RAISE EXCEPTION 'POS sale presentation snapshots are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "pos_sales_presentation_snapshot_immutable"
BEFORE UPDATE OF "seller_name_snapshot", "establishment_name_snapshot" ON "pos_sales"
FOR EACH ROW EXECUTE FUNCTION "reject_pos_sale_presentation_snapshot_update"();

CREATE TABLE "commercial_document_render_jobs" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "establishment_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "source_type" "CommercialDocumentSourceType" NOT NULL,
  "source_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "document_type" "CommercialDocumentType" NOT NULL,
  "format" "CommercialDocumentFormat" NOT NULL,
  "locale" VARCHAR(32) NOT NULL,
  "template_version" VARCHAR(64) NOT NULL,
  "snapshot_version" INTEGER NOT NULL,
  "snapshot_json" JSONB NOT NULL,
  "snapshot_hash" CHAR(64) NOT NULL,
  "idempotency_key_hash" CHAR(64) NOT NULL,
  "input_hash" CHAR(64) NOT NULL,
  "status" "CommercialDocumentRenderJobStatus" NOT NULL DEFAULT 'REQUESTED',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "last_error_code" VARCHAR(64),
  "lease_token" UUID,
  "lease_expires_at" TIMESTAMPTZ(6),
  "document_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "available_at" TIMESTAMPTZ(6),
  CONSTRAINT "commercial_document_render_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commercial_document_render_jobs_id_org_key" UNIQUE ("id", "organization_id"),
  CONSTRAINT "commercial_document_render_jobs_snapshot_version_check" CHECK ("snapshot_version" > 0),
  CONSTRAINT "commercial_document_render_jobs_snapshot_hash_check" CHECK ("snapshot_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "commercial_document_render_jobs_idempotency_hash_check" CHECK ("idempotency_key_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "commercial_document_render_jobs_input_hash_check" CHECK ("input_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "commercial_document_render_jobs_locale_check" CHECK (length(btrim("locale")) > 0),
  CONSTRAINT "commercial_document_render_jobs_attempt_count_check" CHECK ("attempt_count" BETWEEN 0 AND 8),
  CONSTRAINT "commercial_document_render_jobs_lease_pair_check" CHECK (("lease_token" IS NULL) = ("lease_expires_at" IS NULL)),
  CONSTRAINT "commercial_document_render_jobs_available_check" CHECK (("status" = 'AVAILABLE') = ("available_at" IS NOT NULL)),
  CONSTRAINT "commercial_document_render_jobs_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "commercial_document_render_jobs_establishment_scope_fkey" FOREIGN KEY ("establishment_id", "organization_id") REFERENCES "establishments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commercial_document_render_jobs_product_fkey" FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commercial_document_render_jobs_document_scope_fkey" FOREIGN KEY ("document_id", "organization_id", "establishment_id") REFERENCES "documents"("id", "organization_id", "establishment_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "commercial_document_render_jobs_actor_idempotency_key"
  ON "commercial_document_render_jobs"("organization_id", "created_by_user_id", "idempotency_key_hash");
CREATE UNIQUE INDEX "commercial_document_render_jobs_source_snapshot_key"
  ON "commercial_document_render_jobs"("organization_id", "source_type", "source_id", "document_type", "format", "template_version", "snapshot_hash");
CREATE UNIQUE INDEX "commercial_document_render_jobs_document_id_key"
  ON "commercial_document_render_jobs"("document_id");
CREATE UNIQUE INDEX "commercial_document_render_jobs_document_scope_key"
  ON "commercial_document_render_jobs"("document_id", "organization_id", "establishment_id");
CREATE INDEX "commercial_document_render_jobs_status_idx"
  ON "commercial_document_render_jobs"("organization_id", "status", "created_at", "id");

CREATE FUNCTION "reject_commercial_document_render_job_snapshot_update"() RETURNS trigger AS $$
BEGIN
  IF ROW(OLD."organization_id", OLD."establishment_id", OLD."created_by_user_id", OLD."source_type", OLD."source_id", OLD."product_code", OLD."document_type", OLD."format", OLD."locale", OLD."template_version", OLD."snapshot_version", OLD."snapshot_json", OLD."snapshot_hash", OLD."idempotency_key_hash", OLD."input_hash")
    IS DISTINCT FROM ROW(NEW."organization_id", NEW."establishment_id", NEW."created_by_user_id", NEW."source_type", NEW."source_id", NEW."product_code", NEW."document_type", NEW."format", NEW."locale", NEW."template_version", NEW."snapshot_version", NEW."snapshot_json", NEW."snapshot_hash", NEW."idempotency_key_hash", NEW."input_hash") THEN
    RAISE EXCEPTION 'Commercial document render job request snapshot is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "commercial_document_render_jobs_snapshot_immutable"
BEFORE UPDATE ON "commercial_document_render_jobs"
FOR EACH ROW EXECUTE FUNCTION "reject_commercial_document_render_job_snapshot_update"();
