# Monarque Connect pilot deployment

The default Compose file deploys only the API and events worker. PostgreSQL and
the S3-compatible document store are host-managed services; the pilot currently
uses MinIO on `127.0.0.1:3411`. This keeps an unavailable optional MinIO CLI
image from blocking an application-only release.

The pilot must use `NODE_ENV=staging` or `production` with
`PILOT_FREE_MODE=true`, `FAIRSCALE_BILLING_PROVIDER=DISABLED` and
`FAIRSCALE_BILLING_LIVE_ENABLED=false`. In that mode checkout, payment
attempts, provider webhooks, renewals and dunning are blocked by the API.

The `.env` file is deployment-only and must never be committed. Before the
first start, copy `.env.example` to `.env`, replace every placeholder, create
the dedicated PostgreSQL role/database, and run the storage preflight against
the configured bucket. Keep the object store available before starting the API
and worker. Nginx should proxy only to the API's loopback port after the stack
is healthy.

## Post-release routing verification

The Nginx `location ^~ /api/v1/` upstream must match the `PORT` of the
currently active API release. Do not leave it pointed at an older candidate
port after switching releases. Before reloading Nginx, validate the target's
`/api/v1/health/ready`; after reload, run the public-edge check below so that
the domain is verified through Nginx rather than by probing a container port.

```sh
npm run pilot:production-smoke
```

This command performs read-only GET requests. It checks both health endpoints,
that the public billing catalog exposes only the eight active v2 plan-period
prices and six v2 establishment add-ons without discounts, and that an
unauthenticated organization request is rejected. It creates no accounts,
quotes, payments, or business data. Set `CONNECT_PRODUCTION_BASE_URL` only when
the operator intentionally needs to check a different deployment.

Keep a copy of the previous Nginx configuration outside `sites-enabled` before
changing the upstream. Run `nginx -t` before reload and repeat the smoke check
after reload. The production pilot must remain free and the PSP disabled until
the applicable provider contract and fee schedule are verified and approved.

For the pilot's host-managed MinIO, deploy with:

```sh
docker compose -f compose.yml up -d --build
```

On a separate host that has no host-managed S3-compatible store, the optional
Compose-managed MinIO services can be included explicitly:

```sh
docker compose -f compose.yml -f compose.with-object-storage.yml up -d --build
```

Do not use the optional overlay on the pilot VPS while its systemd MinIO owns
loopback port `3411`. The overlay is a separate deployment choice and does not
replace the pilot's systemd service or its data.
