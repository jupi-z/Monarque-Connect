# Platform organization directory contract

Status: `IN_PROGRESS` until the delivery PR's hosted validation passes. This read-only endpoint supports internal platform workflows that need to select an organization. It is not a public directory and does not grant access to tenant resources.

## Contract

`GET /api/v1/platform/organizations?q=&after=&limit=` returns a bounded, keyset-paginated list. `q`, when present, must contain 2–80 characters and searches organization name and handle case-insensitively. `limit` is 1–100 and defaults to 50. Results are ordered by creation time and UUID, newest first.

The response contains only `id`, `name`, `handle`, `status`, and `createdAt`; it never returns contacts, legal names, addresses, memberships, or financial records. This API is accessible only to server-configured platform administrators and is protected by the Core `PlatformAuthorizationService`. It is not an authorization substitute: every subsequent operation must re-check its own platform or tenant policy.

## Compatibility and use

The endpoint completes the existing OpenAPI `platformListOrganizations` operation. It is read-only and introduces no migration. Economic cost records and allocations continue to enforce their own platform-admin authorization, independent review, idempotency, and audit/outbox rules.

The directory may be used by an internal cost-evidence console to select an organization. It does not measure cost, prove an allocation rationale, calculate contribution margin, or authorize customer billing.
