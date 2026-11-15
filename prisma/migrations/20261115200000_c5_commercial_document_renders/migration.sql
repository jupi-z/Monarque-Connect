ALTER TYPE "DocumentLinkTargetType" ADD VALUE 'POS_SALE';
ALTER TYPE "DocumentLinkTargetType" ADD VALUE 'POS_REFUND';

CREATE TYPE "CommercialDocumentSourceType" AS ENUM ('POS_SALE', 'POS_REFUND');
CREATE TYPE "CommercialDocumentType" AS ENUM ('RECEIPT', 'REFUND_RECEIPT', 'TAX_INVOICE');
CREATE TYPE "CommercialDocumentFormat" AS ENUM ('A4', 'THERMAL_58', 'THERMAL_80');

CREATE UNIQUE INDEX "documents_id_org_establishment_key" ON "documents"("id", "organization_id", "establishment_id");

CREATE TABLE "commercial_document_renders" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "establishment_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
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
    "revision" INTEGER NOT NULL DEFAULT 1,
    "rendered_at" TIMESTAMPTZ(6) NOT NULL,
    "supersedes_render_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "commercial_document_renders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "commercial_document_renders_id_org_key" UNIQUE ("id", "organization_id"),
    CONSTRAINT "commercial_document_renders_snapshot_version_check" CHECK ("snapshot_version" > 0),
    CONSTRAINT "commercial_document_renders_revision_check" CHECK ("revision" > 0),
    CONSTRAINT "commercial_document_renders_snapshot_hash_check" CHECK ("snapshot_hash" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "commercial_document_renders_locale_check" CHECK (length(trim("locale")) > 0),
    CONSTRAINT "commercial_document_renders_revision_parent_check" CHECK ("supersedes_render_id" IS NULL OR "supersedes_render_id" <> "id"),
    CONSTRAINT "commercial_document_renders_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "commercial_document_renders_document_scope_fkey" FOREIGN KEY ("document_id", "organization_id", "establishment_id") REFERENCES "documents"("id", "organization_id", "establishment_id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "commercial_document_renders_establishment_scope_fkey" FOREIGN KEY ("establishment_id", "organization_id") REFERENCES "establishments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "commercial_document_renders_product_fkey" FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "commercial_document_renders_supersedes_fkey" FOREIGN KEY ("supersedes_render_id", "organization_id") REFERENCES "commercial_document_renders"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "commercial_document_renders_document_scope_key" ON "commercial_document_renders"("document_id", "organization_id", "establishment_id");
CREATE UNIQUE INDEX "commercial_document_render_revision_key" ON "commercial_document_renders"("organization_id", "source_type", "source_id", "document_type", "format", "revision");
CREATE INDEX "commercial_document_renders_source_idx" ON "commercial_document_renders"("organization_id", "source_type", "source_id", "document_type", "format", "created_at");

CREATE FUNCTION "reject_commercial_document_render_update"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'commercial document render snapshots are immutable' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "commercial_document_renders_immutable_update"
BEFORE UPDATE ON "commercial_document_renders"
FOR EACH ROW EXECUTE FUNCTION "reject_commercial_document_render_update"();

CREATE FUNCTION "validate_commercial_document_render_revision"() RETURNS trigger AS $$
DECLARE
  previous "commercial_document_renders"%ROWTYPE;
BEGIN
  IF NEW.supersedes_render_id IS NULL THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'first commercial document render revision must be 1' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO previous
  FROM "commercial_document_renders"
  WHERE "id" = NEW.supersedes_render_id
    AND "organization_id" = NEW.organization_id;

  IF NOT FOUND
    OR previous."source_type" <> NEW."source_type"
    OR previous."source_id" <> NEW."source_id"
    OR previous."document_type" <> NEW."document_type"
    OR previous."format" <> NEW."format"
    OR previous."revision" + 1 <> NEW."revision" THEN
    RAISE EXCEPTION 'commercial document render revision lineage is invalid' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "commercial_document_renders_revision_lineage"
BEFORE INSERT ON "commercial_document_renders"
FOR EACH ROW EXECUTE FUNCTION "validate_commercial_document_render_revision"();
