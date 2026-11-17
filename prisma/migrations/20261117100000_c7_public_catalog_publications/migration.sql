ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'CATALOG_OFFER_PUBLICATION_CHANGED';

CREATE TYPE "PublicCatalogPublicationStatus" AS ENUM ('PUBLISHED', 'UNPUBLISHED');

CREATE TABLE "public_catalog_publications" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "product_code" VARCHAR(64) NOT NULL,
  "offer_id" UUID NOT NULL,
  "establishment_id" UUID NOT NULL,
  "status" "PublicCatalogPublicationStatus" NOT NULL DEFAULT 'PUBLISHED',
  "published_by_user_id" UUID NOT NULL,
  "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "unpublished_at" TIMESTAMPTZ(6),
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "public_catalog_publications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "public_catalog_publications_version_check" CHECK ("version" > 0),
  CONSTRAINT "public_catalog_publications_status_timestamps_check"
    CHECK (("status" = 'PUBLISHED' AND "unpublished_at" IS NULL) OR ("status" = 'UNPUBLISHED' AND "unpublished_at" IS NOT NULL)),
  CONSTRAINT "public_catalog_publications_scope_offer_establishment_key"
    UNIQUE ("organization_id", "product_code", "offer_id", "establishment_id"),
  CONSTRAINT "public_catalog_publications_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "public_catalog_publications_product_code_fkey"
    FOREIGN KEY ("product_code") REFERENCES "product_catalog"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "public_catalog_publications_offer_org_product_fkey"
    FOREIGN KEY ("offer_id", "organization_id", "product_code")
    REFERENCES "commercial_offers"("id", "organization_id", "product_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "public_catalog_publications_establishment_org_fkey"
    FOREIGN KEY ("establishment_id", "organization_id")
    REFERENCES "establishments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "public_catalog_publications_published_by_user_id_fkey"
    FOREIGN KEY ("published_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "public_catalog_publications_public_listing_idx"
  ON "public_catalog_publications"("organization_id", "product_code", "establishment_id", "status", "published_at", "id");
