# Quota period basis — additive foundation

**Status: IMPLEMENTED; compatibility behavior TESTED; no new commercial quota activated.**

This change adds an explicit period basis to `PlanVersionQuota` so future recurring usage limits can use UTC calendar months even when a subscription is paid annually. It is a technical prerequisite for ECON-2 in [the commercial-policy execution baseline](153_CONNECT_COMMERCIAL_POLICY_EXECUTION_BASELINE.md) and the approved [commercial-policy ADR](ADR_CONNECT_COMMERCIAL_POLICY_2026-12-05.md).

## Contract

- `CAPACITY` quotas always use the stable key `CURRENT`.
- `PERIODIC` quotas default to `BILLING_PERIOD`, preserving the existing monthly/yearly key behavior.
- A quota explicitly configured as `UTC_CALENDAR_MONTH` uses `YYYY-MM` derived from the UTC timestamp, independent of billing cadence.
- Existing rows receive `BILLING_PERIOD` through a non-destructive database default. No usage rows, plan prices, subscriptions, entitlements, or historical snapshots are rewritten.
- This migration does not configure new plan limits, turn on commercial billing, remove legacy FairScale compatibility, or change pilot access.

## Verification

Unit tests cover capacity keys, compatibility defaults, annual billing with UTC-month usage, and UTC month-boundary conversion. Prisma validation, migration proofs, PostgreSQL integration suites, and full CI are required on the PR head before merge. No production database is migrated by this change.

## Follow-up gates

Before activating any plan quota, define its unit and enforcement path, confirm tenant/product attribution, add PostgreSQL concurrency and idempotency tests, and preserve already committed financial operations. The shared membership/establishment capacity model remains blocked by Core issue #259 and is not decided here.
