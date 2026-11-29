ALTER TABLE "leads"
    ADD COLUMN "converted_opportunity_id" UUID;

CREATE UNIQUE INDEX "leads_id_organization_id_key"
    ON "leads"("id", "organization_id");

CREATE UNIQUE INDEX "leads_converted_opportunity_id_organization_id_key"
    ON "leads"("converted_opportunity_id", "organization_id");

ALTER TABLE "leads"
    ADD CONSTRAINT "leads_converted_opportunity_id_organization_id_fkey"
    FOREIGN KEY ("converted_opportunity_id", "organization_id")
    REFERENCES "opportunities"("id", "organization_id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
