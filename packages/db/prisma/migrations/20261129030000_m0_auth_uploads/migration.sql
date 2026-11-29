-- M0 backend: sign-up context on users (AUTH-01 additional fields) and the upload lifecycle on file_objects (UPL-01..06).

ALTER TABLE "users"
  ADD COLUMN "signup_account_type" TEXT,
  ADD COLUMN "signup_country" CHAR(2),
  ADD COLUMN "terms_accepted_at" TIMESTAMPTZ(3);
ALTER TABLE "users" ADD CONSTRAINT "users_signup_account_type_ck"
  CHECK ("signup_account_type" IS NULL OR "signup_account_type" IN ('buyer', 'supplier'));
ALTER TABLE "users" ADD CONSTRAINT "users_signup_country_fmt"
  CHECK ("signup_country" IS NULL OR "signup_country" ~ '^[A-Z]{2}$');

ALTER TABLE "file_objects"
  ALTER COLUMN "sha256" DROP NOT NULL,
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ready',
  ADD COLUMN "company_kind" "company_kind",
  ADD COLUMN "company_id" UUID,
  ADD COLUMN "attached_type" TEXT,
  ADD COLUMN "attached_id" UUID;
ALTER TABLE "file_objects" ADD CONSTRAINT "file_objects_status_ck"
  CHECK ("status" IN ('pending', 'ready', 'attached'));
-- A hash is recorded as soon as the file is verified; only a pending intent may lack one.
ALTER TABLE "file_objects" ADD CONSTRAINT "file_objects_sha256_ck"
  CHECK ("sha256" IS NOT NULL OR "status" = 'pending');
ALTER TABLE "file_objects" ADD CONSTRAINT "file_objects_attachment_ck"
  CHECK (("attached_type" IS NULL) = ("attached_id" IS NULL));
ALTER TABLE "file_objects" ADD CONSTRAINT "file_objects_company_ck"
  CHECK (("company_kind" IS NULL) = ("company_id" IS NULL));

CREATE INDEX "file_objects_company_id_idx" ON "file_objects"("company_id");
CREATE INDEX "file_objects_attached_type_attached_id_idx" ON "file_objects"("attached_type", "attached_id");

-- Better Auth session additionalFields: active workspace (ME-02), staff 2FA passed in this session, last activity
-- for the 30-minute staff idle timeout (BR-AUTH-01/02).
ALTER TABLE "sessions"
  ADD COLUMN "active_workspace" TEXT,
  ADD COLUMN "two_factor_verified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "last_active_at" TIMESTAMPTZ(3);

-- Buyer onboarding contact block and target markets (ONB-01, WF-132).
ALTER TABLE "buyer_companies"
  ADD COLUMN "contact_name" TEXT,
  ADD COLUMN "contact_job_title" TEXT,
  ADD COLUMN "contact_phone" TEXT,
  ADD COLUMN "contact_email" TEXT,
  ADD COLUMN "target_markets" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Rate-limit buckets (Better Auth database storage + /api/v1 limiter).
CREATE TABLE "rate_limits" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "last_request" BIGINT NOT NULL,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "rate_limits_key_key" ON "rate_limits"("key");
CREATE INDEX "rate_limits_last_request_idx" ON "rate_limits"("last_request");

-- Idempotency-Key replay store (24 h).
CREATE TABLE "idempotency_keys" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "operation_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "response_status" INTEGER,
    "response_body" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "idempotency_keys_status_ck" CHECK ("status" IN ('in_progress', 'completed'))
);
CREATE UNIQUE INDEX "idempotency_keys_user_id_operation_id_key_key" ON "idempotency_keys"("user_id", "operation_id", "key");
CREATE INDEX "idempotency_keys_created_at_idx" ON "idempotency_keys"("created_at");
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
