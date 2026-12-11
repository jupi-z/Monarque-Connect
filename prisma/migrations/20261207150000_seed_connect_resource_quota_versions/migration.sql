-- Production deploys apply migrations but intentionally do not run the broad
-- reference-data seed. If the approved quota versions were therefore absent
-- when 20261207140000 ran, create them here from the already-published v2/v3
-- entitlement snapshots. Existing subscriptions remain pinned to their IDs.
BEGIN;
DO $$
DECLARE
  candidate_count INTEGER;
  baseline_count INTEGER;
  inserted_count INTEGER;
  quota_count INTEGER;
  mismatch_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO candidate_count
  FROM "plan_versions"
  WHERE "product_code" = 'MONARQUE_CONNECT'
    AND "plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
    AND (("version" = 8 AND "billing_period" = 'MONTHLY') OR ("version" = 9 AND "billing_period" = 'YEARLY'));

  IF candidate_count = 0 THEN
    SELECT COUNT(*) INTO baseline_count
    FROM "plan_versions"
    WHERE "product_code" = 'MONARQUE_CONNECT'
      AND "plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
      AND (("version" = 2 AND "billing_period" = 'MONTHLY') OR ("version" = 3 AND "billing_period" = 'YEARLY'));

    -- A genuinely empty database is seeded after migrations. A populated
    -- database without the complete published baseline is not safe to infer.
    IF baseline_count = 0 THEN
      IF EXISTS (SELECT 1 FROM "subscriptions") THEN
        RAISE EXCEPTION 'Cannot seed Connect resource quotas: subscriptions exist but published baseline versions are absent';
      END IF;
      RETURN;
    END IF;
    IF baseline_count <> 8 THEN
      RAISE EXCEPTION 'Cannot seed Connect resource quotas: expected 8 published baseline versions, found %', baseline_count;
    END IF;

    IF EXISTS (
      SELECT 1 FROM "plan_versions"
      WHERE "product_code" = 'MONARQUE_CONNECT'
        AND "plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
        AND (("version" = 2 AND "billing_period" = 'MONTHLY') OR ("version" = 3 AND "billing_period" = 'YEARLY'))
        AND ("status" <> 'ACTIVE' OR "currency" <> 'USD' OR "published_at" IS NULL)
    ) THEN
      RAISE EXCEPTION 'Cannot seed Connect resource quotas: baseline versions are not published USD plans';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "plan_versions" baseline
      WHERE baseline."product_code" = 'MONARQUE_CONNECT'
        AND baseline."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
        AND ((baseline."version" = 2 AND baseline."billing_period" = 'MONTHLY') OR (baseline."version" = 3 AND baseline."billing_period" = 'YEARLY'))
        AND NOT EXISTS (SELECT 1 FROM "plan_version_modules" module WHERE module."product_code" = baseline."product_code" AND module."plan_version_id" = baseline."id")
    ) THEN
      RAISE EXCEPTION 'Cannot seed Connect resource quotas: a published baseline has no module entitlements';
    END IF;

    INSERT INTO "plan_versions" (
      "id", "product_code", "plan_code", "version", "status", "currency", "billing_period", "published_at"
    )
    SELECT gen_random_uuid(), baseline."product_code", baseline."plan_code",
      CASE baseline."version" WHEN 2 THEN 8 ELSE 9 END,
      'DRAFT'::"PlanVersionStatus", 'USD', baseline."billing_period", NULL
    FROM "plan_versions" baseline
    WHERE baseline."product_code" = 'MONARQUE_CONNECT'
      AND baseline."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
      AND ((baseline."version" = 2 AND baseline."billing_period" = 'MONTHLY') OR (baseline."version" = 3 AND baseline."billing_period" = 'YEARLY'));
    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    IF inserted_count <> 8 THEN
      RAISE EXCEPTION 'Cannot seed Connect resource quotas: expected 8 new plan versions, inserted %', inserted_count;
    END IF;

    INSERT INTO "plan_version_modules" (
      "plan_version_id", "product_code", "module_code", "default_enabled", "entitlement_config_json"
    )
    SELECT target."id", target."product_code", source."module_code", source."default_enabled", source."entitlement_config_json"
    FROM "plan_versions" target
    JOIN "plan_versions" baseline ON baseline."product_code" = target."product_code"
      AND baseline."plan_code" = target."plan_code"
      AND baseline."billing_period" = target."billing_period"
      AND baseline."version" = CASE target."version" WHEN 8 THEN 2 ELSE 3 END
    JOIN "plan_version_modules" source ON source."product_code" = baseline."product_code"
      AND source."plan_version_id" = baseline."id"
    WHERE target."product_code" = 'MONARQUE_CONNECT'
      AND target."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
      AND ((target."version" = 8 AND target."billing_period" = 'MONTHLY') OR (target."version" = 9 AND target."billing_period" = 'YEARLY'));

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
    INSERT INTO "plan_version_quotas" (
      "id", "plan_version_id", "quota_code", "unit", "mode", "period_basis", "limit_value"
    )
    SELECT gen_random_uuid(), target."id", expected."quota_code", expected."unit"::"QuotaUnit",
      expected."mode"::"QuotaMode", expected."period_basis"::"QuotaPeriodBasis", expected."limit_value"
    FROM expected
    JOIN "plan_versions" target ON target."product_code" = 'MONARQUE_CONNECT'
      AND target."plan_code" = expected."plan_code" AND target."version" = expected."version"
      AND target."billing_period"::text = expected."billing_period";
  ELSIF candidate_count <> 8 THEN
    RAISE EXCEPTION 'Cannot seed Connect resource quotas: expected 0 or 8 candidate versions, found %', candidate_count;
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
    RAISE EXCEPTION 'Cannot seed Connect resource quotas: unexpected candidate currency or publication state';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "plan_versions" target
    JOIN "plan_versions" baseline ON baseline."product_code" = target."product_code"
      AND baseline."plan_code" = target."plan_code"
      AND baseline."billing_period" = target."billing_period"
      AND baseline."version" = CASE target."version" WHEN 8 THEN 2 ELSE 3 END
    WHERE target."product_code" = 'MONARQUE_CONNECT'
      AND target."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
      AND ((target."version" = 8 AND target."billing_period" = 'MONTHLY') OR (target."version" = 9 AND target."billing_period" = 'YEARLY'))
      AND (
        EXISTS (SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = target."id"
          EXCEPT SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = baseline."id")
        OR EXISTS (SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = baseline."id"
          EXCEPT SELECT "module_code", "default_enabled", "entitlement_config_json" FROM "plan_version_modules" WHERE "plan_version_id" = target."id")
      )
  ) THEN
    RAISE EXCEPTION 'Cannot seed Connect resource quotas: module entitlements differ from published baselines';
  END IF;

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
    RAISE EXCEPTION 'Cannot seed Connect resource quotas: % expected quota rows are missing or incorrect', mismatch_count;
  END IF;

  SELECT COUNT(*) INTO quota_count
  FROM "plan_version_quotas" q JOIN "plan_versions" p ON p."id" = q."plan_version_id"
  WHERE p."product_code" = 'MONARQUE_CONNECT' AND p."plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
    AND ((p."version" = 8 AND p."billing_period" = 'MONTHLY') OR (p."version" = 9 AND p."billing_period" = 'YEARLY'));
  IF quota_count <> 48 THEN
    RAISE EXCEPTION 'Cannot seed Connect resource quotas: expected exactly 48 quota rows, found %', quota_count;
  END IF;

  UPDATE "plan_versions"
  SET "status" = 'ACTIVE', "published_at" = '2026-12-07T00:00:00Z'::timestamptz
  WHERE "product_code" = 'MONARQUE_CONNECT' AND "plan_code" IN ('CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE')
    AND (("version" = 8 AND "billing_period" = 'MONTHLY') OR ("version" = 9 AND "billing_period" = 'YEARLY'))
    AND "status" = 'DRAFT';
END $$;
COMMIT;
