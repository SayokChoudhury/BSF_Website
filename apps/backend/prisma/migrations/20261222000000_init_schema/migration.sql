-- Consolidated Baseline Migration for Bolpur Shanti Foundation Digital Platform
-- Squashes historical migrations through 2026-12-22 into one canonical schema snapshot.

-- CreateEnum
CREATE TYPE "ContentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNPUBLISHED');

-- CreateEnum
CREATE TYPE "EnquiryCategory" AS ENUM ('ADMISSION', 'COUNSELLING', 'GENERAL', 'DONATION', 'VOLUNTEER');

-- CreateEnum
CREATE TYPE "EnquiryStatus" AS ENUM ('NEW', 'CONTACTED', 'FOLLOW_UP_REQUIRED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ContactMethod" AS ENUM ('PHONE', 'WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "GalleryCategory" AS ENUM ('ACTIVITIES', 'AWARENESS', 'EVENTS', 'CELEBRATIONS', 'INFRASTRUCTURE');

-- CreateEnum
CREATE TYPE "GalleryMediaType" AS ENUM ('IMAGE', 'VIDEO_EMBED');

-- CreateEnum
CREATE TYPE "AnnouncementType" AS ENUM ('NOTICE', 'EVENT', 'AWARENESS_PROGRAMME', 'UPDATE');

-- CreateEnum
CREATE TYPE "FinanceTransactionType" AS ENUM ('PAYMENT', 'BILL', 'EXPENSE', 'ADVANCE', 'ADJUSTMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "FinanceCategory" AS ENUM ('TREATMENT_FEE', 'MEDICINE', 'DOCTOR_VISIT', 'ROOM_BOARD', 'DIAGNOSTICS', 'ADMISSION_ADVANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "FinancePaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'N_A');

-- CreateEnum
CREATE TYPE "FinanceTransactionStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED', 'REFUNDED');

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

-- CreateTable
CREATE TABLE "admin_users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ,
    "last_login_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "module" VARCHAR(50) NOT NULL,
    "description" TEXT,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "user_role_assignments" (
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "assigned_by" UUID,
    "assigned_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_role_assignments_pkey" PRIMARY KEY ("user_id","role_id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "ip_address" INET,
    "user_agent" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enquiries" (
    "id" UUID NOT NULL,
    "reference_code" VARCHAR(24) NOT NULL,
    "enquirer_name" VARCHAR(150) NOT NULL,
    "relationship" VARCHAR(80) NOT NULL,
    "phone" VARCHAR(25) NOT NULL,
    "email" VARCHAR(255),
    "preferred_contact_method" "ContactMethod" NOT NULL,
    "category" "EnquiryCategory" NOT NULL,
    "message" TEXT NOT NULL,
    "status" "EnquiryStatus" NOT NULL DEFAULT 'NEW',
    "assigned_to" UUID,
    "consent_given" BOOLEAN NOT NULL,
    "consent_at" TIMESTAMPTZ NOT NULL,
    "source_page" VARCHAR(100),
    "retention_expires_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enquiry_follow_ups" (
    "id" UUID NOT NULL,
    "enquiry_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "note" TEXT NOT NULL,
    "previous_status" "EnquiryStatus",
    "new_status" "EnquiryStatus",
    "follow_up_date" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enquiry_follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "public_url" TEXT NOT NULL,
    "original_filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(80) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "alt_text" VARCHAR(300) NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "consent_verified" BOOLEAN NOT NULL DEFAULT false,
    "uploaded_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_settings" (
    "id" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "value_json" JSONB NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "website_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "actor_email" VARCHAR(255),
    "action" VARCHAR(100) NOT NULL,
    "resource_type" VARCHAR(60) NOT NULL,
    "resource_id" UUID,
    "metadata_json" JSONB,
    "ip_address" INET,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_pages" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "seo_title" VARCHAR(160),
    "seo_description" VARCHAR(320),
    "published_snapshot_json" JSONB,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "website_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_sections" (
    "id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "section_key" VARCHAR(80) NOT NULL,
    "heading" VARCHAR(200),
    "subheading" TEXT,
    "body_json" JSONB NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_visible" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "page_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "services" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "short_summary" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "is_clinical" BOOLEAN NOT NULL DEFAULT false,
    "clinical_reviewed" BOOLEAN NOT NULL DEFAULT false,
    "cover_media_id" UUID,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_members" (
    "id" UUID NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "designation" VARCHAR(150) NOT NULL,
    "qualifications" VARCHAR(255),
    "qualifications_verified" BOOLEAN NOT NULL DEFAULT false,
    "bio" TEXT NOT NULL,
    "photo_media_id" UUID,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "staff_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gallery_items" (
    "id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "caption" TEXT,
    "category" "GalleryCategory" NOT NULL,
    "media_type" "GalleryMediaType" NOT NULL DEFAULT 'IMAGE',
    "media_id" UUID,
    "external_video_url" TEXT,
    "consent_verified" BOOLEAN NOT NULL DEFAULT false,
    "event_date" DATE,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "gallery_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "testimonials" (
    "id" UUID NOT NULL,
    "author_display_name" VARCHAR(120) NOT NULL,
    "relation_label" VARCHAR(100),
    "quote" TEXT NOT NULL,
    "consent_documented" BOOLEAN NOT NULL DEFAULT false,
    "consent_reference" VARCHAR(150),
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "testimonials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "announcement_type" "AnnouncementType" NOT NULL,
    "event_start_at" TIMESTAMPTZ,
    "cover_media_id" UUID,
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blog_articles" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(160) NOT NULL,
    "title" VARCHAR(220) NOT NULL,
    "excerpt" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "topic" VARCHAR(80) NOT NULL,
    "author_name" VARCHAR(120) NOT NULL,
    "is_medical_topic" BOOLEAN NOT NULL DEFAULT false,
    "medically_reviewed" BOOLEAN NOT NULL DEFAULT false,
    "reviewer_name" VARCHAR(120),
    "cover_media_id" UUID,
    "seo_title" VARCHAR(160),
    "seo_description" VARCHAR(320),
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "blog_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faq_categories" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "faq_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faqs" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "faqs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_admissions" (
    "patient_name" VARCHAR(160) NOT NULL,
    "patient_id" VARCHAR(60) NOT NULL,
    "father_name" VARCHAR(160),
    "age" INTEGER,
    "gender" VARCHAR(40),
    "date_of_birth" DATE,
    "patient_mobile_number" VARCHAR(40),
    "full_address" TEXT,
    "occupation" VARCHAR(120),
    "marital_status" VARCHAR(40),
    "guardian_name" VARCHAR(160),
    "guardian_phone_number" VARCHAR(40),
    "guardian_email" VARCHAR(255),
    "guardian_email_verified" BOOLEAN NOT NULL DEFAULT false,
    "guardian_email_verified_at" TIMESTAMPTZ,
    "guardian_email_verification_note" VARCHAR(300),
    "guardian_email_verified_by" UUID,
    "statement_email_excluded" BOOLEAN NOT NULL DEFAULT false,
    "statement_email_exclusion_reason" VARCHAR(300),
    "last_settled_cutoff_at" TIMESTAMPTZ,
    "patient_photo_url" TEXT,
    "patient_photo_key" TEXT,
    "admission_date" DATE NOT NULL,
    "admission_time" VARCHAR(30),
    "referred_by" VARCHAR(160),
    "admission_type" VARCHAR(80),
    "admission_status" VARCHAR(80) NOT NULL DEFAULT 'Admitted',
    "main_addiction" VARCHAR(160),
    "duration_of_addiction" VARCHAR(120),
    "previous_rehab_history" TEXT,
    "reason_for_admission" TEXT,
    "assigned_counsellor" VARCHAR(160),
    "assigned_room_bed_no" VARCHAR(60),
    "alcohol_consumption_history" TEXT,
    "drug_consumption_history" TEXT,
    "substance_type" VARCHAR(200),
    "daily_consumption_quantity" VARCHAR(160),
    "consumption_frequency" VARCHAR(120),
    "age_at_first_use" INTEGER,
    "last_consumption_date" DATE,
    "withdrawal_symptoms" TEXT,
    "previous_relapse_history" TEXT,
    "family_addiction_history" TEXT,
    "previous_medical_illness" TEXT,
    "current_medical_problems" TEXT,
    "previous_surgery" TEXT,
    "current_medications" TEXT,
    "allergies" TEXT,
    "psychiatric_history" TEXT,
    "sleep_pattern" VARCHAR(160),
    "appetite" VARCHAR(160),
    "mental_health_assessment" TEXT,
    "doctor_observations" TEXT,
    "emergency_medical_notes" TEXT,
    "initial_assessment_date" DATE,
    "individual_counselling_sessions" TEXT,
    "family_counselling_sessions" TEXT,
    "psychiatrist_consultation" TEXT,
    "general_physician_consultation" TEXT,
    "daily_progress_report" TEXT,
    "behavioural_observations" TEXT,
    "treatment_plan" TEXT,
    "medication_records" TEXT,
    "recovery_progress" TEXT,
    "discharge_date" DATE,
    "total_treatment_days" INTEGER,
    "reason_for_discharge" TEXT,
    "counsellor_final_remarks" TEXT,
    "doctor_final_remarks" TEXT,
    "follow_up_appointment_date" DATE,
    "aftercare_plan" TEXT,
    "family_handover_details" TEXT,
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "patient_admissions_pkey" PRIMARY KEY ("patient_name")
);

-- CreateTable
CREATE TABLE "patient_financial_transactions" (
    "id" UUID NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "transaction_type" "FinanceTransactionType" NOT NULL,
    "category" "FinanceCategory" NOT NULL DEFAULT 'TREATMENT_FEE',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "transaction_amount_inr" DECIMAL(12,2) NOT NULL,
    "transaction_date" TIMESTAMPTZ NOT NULL,
    "transaction_reason" VARCHAR(500) NOT NULL,
    "payment_method" "FinancePaymentMethod",
    "reference_no" VARCHAR(100),
    "status" "FinanceTransactionStatus" NOT NULL DEFAULT 'PENDING',
    "is_settled" BOOLEAN NOT NULL DEFAULT false,
    "settled_at" TIMESTAMPTZ,
    "cancelled_or_refunded_at" TIMESTAMPTZ,
    "status_note" VARCHAR(300),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "patient_financial_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateIndex
CREATE INDEX "admin_users_email_idx" ON "admin_users"("email");
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");
CREATE UNIQUE INDEX "permissions_code_key" ON "permissions"("code");
CREATE UNIQUE INDEX "auth_sessions_token_hash_key" ON "auth_sessions"("token_hash");
CREATE INDEX "auth_sessions_user_id_idx" ON "auth_sessions"("user_id");
CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions"("expires_at");
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");
CREATE INDEX "password_reset_tokens_user_id_idx" ON "password_reset_tokens"("user_id");
CREATE INDEX "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");
CREATE UNIQUE INDEX "enquiries_reference_code_key" ON "enquiries"("reference_code");
CREATE INDEX "enquiries_status_created_at_idx" ON "enquiries"("status", "created_at" DESC);
CREATE INDEX "enquiries_category_status_idx" ON "enquiries"("category", "status");
CREATE INDEX "enquiries_assigned_to_idx" ON "enquiries"("assigned_to");
CREATE INDEX "enquiries_created_at_idx" ON "enquiries"("created_at" DESC);
CREATE INDEX "enquiry_follow_ups_enquiry_id_created_at_idx" ON "enquiry_follow_ups"("enquiry_id", "created_at" DESC);
CREATE UNIQUE INDEX "media_assets_storage_key_key" ON "media_assets"("storage_key");
CREATE INDEX "media_assets_category_idx" ON "media_assets"("category");
CREATE UNIQUE INDEX "website_settings_key_key" ON "website_settings"("key");
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at" DESC);
CREATE INDEX "audit_logs_resource_type_resource_id_idx" ON "audit_logs"("resource_type", "resource_id");
CREATE UNIQUE INDEX "website_pages_slug_key" ON "website_pages"("slug");
CREATE UNIQUE INDEX "page_sections_page_id_section_key_key" ON "page_sections"("page_id", "section_key");
CREATE INDEX "services_slug_idx" ON "services"("slug");
CREATE INDEX "services_status_display_order_idx" ON "services"("status", "display_order");
CREATE INDEX "staff_members_status_display_order_idx" ON "staff_members"("status", "display_order");
CREATE INDEX "gallery_items_status_category_display_order_idx" ON "gallery_items"("status", "category", "display_order");
CREATE INDEX "testimonials_status_display_order_idx" ON "testimonials"("status", "display_order");
CREATE INDEX "announcements_slug_idx" ON "announcements"("slug");
CREATE INDEX "announcements_status_is_pinned_published_at_idx" ON "announcements"("status", "is_pinned" DESC, "published_at" DESC);
CREATE INDEX "blog_articles_slug_idx" ON "blog_articles"("slug");
CREATE INDEX "blog_articles_status_topic_published_at_idx" ON "blog_articles"("status", "topic", "published_at" DESC);
CREATE UNIQUE INDEX "faq_categories_name_key" ON "faq_categories"("name");
CREATE UNIQUE INDEX "faq_categories_slug_key" ON "faq_categories"("slug");
CREATE INDEX "faqs_category_id_status_display_order_idx" ON "faqs"("category_id", "status", "display_order");
CREATE UNIQUE INDEX "patient_admissions_patient_id_key" ON "patient_admissions"("patient_id");
CREATE INDEX "patient_admissions_admission_date_idx" ON "patient_admissions"("admission_date" DESC);
CREATE INDEX "patient_admissions_admission_status_idx" ON "patient_admissions"("admission_status");
CREATE INDEX "patient_admissions_guardian_email_verified_statement_emai_idx" ON "patient_admissions"("guardian_email_verified", "statement_email_excluded");
CREATE INDEX "patient_financial_transactions_patient_name_transaction_dat_idx" ON "patient_financial_transactions"("patient_name", "transaction_date" DESC);
CREATE INDEX "patient_financial_transactions_status_transaction_date_idx" ON "patient_financial_transactions"("status", "transaction_date" DESC);
CREATE INDEX "patient_financial_transactions_transaction_type_idx" ON "patient_financial_transactions"("transaction_type");
CREATE UNIQUE INDEX "invoice_batches_idempotency_key_key" ON "invoice_batches"("idempotency_key");
CREATE INDEX "invoice_batches_billing_year_month_created_at_idx" ON "invoice_batches"("billing_year_month", "created_at" DESC);
CREATE INDEX "invoice_batches_status_created_at_idx" ON "invoice_batches"("status", "created_at" DESC);
CREATE UNIQUE INDEX "patient_statements_statement_number_key" ON "patient_statements"("statement_number");
CREATE UNIQUE INDEX "patient_statements_idempotency_key_key" ON "patient_statements"("idempotency_key");
CREATE INDEX "patient_statements_patient_name_period_start_idx" ON "patient_statements"("patient_name", "period_start" DESC);
CREATE INDEX "patient_statements_billing_year_month_is_final_settlement_idx" ON "patient_statements"("billing_year_month", "is_final_settlement");
CREATE UNIQUE INDEX "patient_statement_versions_statement_id_version_number_key" ON "patient_statement_versions"("statement_id", "version_number");
CREATE INDEX "patient_statement_versions_artifact_status_created_at_idx" ON "patient_statement_versions"("artifact_status", "created_at" DESC);
CREATE UNIQUE INDEX "invoice_jobs_idempotency_key_key" ON "invoice_jobs"("idempotency_key");
CREATE INDEX "invoice_jobs_status_next_run_at_lock_expires_at_idx" ON "invoice_jobs"("status", "next_run_at", "lock_expires_at");
CREATE INDEX "invoice_jobs_batch_id_status_idx" ON "invoice_jobs"("batch_id", "status");
CREATE UNIQUE INDEX "email_campaigns_idempotency_key_key" ON "email_campaigns"("idempotency_key");
CREATE INDEX "email_campaigns_billing_year_month_created_at_idx" ON "email_campaigns"("billing_year_month", "created_at" DESC);
CREATE INDEX "email_campaigns_status_created_at_idx" ON "email_campaigns"("status", "created_at" DESC);
CREATE UNIQUE INDEX "email_delivery_jobs_idempotency_key_key" ON "email_delivery_jobs"("idempotency_key");
CREATE INDEX "email_delivery_jobs_queue_status_next_run_at_lock_expires_at_idx" ON "email_delivery_jobs"("queue_status", "next_run_at", "lock_expires_at");
CREATE INDEX "email_delivery_jobs_campaign_id_delivery_status_idx" ON "email_delivery_jobs"("campaign_id", "delivery_status");
CREATE INDEX "email_delivery_jobs_provider_message_id_idx" ON "email_delivery_jobs"("provider_message_id");

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "enquiry_follow_ups" ADD CONSTRAINT "enquiry_follow_ups_enquiry_id_fkey" FOREIGN KEY ("enquiry_id") REFERENCES "enquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "enquiry_follow_ups" ADD CONSTRAINT "enquiry_follow_ups_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "website_settings" ADD CONSTRAINT "website_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "page_sections" ADD CONSTRAINT "page_sections_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "services" ADD CONSTRAINT "services_cover_media_id_fkey" FOREIGN KEY ("cover_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "services" ADD CONSTRAINT "services_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "services" ADD CONSTRAINT "services_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_photo_media_id_fkey" FOREIGN KEY ("photo_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "gallery_items" ADD CONSTRAINT "gallery_items_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_cover_media_id_fkey" FOREIGN KEY ("cover_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "blog_articles" ADD CONSTRAINT "blog_articles_cover_media_id_fkey" FOREIGN KEY ("cover_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "faqs" ADD CONSTRAINT "faqs_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "faq_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_guardian_email_verified_by_fkey" FOREIGN KEY ("guardian_email_verified_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_patient_name_fkey" FOREIGN KEY ("patient_name") REFERENCES "patient_admissions"("patient_name") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "invoice_batches" ADD CONSTRAINT "invoice_batches_triggered_by_fkey" FOREIGN KEY ("triggered_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "patient_statements" ADD CONSTRAINT "patient_statements_patient_name_fkey" FOREIGN KEY ("patient_name") REFERENCES "patient_admissions"("patient_name") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "patient_statement_versions" ADD CONSTRAINT "patient_statement_versions_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "patient_statement_versions" ADD CONSTRAINT "patient_statement_versions_generated_by_fkey" FOREIGN KEY ("generated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "invoice_jobs" ADD CONSTRAINT "invoice_jobs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "invoice_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_jobs" ADD CONSTRAINT "invoice_jobs_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_jobs" ADD CONSTRAINT "invoice_jobs_statement_version_id_fkey" FOREIGN KEY ("statement_version_id") REFERENCES "patient_statement_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "email_campaigns" ADD CONSTRAINT "email_campaigns_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "invoice_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "email_campaigns" ADD CONSTRAINT "email_campaigns_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "email_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_statement_version_id_fkey" FOREIGN KEY ("statement_version_id") REFERENCES "patient_statement_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_patient_name_fkey" FOREIGN KEY ("patient_name") REFERENCES "patient_admissions"("patient_name") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_initiated_by_fkey" FOREIGN KEY ("initiated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_resend_authorized_by_fkey" FOREIGN KEY ("resend_authorized_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================
-- ETHICAL, CONSENT & FINANCIAL CHECK CONSTRAINTS
-- ============================================================================

ALTER TABLE "enquiries"
  ADD CONSTRAINT "chk_enquiry_consent"
  CHECK ("consent_given" = TRUE);

ALTER TABLE "gallery_items"
  ADD CONSTRAINT "chk_gallery_consent"
  CHECK ("status" <> 'PUBLISHED' OR "consent_verified" = TRUE);

ALTER TABLE "testimonials"
  ADD CONSTRAINT "chk_testimonial_consent"
  CHECK ("status" <> 'PUBLISHED' OR "consent_documented" = TRUE);

ALTER TABLE "services"
  ADD CONSTRAINT "chk_service_clinical"
  CHECK ("is_clinical" = FALSE OR "status" <> 'PUBLISHED' OR "clinical_reviewed" = TRUE);

ALTER TABLE "blog_articles"
  ADD CONSTRAINT "chk_blog_medical"
  CHECK ("is_medical_topic" = FALSE OR "status" <> 'PUBLISHED' OR "medically_reviewed" = TRUE);

ALTER TABLE "patient_financial_transactions"
  ADD CONSTRAINT "chk_finance_currency_inr"
  CHECK ("currency" = 'INR');

ALTER TABLE "patient_financial_transactions"
  ADD CONSTRAINT "chk_finance_amount_positive"
  CHECK ("transaction_amount_inr" > 0);

-- ============================================================================
-- PARTIAL UNIQUE & ACTIVE RECORD INDEXES
-- ============================================================================

CREATE UNIQUE INDEX "uq_admin_users_email_active"
  ON "admin_users" (LOWER("email"))
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "uq_services_slug_active"
  ON "services" ("slug")
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "uq_announcements_slug_active"
  ON "announcements" ("slug")
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "uq_blog_articles_slug_active"
  ON "blog_articles" ("slug")
  WHERE "deleted_at" IS NULL;

CREATE INDEX "idx_enquiries_active_created_at"
  ON "enquiries" ("created_at" DESC)
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "uq_monthly_invoice_batch_active"
  ON "invoice_batches"("billing_year_month")
  WHERE "batch_type" IN ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL')
    AND "status" IN ('PENDING', 'PROCESSING');

CREATE UNIQUE INDEX "uq_email_delivery_no_dup_active"
  ON "email_delivery_jobs"("statement_version_id", "recipient_email_snapshot", "resend_sequence")
  WHERE "delivery_status" <> 'CANCELLED';
