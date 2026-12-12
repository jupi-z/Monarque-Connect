# Platform organization directory contract

Status: `IMPLEMENTED / TESTED / MERGED`. PR #321 merged to `main` at `bd3cec9cf11e1d8a595d5b8d1fd9534a98d9bd1a`; GitHub-hosted PR validation run #48905653775 passed on exact head `cd4974c2d3473e406d2befefcf8d46cfe7f3b90e`, and post-merge run #48907587047 passed on the merge SHA. This read-only endpoint supports internal platform workflows that need to select an organization. It is not a public directory and does not grant access to tenant resources.

## Contract

`GET /api/v1/platform/organizations?q=&after=&limit=` returns a bounded, keyset-paginated list. `q`, when present, must contain 2–80 characters and searches organization name and handle case-insensitively. `limit` is 1–100 and defaults to 50. Results are ordered by creation time and UUID, newest first.

The response contains only `id`, `name`, `handle`, `status`, and `createdAt`; it never returns contacts, legal names, addresses, memberships, or financial records. This API is accessible only to server-configured platform administrators and is protected by the Core `PlatformAuthorizationService`. It is not an authorization substitute: every subsequent operation must re-check its own platform or tenant policy.

## Compatibility and use

The endpoint completes the existing OpenAPI `platformListOrganizations` operation. It is read-only and introduces no migration. Economic cost records and allocations continue to enforce their own platform-admin authorization, independent review, idempotency, and audit/outbox rules.

The directory may be used by an internal cost-evidence console to select an organization. It does not measure cost, prove an allocation rationale, calculate contribution margin, or authorize customer billing.

## Delivery evidence — 2026-12-12

The dependent frontend console was delivered by Monarque-Connect-Frontend PR #148 at merge SHA `4f80772c65d56d2f90dd42bdaacf026a4d2029ea`. Its final PR head `7923bb7eaf6a9103f636c6bafd32479f5c101a97` passed GitHub-hosted CI run #48984573112 (attempt 2), including lint, typecheck, 24 unit tests, production build, 114 Playwright E2E tests, UI screenshots and release-bundle checks. Post-merge CI run #48985109163 passed on the exact merge SHA. The first Playwright attempt found a Next.js dynamic-route segment-name collision; the allocations route was normalized to `[id]` without changing its URL, and the successful rerun proves the app server starts.

Both repositories were restored to private and verified private after their hosted runs. These changes have not been deployed to production. The console is an internal evidence-entry/review surface; provider cost ingestion, complete cost coverage and contribution margin remain unmeasured.
