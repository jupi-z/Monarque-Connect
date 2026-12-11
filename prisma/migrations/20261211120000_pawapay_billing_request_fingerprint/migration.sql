ALTER TABLE "billing_payment_attempts"
ADD COLUMN IF NOT EXISTS "request_fingerprint" CHAR(64);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "billing_payment_attempts"
    WHERE "checkout_order_id" IS NOT NULL
      AND "status" IN ('CREATED', 'REQUIRES_ACTION', 'PROCESSING')
    GROUP BY "checkout_order_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce one active payment attempt per checkout order: duplicate active attempts exist';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "billing_payment_attempts"
    WHERE "invoice_id" IS NOT NULL
      AND "status" IN ('CREATED', 'REQUIRES_ACTION', 'PROCESSING')
    GROUP BY "invoice_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce one active payment attempt per invoice: duplicate active attempts exist';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "billing_payment_attempts_one_active_checkout_idx"
ON "billing_payment_attempts" ("checkout_order_id")
WHERE "checkout_order_id" IS NOT NULL AND "status" IN ('CREATED', 'REQUIRES_ACTION', 'PROCESSING');

CREATE UNIQUE INDEX IF NOT EXISTS "billing_payment_attempts_one_active_invoice_idx"
ON "billing_payment_attempts" ("invoice_id")
WHERE "invoice_id" IS NOT NULL AND "status" IN ('CREATED', 'REQUIRES_ACTION', 'PROCESSING');
