-- Publish the already approved Connect tariff in the database catalog.
-- The application image runs migrations but intentionally does not run the
-- Prisma seed, so tariff availability must not depend on a manual seed step.
-- Historical price versions and existing quote/subscription snapshots remain
-- untouched.

INSERT INTO "product_catalog" ("code", "display_name")
VALUES ('MONARQUE_CONNECT', 'Monarque Connect')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "plans" ("code", "product_code", "name", "description")
VALUES
  ('CONNECT', 'MONARQUE_CONNECT', 'Connect', 'Visibility, catalog and opportunities.'),
  ('OPERATIONS', 'MONARQUE_CONNECT', 'Operations', 'Connect plus daily operational workflows.'),
  ('BUSINESS', 'MONARQUE_CONNECT', 'Business', 'Operations plus purchasing, inventory, cash and projects.'),
  ('ENTERPRISE', 'MONARQUE_CONNECT', 'Enterprise', 'All MVP modules with configurable governance.')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "price_versions" (
  "id", "product_code", "plan_code", "version", "billing_period", "currency", "status",
  "base_amount_minor", "welcome_amount_minor", "annual_discount_amount_minor",
  "included_establishments", "starts_at", "published_at"
)
VALUES
  ('72000000-0000-4000-8000-000000000001', 'MONARQUE_CONNECT', 'CONNECT', 2, 'MONTHLY', 'USD', 'ACTIVE', 0, 0, 0, 1, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'),
  ('72000000-0000-4000-8000-000000000002', 'MONARQUE_CONNECT', 'CONNECT', 2, 'YEARLY', 'USD', 'ACTIVE', 0, 0, 0, 1, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'),
  ('72000000-0000-4000-8000-000000000003', 'MONARQUE_CONNECT', 'OPERATIONS', 2, 'MONTHLY', 'USD', 'ACTIVE', 2500, 2500, 0, 1, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'),
  ('72000000-0000-4000-8000-000000000004', 'MONARQUE_CONNECT', 'OPERATIONS', 2, 'YEARLY', 'USD', 'ACTIVE', 30000, 30000, 0, 1, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'),
  ('72000000-0000-4000-8000-000000000005', 'MONARQUE_CONNECT', 'BUSINESS', 2, 'MONTHLY', 'USD', 'ACTIVE', 5500, 5500, 0, 3, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'),
  ('72000000-0000-4000-8000-000000000006', 'MONARQUE_CONNECT', 'BUSINESS', 2, 'YEARLY', 'USD', 'ACTIVE', 66000, 66000, 0, 3, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'),
  ('72000000-0000-4000-8000-000000000007', 'MONARQUE_CONNECT', 'ENTERPRISE', 2, 'MONTHLY', 'USD', 'ACTIVE', 15000, 15000, 0, 5, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'),
  ('72000000-0000-4000-8000-000000000008', 'MONARQUE_CONNECT', 'ENTERPRISE', 2, 'YEARLY', 'USD', 'ACTIVE', 180000, 180000, 0, 5, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z')
ON CONFLICT ("plan_code", "version", "billing_period") DO NOTHING;

INSERT INTO "price_components" (
  "id", "price_version_id", "code", "kind", "currency", "amount_minor", "capacity_units"
)
SELECT component."id", price."id", component."code", component."kind"::"PriceComponentKind",
       component."currency", component."amount_minor", component."capacity_units"
FROM (VALUES
  ('73000000-0000-4000-8000-000000000001'::uuid, 'OPERATIONS', 'MONTHLY'::"BillingPeriod", 'ESTABLISHMENT', 'ESTABLISHMENT_ADDON', 'USD', 800::bigint, 1),
  ('73000000-0000-4000-8000-000000000002'::uuid, 'OPERATIONS', 'YEARLY'::"BillingPeriod", 'ESTABLISHMENT', 'ESTABLISHMENT_ADDON', 'USD', 9600::bigint, 1),
  ('73000000-0000-4000-8000-000000000003'::uuid, 'BUSINESS', 'MONTHLY'::"BillingPeriod", 'ESTABLISHMENT', 'ESTABLISHMENT_ADDON', 'USD', 800::bigint, 1),
  ('73000000-0000-4000-8000-000000000004'::uuid, 'BUSINESS', 'YEARLY'::"BillingPeriod", 'ESTABLISHMENT', 'ESTABLISHMENT_ADDON', 'USD', 9600::bigint, 1),
  ('73000000-0000-4000-8000-000000000005'::uuid, 'ENTERPRISE', 'MONTHLY'::"BillingPeriod", 'ESTABLISHMENT', 'ESTABLISHMENT_ADDON', 'USD', 800::bigint, 1),
  ('73000000-0000-4000-8000-000000000006'::uuid, 'ENTERPRISE', 'YEARLY'::"BillingPeriod", 'ESTABLISHMENT', 'ESTABLISHMENT_ADDON', 'USD', 9600::bigint, 1)
) AS component("id", "plan_code", "billing_period", "code", "kind", "currency", "amount_minor", "capacity_units")
JOIN "price_versions" price
  ON price."product_code" = 'MONARQUE_CONNECT'
  AND price."plan_code" = component."plan_code"
  AND price."version" = 2
  AND price."billing_period" = component."billing_period"
ON CONFLICT ("price_version_id", "code") DO NOTHING;

DO $$
DECLARE
  expected_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO expected_count
  FROM "price_versions"
  WHERE "product_code" = 'MONARQUE_CONNECT' AND "version" = 2
    AND "status" = 'ACTIVE' AND "currency" = 'USD'
    AND "welcome_amount_minor" = "base_amount_minor"
    AND "annual_discount_amount_minor" = 0
    AND "published_at" = '2026-12-06T00:00:00Z'::timestamptz;

  IF expected_count <> 8 THEN
    RAISE EXCEPTION 'Connect tariff v2 conflicts with an existing catalog row; expected 8 exact published plan-period rows, found %', expected_count;
  END IF;

  SELECT COUNT(*) INTO expected_count
  FROM "price_components" component
  JOIN "price_versions" price ON price."id" = component."price_version_id"
  WHERE price."product_code" = 'MONARQUE_CONNECT' AND price."version" = 2
    AND component."code" = 'ESTABLISHMENT'
    AND component."kind" = 'ESTABLISHMENT_ADDON'
    AND component."currency" = 'USD' AND component."capacity_units" = 1
    AND component."amount_minor" = CASE price."billing_period" WHEN 'MONTHLY' THEN 800 ELSE 9600 END;

  IF expected_count <> 6 THEN
    RAISE EXCEPTION 'Connect tariff v2 conflicts with an existing establishment add-on; expected 6 exact price components, found %', expected_count;
  END IF;
END $$;
