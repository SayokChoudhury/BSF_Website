-- Step 64 (Milestone 3): Additive schema for financial statement versions, durable SKIP LOCKED queues,
-- Admin-verified guardian emails, and automated Resend email campaigns.

-- CreateEnum
CREATE TYPE "StatementBatchType" AS ENUM ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL', 'INDIVIDUAL_MANUAL', 'DISCHARGE_SETTLEMENT');

-- CreateEnum
CREATE TYPE "StatementBatchStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JobQueueStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'RETRY', 'FAILED');

-- CreateEnum
CREATE TYPE "StatementPeriodType" AS ENUM ('MONTHLY', 'CUSTOM', 'OVERALL', 'DISCHARGE_FINAL');

-- CreateEnum
CREATE TYPE "StatementArtifactStatus" AS ENUM ('PENDING', 'GENERATING', 'UPLOADING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "EmailCampaignStatus" AS ENUM ('DRAFT', 'PENDING', 'PROCESSING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EmailDeliveryStatus" AS ENUM ('PENDING', 'PROCESSING', 'ACCEPTED', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TriggerSource" AS ENUM ('CRON', 'MANUAL', 'DISCHARGE');

-- AlterTable: patient_admissions
ALTER TABLE "patient_admissions"
  ADD COLUMN "guardian_name" VARCHAR(160),
  ADD COLUMN "guardian_email_verified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "guardian_email_verified_at" TIMESTAMPTZ,
  ADD COLUMN "guardian_email_verification_note" VARCHAR(300),
  ADD COLUMN "guardian_email_verified_by" UUID,
  ADD COLUMN "statement_email_excluded" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "statement_email_exclusion_reason" VARCHAR(300),
  ADD COLUMN "last_settled_cutoff_at" TIMESTAMPTZ;

CREATE INDEX "patient_admissions_guardian_email_verified_statement_emai_idx"
  ON "patient_admissions"("guardian_email_verified", "statement_email_excluded");

ALTER TABLE "patient_admissions"
  ADD CONSTRAINT "patient_admissions_guardian_email_verified_by_fkey"
  FOREIGN KEY ("guardian_email_verified_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: invoice_batches
CREATE TABLE "invoice_batches" (
    "id" UUID NOT NULL,
    "idempotency_key" VARCHAR(120) NOT NULL,
    "batch_type" "StatementBatchType" NOT NULL,
    "billing_year_month" VARCHAR(7),
    "period_start" TIMESTAMPTZ NOT NULL,
    "period_end" TIMESTAMPTZ NOT NULL,
    "trigger_source" "TriggerSource" NOT NULL,
    "triggered_by" UUID,
    "status" "StatementBatchStatus" NOT NULL DEFAULT 'PENDING',
    "total_patients" INTEGER NOT NULL DEFAULT 0,
    "completed_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "github_run_id" VARCHAR(64),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "completed_at" TIMESTAMPTZ,

    CONSTRAINT "invoice_batches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoice_batches_idempotency_key_key" ON "invoice_batches"("idempotency_key");
CREATE INDEX "invoice_batches_billing_year_month_created_at_idx" ON "invoice_batches"("billing_year_month", "created_at" DESC);
CREATE INDEX "invoice_batches_status_created_at_idx" ON "invoice_batches"("status", "created_at" DESC);

-- Prevent concurrent duplicate monthly batches for the same YYYY-MM while allowing cancellation recovery
CREATE UNIQUE INDEX "uq_monthly_invoice_batch_active"
  ON "invoice_batches"("billing_year_month")
  WHERE "batch_type" IN ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL') AND "status" <> 'CANCELLED';

ALTER TABLE "invoice_batches"
  ADD CONSTRAINT "invoice_batches_triggered_by_fkey"
  FOREIGN KEY ("triggered_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: patient_statements
CREATE TABLE "patient_statements" (
    "id" UUID NOT NULL,
    "statement_number" VARCHAR(40) NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "period_type" "StatementPeriodType" NOT NULL,
    "billing_year_month" VARCHAR(7),
    "period_start" TIMESTAMPTZ NOT NULL,
    "period_end" TIMESTAMPTZ NOT NULL,
    "idempotency_key" VARCHAR(160) NOT NULL,
    "is_final_settlement" BOOLEAN NOT NULL DEFAULT false,
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "latest_ready_version_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "patient_statements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "patient_statements_statement_number_key" ON "patient_statements"("statement_number");
CREATE UNIQUE INDEX "patient_statements_idempotency_key_key" ON "patient_statements"("idempotency_key");
CREATE INDEX "patient_statements_patient_name_period_start_idx" ON "patient_statements"("patient_name", "period_start" DESC);
CREATE INDEX "patient_statements_billing_year_month_is_final_settlement_idx" ON "patient_statements"("billing_year_month", "is_final_settlement");

ALTER TABLE "patient_statements"
  ADD CONSTRAINT "patient_statements_patient_name_fkey"
  FOREIGN KEY ("patient_name") REFERENCES "patient_admissions"("patient_name")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: patient_statement_versions
CREATE TABLE "patient_statement_versions" (
    "id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL DEFAULT 1,
    "artifact_status" "StatementArtifactStatus" NOT NULL DEFAULT 'PENDING',
    "regeneration_reason" VARCHAR(300),
    "generated_by" UUID,
    "trigger_source" "TriggerSource" NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "opening_balance_inr" DECIMAL(12,2) NOT NULL,
    "previous_outstanding_inr" DECIMAL(12,2) NOT NULL,
    "payments_received_inr" DECIMAL(12,2) NOT NULL,
    "bills_charges_inr" DECIMAL(12,2) NOT NULL,
    "expenses_inr" DECIMAL(12,2) NOT NULL,
    "advances_inr" DECIMAL(12,2) NOT NULL,
    "adjustments_inr" DECIMAL(12,2) NOT NULL,
    "refunds_inr" DECIMAL(12,2) NOT NULL,
    "total_charges_inr" DECIMAL(12,2) NOT NULL,
    "total_payments_inr" DECIMAL(12,2) NOT NULL,
    "closing_balance_inr" DECIMAL(12,2) NOT NULL,
    "pending_amount_inr" DECIMAL(12,2) NOT NULL,
    "outstanding_amount_inr" DECIMAL(12,2) NOT NULL,
    "snapshot_payload_json" JSONB NOT NULL,
    "storage_bucket" VARCHAR(120),
    "storage_key" TEXT,
    "original_filename" VARCHAR(255),
    "mime_type" VARCHAR(80) NOT NULL DEFAULT 'application/pdf',
    "file_size_bytes" INTEGER,
    "sha256_checksum" VARCHAR(64),
    "generated_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "patient_statement_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_statement_version_positive" CHECK ("version_number" >= 1),
    CONSTRAINT "chk_statement_version_currency_inr" CHECK ("currency" = 'INR')
);

CREATE UNIQUE INDEX "patient_statement_versions_statement_id_version_number_key"
  ON "patient_statement_versions"("statement_id", "version_number");
CREATE INDEX "patient_statement_versions_artifact_status_created_at_idx"
  ON "patient_statement_versions"("artifact_status", "created_at" DESC);

ALTER TABLE "patient_statement_versions"
  ADD CONSTRAINT "patient_statement_versions_statement_id_fkey"
  FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "patient_statement_versions"
  ADD CONSTRAINT "patient_statement_versions_generated_by_fkey"
  FOREIGN KEY ("generated_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: invoice_jobs
CREATE TABLE "invoice_jobs" (
    "id" UUID NOT NULL,
    "job_type" VARCHAR(40) NOT NULL,
    "batch_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "statement_version_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(160) NOT NULL,
    "status" "JobQueueStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "next_run_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ,
    "lock_expires_at" TIMESTAMPTZ,
    "worker_id" VARCHAR(120),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "completed_at" TIMESTAMPTZ,

    CONSTRAINT "invoice_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_invoice_job_attempts" CHECK ("attempt_count" >= 0 AND "max_attempts" >= 1)
);

CREATE UNIQUE INDEX "invoice_jobs_idempotency_key_key" ON "invoice_jobs"("idempotency_key");
CREATE INDEX "invoice_jobs_status_next_run_at_lock_expires_at_idx" ON "invoice_jobs"("status", "next_run_at", "lock_expires_at");
CREATE INDEX "invoice_jobs_batch_id_status_idx" ON "invoice_jobs"("batch_id", "status");

ALTER TABLE "invoice_jobs"
  ADD CONSTRAINT "invoice_jobs_batch_id_fkey"
  FOREIGN KEY ("batch_id") REFERENCES "invoice_batches"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "invoice_jobs"
  ADD CONSTRAINT "invoice_jobs_statement_id_fkey"
  FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "invoice_jobs"
  ADD CONSTRAINT "invoice_jobs_statement_version_id_fkey"
  FOREIGN KEY ("statement_version_id") REFERENCES "patient_statement_versions"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: email_campaigns
CREATE TABLE "email_campaigns" (
    "id" UUID NOT NULL,
    "idempotency_key" VARCHAR(120) NOT NULL,
    "batch_id" UUID,
    "billing_year_month" VARCHAR(7),
    "trigger_source" "TriggerSource" NOT NULL,
    "created_by" UUID,
    "status" "EmailCampaignStatus" NOT NULL DEFAULT 'PENDING',
    "total_recipients" INTEGER NOT NULL DEFAULT 0,
    "verified_recipients" INTEGER NOT NULL DEFAULT 0,
    "excluded_recipients" INTEGER NOT NULL DEFAULT 0,
    "pending_count" INTEGER NOT NULL DEFAULT 0,
    "accepted_count" INTEGER NOT NULL DEFAULT 0,
    "delivered_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "bounced_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "completed_at" TIMESTAMPTZ,

    CONSTRAINT "email_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "email_campaigns_idempotency_key_key" ON "email_campaigns"("idempotency_key");
CREATE INDEX "email_campaigns_billing_year_month_created_at_idx" ON "email_campaigns"("billing_year_month", "created_at" DESC);
CREATE INDEX "email_campaigns_status_created_at_idx" ON "email_campaigns"("status", "created_at" DESC);

ALTER TABLE "email_campaigns"
  ADD CONSTRAINT "email_campaigns_batch_id_fkey"
  FOREIGN KEY ("batch_id") REFERENCES "invoice_batches"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "email_campaigns"
  ADD CONSTRAINT "email_campaigns_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: email_delivery_jobs
CREATE TABLE "email_delivery_jobs" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "statement_version_id" UUID NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "recipient_name_snapshot" VARCHAR(160) NOT NULL,
    "recipient_email_snapshot" VARCHAR(255) NOT NULL,
    "guardian_verified_at_snapshot" TIMESTAMPTZ NOT NULL,
    "idempotency_key" VARCHAR(180) NOT NULL,
    "is_resend" BOOLEAN NOT NULL DEFAULT false,
    "resend_sequence" INTEGER NOT NULL DEFAULT 0,
    "resend_reason" VARCHAR(300),
    "resend_authorized_by" UUID,
    "queue_status" "JobQueueStatus" NOT NULL DEFAULT 'PENDING',
    "delivery_status" "EmailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "provider" VARCHAR(32) NOT NULL DEFAULT 'resend',
    "provider_message_id" VARCHAR(255),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "next_run_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ,
    "lock_expires_at" TIMESTAMPTZ,
    "worker_id" VARCHAR(120),
    "failure_reason" TEXT,
    "trigger_source" "TriggerSource" NOT NULL,
    "initiated_by" UUID,
    "last_attempted_at" TIMESTAMPTZ,
    "accepted_at" TIMESTAMPTZ,
    "delivered_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "email_delivery_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_email_delivery_attempts" CHECK ("attempt_count" >= 0 AND "max_attempts" >= 1 AND "resend_sequence" >= 0)
);

CREATE UNIQUE INDEX "email_delivery_jobs_idempotency_key_key" ON "email_delivery_jobs"("idempotency_key");
CREATE INDEX "email_delivery_jobs_queue_status_next_run_at_lock_expires_at_idx" ON "email_delivery_jobs"("queue_status", "next_run_at", "lock_expires_at");
CREATE INDEX "email_delivery_jobs_campaign_id_delivery_status_idx" ON "email_delivery_jobs"("campaign_id", "delivery_status");
CREATE INDEX "email_delivery_jobs_provider_message_id_idx" ON "email_delivery_jobs"("provider_message_id");

-- Enforce strict email delivery uniqueness per statement version + recipient + resend sequence (unless cancelled)
CREATE UNIQUE INDEX "uq_email_delivery_no_dup_active"
  ON "email_delivery_jobs"("statement_version_id", "recipient_email_snapshot", "resend_sequence")
  WHERE "delivery_status" <> 'CANCELLED';

ALTER TABLE "email_delivery_jobs"
  ADD CONSTRAINT "email_delivery_jobs_campaign_id_fkey"
  FOREIGN KEY ("campaign_id") REFERENCES "email_campaigns"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "email_delivery_jobs"
  ADD CONSTRAINT "email_delivery_jobs_statement_id_fkey"
  FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "email_delivery_jobs"
  ADD CONSTRAINT "email_delivery_jobs_statement_version_id_fkey"
  FOREIGN KEY ("statement_version_id") REFERENCES "patient_statement_versions"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "email_delivery_jobs"
  ADD CONSTRAINT "email_delivery_jobs_patient_name_fkey"
  FOREIGN KEY ("patient_name") REFERENCES "patient_admissions"("patient_name")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "email_delivery_jobs"
  ADD CONSTRAINT "email_delivery_jobs_initiated_by_fkey"
  FOREIGN KEY ("initiated_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "email_delivery_jobs"
  ADD CONSTRAINT "email_delivery_jobs_resend_authorized_by_fkey"
  FOREIGN KEY ("resend_authorized_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
