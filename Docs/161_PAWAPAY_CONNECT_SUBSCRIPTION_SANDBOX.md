# PawaPay — Connect subscription sandbox adapter

**Status: IMPLEMENTED in code; sandbox account validation and end-to-end payment: NOT RUN.** This document covers the Connect SaaS subscription checkout and customer-initiated renewal invoices only. It does not cover merchant sales, POS, payouts, refunds, or payment methods for ZAMUREK.

## Design and safety

- `BillingPaymentProviderPort` is the provider boundary. `PAWAPAY_SANDBOX` is one adapter; a future Stripe Canada adapter can implement the same intent/webhook boundary without changing subscription settlement rules.
- The adapter uses only PawaPay's fixed sandbox origin. Its selector is rejected for staging/production and is independently disabled there at runtime.
- `PILOT_FREE_MODE` and the production FairScale operational-evidence gate remain authoritative. This change does not enable paid checkout or change any pilot tenant's subscription.
- The server persists the payment attempt before calling PawaPay. The payment-attempt UUID is also PawaPay's `depositId` and `clientReferenceId`; retries with the same idempotency key re-submit the same deposit ID. PawaPay network calls are never inside a database transaction.
- Only one active payment attempt is allowed per checkout order or renewal invoice. Row locks serialize creation and partial unique PostgreSQL indexes protect the invariant across app instances; terminal failed attempts can be retried with a new idempotency key.
- A keyed HMAC fingerprint protects idempotency-key reuse with different payer details without storing a reversible phone-number hash. The phone number is sent to PawaPay but is not stored, returned, put in audit metadata, or written to the Outbox.
- The account's active configuration must show an operational DRC (`COD`) deposit rail, USD support, amount/precision limits, signed callbacks enabled, and the exact callback URL. If the account requires signed outbound requests, the adapter signs the exact deposit body with an ECDSA P-256 key held in the sandbox secret store. No implicit FX conversion or price change is attempted.
- The callback is verified over the exact raw request bytes using PawaPay's RFC 9421 ECDSA P-256 signature, digest, signature date/expiry, and public key. The server then checks the final deposit status through PawaPay's sandbox API and matches deposit ID, client reference, amount, and currency before the existing atomic FairScale settlement runs.
- `ACCEPTED` from deposit initiation only means queued for processing; it does not activate a subscription. Final `COMPLETED` is required. `FAILED` leaves the attempt unsuccessful. Repeated callbacks are idempotent in the provider-event inbox.
- Renewal invoices are paid by an explicit customer-initiated deposit. There is no stored mandate and no automatic mobile-money debit.
- PSP surcharges, fee estimation, payer pass-through and legal/contractual authorization are not implemented by this adapter. The current request amount remains exactly the server-issued Billing quote/invoice amount.

## API surface

- `POST /api/v1/organizations/{organizationId}/billing/checkout-orders/{checkoutOrderId}/payment-attempts` starts a Connect subscription deposit. The request uses `provider: PAWAPAY_SANDBOX`, a DRC phone number in international digits (`243` plus nine digits), and a provider code from the account's active configuration.
- `GET /api/v1/organizations/{organizationId}/billing/checkout-orders/{checkoutOrderId}/payment-attempts/{attemptId}` returns a tenant-scoped attempt status without payer details.
- `POST /api/v1/organizations/{organizationId}/billing/invoices/{invoiceId}/payment-attempts` starts a customer-initiated payment for an unpaid Connect subscription invoice.
- `GET /api/v1/organizations/{organizationId}/billing/invoices/{invoiceId}/payment-attempts/{attemptId}` returns the tenant-scoped renewal attempt status.
- PawaPay calls `POST /api/v1/billing/providers/PAWAPAY_SANDBOX/webhook`; it requires signed callbacks and a matching configured HTTPS URL.

## Configuration for a sandbox run

Use a development/test runtime only:

```text
FAIRSCALE_BILLING_PROVIDER=PAWAPAY_SANDBOX
PAWAPAY_API_TOKEN=<sandbox token from secret manager>
PAWAPAY_IDEMPOTENCY_HMAC_SECRET=<stable secret of at least 32 characters>
PAWAPAY_CALLBACK_URL=https://<reachable-sandbox-host>/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook
PAWAPAY_REQUEST_SIGNING_KEY_PEM=<optional sandbox ECDSA P-256 private key, required when active-conf says signedRequestsOnly=true>
PAWAPAY_REQUEST_SIGNING_KEY_ID=<matching sandbox public-key ID, required with the private key>
PILOT_FREE_MODE=false
```

Do not put the token or signing private key in source control, chat, browser code, test fixtures or logs. Register that exact HTTPS callback URL in the PawaPay sandbox account and enable signed callbacks. The callback verifier requires the account's active configuration to confirm the setting. If signed requests are enforced, the matching public key must be registered in the sandbox account. Keep staging/production on `FAIRSCALE_BILLING_PROVIDER=DISABLED`, preserve `PILOT_FREE_MODE=true` for the pilot, and never configure the sandbox adapter as a live provider.

## Test and release evidence

Automated tests cover signed callback verification, raw-body tampering, expiry, callback URL binding, operational provider/currency checks, exact amount serialization, and rejection of an account without a USD DRC deposit rail. These are provider-contract tests with a controlled HTTP transport; they are not proof that the merchant's sandbox account accepts USD or that a mobile-money prompt succeeds.

An authenticated sandbox run remains pending until the sandbox API token is installed in the approved secret store and the dashboard shows the matching operational USD DRC rail and signed callback configuration. No real deposit, live PSP, production release, surcharge, subscription activation or customer charge is authorized by this document.
