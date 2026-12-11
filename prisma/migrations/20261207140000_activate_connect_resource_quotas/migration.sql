-- Publish only the complete Connect resource quota versions (monthly v8,
-- yearly v9). Existing subscriptions retain their immutable planVersionId.
-- Empty databases are seeded after migrations and create these rows as ACTIVE.
DO $$
DECLARE
  version_count INTEGER;
  quota_count INTEGER;
  mismatch_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO version_count
  FROM "plan_versions"
  WHERE "product_code" = 'MONARQUE_CONNECT' AND "plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
    AND (("version" = 8 AND "billing_period" = 'MONTHLY') OR ("version" = 9 AND "billing_period" = 'YEARLY'));

  IF version_count = 0 THEN
    RETURN;
  END IF;
  IF version_count <> 8 THEN
    RAISE EXCEPTION 'Cannot publish Connect resource quotas: expected 8 plan versions, found %', version_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM "plan_versions"
    WHERE "product_code" = 'MONARQUE_CONNECT' AND "plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
      AND (("version" = 8 AND "billing_period" = 'MONTHLY') OR ("version" = 9 AND "billing_period" = 'YEARLY'))
      AND ("currency" <> 'USD' OR NOT (
        ("status" = 'DRAFT' AND "published_at" IS NULL) OR
        ("status" = 'ACTIVE' AND "published_at" = '2026-12-07T00:00:00Z'::timestamptz)
      ))
  ) THEN
    RAISE EXCEPTION 'Cannot publish Connect resource quotas: unexpected currency or publication state';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "subscriptions" subscription
    JOIN "plan_versions" version ON version."id" = subscription."plan_version_id"
    WHERE version."product_code" = 'MONARQUE_CONNECT' AND version."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
      AND ((version."version" = 8 AND version."billing_period" = 'MONTHLY') OR (version."version" = 9 AND version."billing_period" = 'YEARLY'))
  ) THEN
    RAISE EXCEPTION 'Cannot publish Connect resource quotas: a candidate version is already referenced by a subscription';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "plan_versions" target
    JOIN "plan_versions" baseline ON baseline."product_code" = target."product_code"
      AND baseline."plan_code" = target."plan_code"
      AND baseline."billing_period" = target."billing_period"
      AND baseline."version" = CASE target."version" WHEN 8 THEN 2 ELSE 3 END
    WHERE target."product_code" = 'MONARQUE_CONNECT' AND target."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
      AND ((target."version" = 8 AND target."billing_period" = 'MONTHLY') OR (target."version" = 9 AND target."billing_period" = 'YEARLY'))
      AND (
        EXISTS (
          SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = target."id"
          EXCEPT
          SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = baseline."id"
        ) OR EXISTS (
          SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = baseline."id"
          EXCEPT
          SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = target."id"
        )
      )
  ) THEN
    RAISE EXCEPTION 'Cannot publish Connect resource quotas: candidate module entitlements differ from the approved active plan versions';
  END IF;

  -- Older supported upgrade fixtures seed these versions before the
  -- UTC_CALENDAR_MONTH enum/column exists, so the monthly document quota is
  -- intentionally omitted by that seed. Backfill only that known missing row;
  -- conflicting or other missing values remain visible to the exact checks below.
  WITH plan_caps("plan_code", "version", "billing_period", "documents") AS (
    VALUES
      ('CONNECT', 8, 'MONTHLY', 0::bigint),
      ('CONNECT', 9, 'YEARLY', 0::bigint),
      ('OPERATIONS', 8, 'MONTHLY', 500::bigint),
      ('OPERATIONS', 9, 'YEARLY', 500::bigint),
      ('BUSINESS', 8, 'MONTHLY', 3000::bigint),
      ('BUSINESS', 9, 'YEARLY', 3000::bigint),
      ('ENTERPRISE', 8, 'MONTHLY', 15000::bigint),
      ('ENTERPRISE', 9, 'YEARLY', 15000::bigint)
  )
  INSERT INTO "plan_version_quotas" (
    "id", "plan_version_id", "quota_code", "unit", "mode", "period_basis", "limit_value"
  )
  SELECT gen_random_uuid(), p."id", 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY',
    'COUNT'::"QuotaUnit", 'PERIODIC'::"QuotaMode", 'UTC_CALENDAR_MONTH'::"QuotaPeriodBasis", caps."documents"
  FROM plan_caps caps
  JOIN "plan_versions" p ON p."product_code" = 'MONARQUE_CONNECT' AND p."plan_code" = caps."plan_code"
    AND p."version" = caps."version" AND p."billing_period"::text = caps."billing_period"
  WHERE NOT EXISTS (
    SELECT 1 FROM "plan_version_quotas" q
    WHERE q."plan_version_id" = p."id" AND q."quota_code" = 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY'
  );

  WITH plan_caps("plan_code", "version", "billing_period", "members", "establishments", "catalog", "documents", "storage", "file_size") AS (
    VALUES
      ('CONNECT', 8, 'MONTHLY', 2::bigint, 1::bigint, 25::bigint, 0::bigint, 50000000::bigint, 2000000::bigint),
      ('CONNECT', 9, 'YEARLY', 2::bigint, 1::bigint, 25::bigint, 0::bigint, 50000000::bigint, 2000000::bigint),
      ('OPERATIONS', 8, 'MONTHLY', 3::bigint, 1::bigint, 1000::bigint, 500::bigint, 1000000000::bigint, 10000000::bigint),
      ('OPERATIONS', 9, 'YEARLY', 3::bigint, 1::bigint, 1000::bigint, 500::bigint, 1000000000::bigint, 10000000::bigint),
      ('BUSINESS', 8, 'MONTHLY', 8::bigint, 3::bigint, 10000::bigint, 3000::bigint, 5000000000::bigint, 20000000::bigint),
      ('BUSINESS', 9, 'YEARLY', 8::bigint, 3::bigint, 10000::bigint, 3000::bigint, 5000000000::bigint, 20000000::bigint),
      ('ENTERPRISE', 8, 'MONTHLY', 20::bigint, 5::bigint, 50000::bigint, 15000::bigint, 20000000000::bigint, 50000000::bigint),
      ('ENTERPRISE', 9, 'YEARLY', 20::bigint, 5::bigint, 50000::bigint, 15000::bigint, 20000000000::bigint, 50000000::bigint)
  ), expected AS (
    SELECT caps."plan_code", caps."version", caps."billing_period", item."quota_code", item."unit", item."mode", item."period_basis", item."limit_value"
    FROM plan_caps caps
    CROSS JOIN LATERAL (VALUES
      ('MAX_USERS', 'COUNT', 'CAPACITY', 'BILLING_PERIOD', caps."members"),
      ('MAX_ESTABLISHMENTS', 'COUNT', 'CAPACITY', 'BILLING_PERIOD', caps."establishments"),
      ('MAX_CATALOG_REFERENCES', 'COUNT', 'CAPACITY', 'BILLING_PERIOD', caps."catalog"),
      ('MAX_COMMERCIAL_DOCUMENTS_MONTHLY', 'COUNT', 'PERIODIC', 'UTC_CALENDAR_MONTH', caps."documents"),
      ('MAX_STORAGE_BYTES', 'BYTES', 'CAPACITY', 'BILLING_PERIOD', caps."storage"),
      ('MAX_DOCUMENT_FILE_BYTES', 'BYTES', 'CAPACITY', 'BILLING_PERIOD', caps."file_size")
    ) AS item("quota_code", "unit", "mode", "period_basis", "limit_value")
  )
  SELECT COUNT(*) INTO mismatch_count
  FROM expected e
  JOIN "plan_versions" p ON p."product_code" = 'MONARQUE_CONNECT' AND p."plan_code" = e."plan_code"
    AND p."version" = e."version" AND p."billing_period"::text = e."billing_period"
  LEFT JOIN "plan_version_quotas" q ON q."plan_version_id" = p."id" AND q."quota_code" = e."quota_code"
  WHERE q."id" IS NULL OR q."unit"::text <> e."unit" OR q."mode"::text <> e."mode"
    OR q."period_basis"::text <> e."period_basis" OR q."limit_value" <> e."limit_value";

  IF mismatch_count <> 0 THEN
    RAISE EXCEPTION 'Cannot publish Connect resource quotas: % expected quota rows are missing or incorrect', mismatch_count;
  END IF;

  SELECT COUNT(*) INTO quota_count
  FROM "plan_version_quotas" q
  JOIN "plan_versions" p ON p."id" = q."plan_version_id"
  WHERE p."product_code" = 'MONARQUE_CONNECT' AND p."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
    AND ((p."version" = 8 AND p."billing_period" = 'MONTHLY') OR (p."version" = 9 AND p."billing_period" = 'YEARLY'));
  IF quota_count <> 48 THEN
    RAISE EXCEPTION 'Cannot publish Connect resource quotas: expected exactly 48 quota rows, found %', quota_count;
  END IF;

  UPDATE "plan_versions"
  SET "status" = 'ACTIVE', "published_at" = '2026-12-07T00:00:00Z'::timestamptz
  WHERE "product_code" = 'MONARQUE_CONNECT' AND "plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
    AND (("version" = 8 AND "billing_period" = 'MONTHLY') OR ("version" = 9 AND "billing_period" = 'YEARLY'))
    AND "status" = 'DRAFT';
END $$;
