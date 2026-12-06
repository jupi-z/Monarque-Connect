ALTER TABLE "price_components"
  ADD COLUMN "quota_code" VARCHAR(80),
  ADD COLUMN "quota_amount" BIGINT;

ALTER TABLE "price_components"
  ADD CONSTRAINT "price_components_quota_addon_check" CHECK (
    ("kind" = 'QUOTA_ADDON' AND "quota_code" IS NOT NULL AND "quota_code" ~ '^[A-Z][A-Z0-9_]{1,79}$' AND "quota_amount" IS NOT NULL AND "quota_amount" > 0)
    OR
    ("kind" <> 'QUOTA_ADDON' AND "quota_code" IS NULL AND "quota_amount" IS NULL)
  );
