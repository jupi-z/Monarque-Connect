CREATE TYPE "QuotaPeriodBasis" AS ENUM ('BILLING_PERIOD', 'UTC_CALENDAR_MONTH');

ALTER TABLE "plan_version_quotas"
ADD COLUMN "period_basis" "QuotaPeriodBasis" NOT NULL DEFAULT 'BILLING_PERIOD';
