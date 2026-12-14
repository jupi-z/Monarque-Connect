BEGIN;

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'OWNER_TRANSFER_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'OWNER_TRANSFER_ACCEPTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'OWNER_TRANSFER_REJECTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'OWNER_TRANSFER_CANCELED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'OWNER_TRANSFER_EXPIRED';

CREATE TYPE "OwnerTransferStatus" AS ENUM (
  'PENDING',
  'ACCEPTED',
  'REJECTED',
  'CANCELED',
  'EXPIRED'
);

CREATE TABLE "owner_transfer_requests" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "source_membership_id" UUID NOT NULL,
  "target_membership_id" UUID NOT NULL,
  "status" "OwnerTransferStatus" NOT NULL DEFAULT 'PENDING',
  "reason" VARCHAR(500) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_at" TIMESTAMPTZ(6),
  "rejected_at" TIMESTAMPTZ(6),
  "canceled_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "owner_transfer_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "owner_transfer_requests_distinct_members_check" CHECK ("source_membership_id" <> "target_membership_id"),
  CONSTRAINT "owner_transfer_requests_expiry_after_creation_check" CHECK ("expires_at" > "created_at"),
  CONSTRAINT "owner_transfer_requests_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "owner_transfer_requests_source_membership_fkey"
    FOREIGN KEY ("source_membership_id", "organization_id") REFERENCES "memberships"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "owner_transfer_requests_target_membership_fkey"
    FOREIGN KEY ("target_membership_id", "organization_id") REFERENCES "memberships"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "owner_transfer_requests_status_timestamps_check" CHECK (
    ("status" <> 'ACCEPTED' OR "accepted_at" IS NOT NULL) AND
    ("status" <> 'REJECTED' OR "rejected_at" IS NOT NULL) AND
    ("status" <> 'CANCELED' OR "canceled_at" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "owner_transfer_requests_one_pending_per_organization_idx"
  ON "owner_transfer_requests"("organization_id")
  WHERE "status" = 'PENDING';
CREATE INDEX "owner_transfer_requests_organization_status_expiry_idx"
  ON "owner_transfer_requests"("organization_id", "status", "expires_at");
CREATE INDEX "owner_transfer_requests_source_status_idx"
  ON "owner_transfer_requests"("source_membership_id", "status");
CREATE INDEX "owner_transfer_requests_target_status_idx"
  ON "owner_transfer_requests"("target_membership_id", "status");

COMMIT;
