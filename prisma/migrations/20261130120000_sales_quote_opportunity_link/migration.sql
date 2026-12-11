ALTER TABLE "opportunities"
  ADD CONSTRAINT "opportunities_id_organization_establishment_key"
  UNIQUE ("id", "organization_id", "establishment_id");

ALTER TABLE "quotes"
  ADD COLUMN "opportunity_id" UUID;

CREATE INDEX "quotes_organization_opportunity_idx"
  ON "quotes" ("organization_id", "opportunity_id");

ALTER TABLE "quotes"
  ADD CONSTRAINT "quotes_opportunity_scope_fkey"
  FOREIGN KEY ("opportunity_id", "organization_id", "establishment_id")
  REFERENCES "opportunities" ("id", "organization_id", "establishment_id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
