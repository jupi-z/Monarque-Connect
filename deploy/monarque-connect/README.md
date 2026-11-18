# Monarque Connect pilot deployment

This compose stack is intentionally isolated from the VPS applications already
running on the host. PostgreSQL remains the host cluster on `127.0.0.1:5432`,
while document objects use a dedicated MinIO volume and loopback port.

The pilot must use `NODE_ENV=staging` or `production` with
`PILOT_FREE_MODE=true`, `FAIRSCALE_BILLING_PROVIDER=DISABLED` and
`FAIRSCALE_BILLING_LIVE_ENABLED=false`. In that mode checkout, payment
attempts, provider webhooks, renewals and dunning are blocked by the API.

The `.env` file is deployment-only and must never be committed. Before the
first start, copy `.env.example` to `.env`, replace every placeholder, create
the dedicated PostgreSQL role/database and run the storage
preflight against the configured bucket. Nginx should proxy only to the API's
loopback port after the stack is healthy.
