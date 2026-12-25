-- ============================================================================
-- Consolidated, Idempotent, Lossless Squashed Baseline Migration
-- Bolpur Shanti Foundation Digital Platform
--
-- Squashes all migrations (20261222000000 through 20261230000000) into ONE
-- non-destructive migration that works safely on:
--   1. Brand-new empty PostgreSQL databases (fresh CI, local reset, prod init)
--   2. Existing pre-20261222 databases (mobile_number / emergency_contact_number)
--   3. Existing databases at any intermediate migration (20261222–20261229)
--   4. Already-current databases (zero-touch no-op on existing data & sequences)
--
-- SAFETY GUARANTEES:
--   * NO DROP TABLE, NO TRUNCATE, NO DELETE of application data.
--   * All DDL statements are guarded with IF NOT EXISTS / pg_constraint checks.
--   * Historical backfills execute ONLY when upgrading from a pre-backfill state.
--   * Existing episodes, archive rows, finance ledgers, and audit logs stay intact.
-- ============================================================================

-- ============================================================================
-- 0. CAPTURE PRE-MIGRATION STATE (for safe one-time upgrade backfills)
-- ============================================================================

CREATE TEMP TABLE "_bsf_mig_state" (
  "had_finance_profiles" BOOLEAN NOT NULL,
  "had_is_historical" BOOLEAN NOT NULL
) ON COMMIT DROP;

INSERT INTO "_bsf_mig_state" ("had_finance_profiles", "had_is_historical")
VALUES (
  EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'patient_finance_profiles'
  ),
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_episodes' AND column_name = 'is_historical'
  )
);

-- ============================================================================
-- 1. ENUMS (22 total, idempotent)
-- ============================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ContentStatus') THEN
    CREATE TYPE "ContentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNPUBLISHED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'EnquiryCategory') THEN
    CREATE TYPE "EnquiryCategory" AS ENUM ('ADMISSION', 'COUNSELLING', 'GENERAL', 'DONATION', 'VOLUNTEER');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'EnquiryStatus') THEN
    CREATE TYPE "EnquiryStatus" AS ENUM ('NEW', 'CONTACTED', 'FOLLOW_UP_REQUIRED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ContactMethod') THEN
    CREATE TYPE "ContactMethod" AS ENUM ('PHONE', 'WHATSAPP', 'EMAIL');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GalleryCategory') THEN
    CREATE TYPE "GalleryCategory" AS ENUM ('ACTIVITIES', 'AWARENESS', 'EVENTS', 'CELEBRATIONS', 'INFRASTRUCTURE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GalleryMediaType') THEN
    CREATE TYPE "GalleryMediaType" AS ENUM ('IMAGE', 'VIDEO_EMBED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AnnouncementType') THEN
    CREATE TYPE "AnnouncementType" AS ENUM ('NOTICE', 'EVENT', 'AWARENESS_PROGRAMME', 'UPDATE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FinanceTransactionType') THEN
    CREATE TYPE "FinanceTransactionType" AS ENUM ('PAYMENT', 'BILL', 'EXPENSE', 'ADVANCE', 'ADJUSTMENT', 'REFUND');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FinanceCategory') THEN
    CREATE TYPE "FinanceCategory" AS ENUM ('TREATMENT_FEE', 'MEDICINE', 'DOCTOR_VISIT', 'ROOM_BOARD', 'DIAGNOSTICS', 'ADMISSION_ADVANCE', 'OTHER');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FinancePaymentMethod') THEN
    CREATE TYPE "FinancePaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'N_A');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FinanceTransactionStatus') THEN
    CREATE TYPE "FinanceTransactionStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED', 'REFUNDED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StatementBatchType') THEN
    CREATE TYPE "StatementBatchType" AS ENUM ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL', 'INDIVIDUAL_MANUAL', 'DISCHARGE_SETTLEMENT');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StatementBatchStatus') THEN
    CREATE TYPE "StatementBatchStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED', 'CANCELLED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'JobQueueStatus') THEN
    CREATE TYPE "JobQueueStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'RETRY', 'FAILED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StatementPeriodType') THEN
    CREATE TYPE "StatementPeriodType" AS ENUM ('MONTHLY', 'CUSTOM', 'OVERALL', 'DISCHARGE_FINAL');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StatementArtifactStatus') THEN
    CREATE TYPE "StatementArtifactStatus" AS ENUM ('PENDING', 'GENERATING', 'UPLOADING', 'READY', 'FAILED', 'PURGED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'EmailCampaignStatus') THEN
    CREATE TYPE "EmailCampaignStatus" AS ENUM ('DRAFT', 'PENDING', 'PROCESSING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED', 'CANCELLED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'EmailDeliveryStatus') THEN
    CREATE TYPE "EmailDeliveryStatus" AS ENUM ('PENDING', 'PROCESSING', 'ACCEPTED', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'CANCELLED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TriggerSource') THEN
    CREATE TYPE "TriggerSource" AS ENUM ('CRON', 'MANUAL', 'DISCHARGE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AdmissionArchiveStatus') THEN
    CREATE TYPE "AdmissionArchiveStatus" AS ENUM ('PENDING', 'ARCHIVING', 'ARCHIVED', 'FAILED', 'RESTORE_PENDING', 'RESTORED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ArchiveOperationType') THEN
    CREATE TYPE "ArchiveOperationType" AS ENUM ('ARCHIVE', 'EXACT_RESTORE', 'READMISSION_RESTORE', 'B2_CLEANUP', 'RECONCILE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ArchiveOperationStatus') THEN
    CREATE TYPE "ArchiveOperationStatus" AS ENUM ('PENDING', 'PROCESSING', 'ARCHIVED', 'RESTORE_PENDING', 'RESTORED', 'CLEANUP_PENDING', 'COMPLETED', 'FAILED');
  END IF;
END $$;

-- Ensure existing pre-Phase-B databases gain the PURGED enum value cleanly
ALTER TYPE "StatementArtifactStatus" ADD VALUE IF NOT EXISTS 'PURGED';

-- ============================================================================
-- 2. TABLES (36 total, idempotent)
-- ============================================================================

CREATE TABLE IF NOT EXISTS "admin_users" (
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

CREATE TABLE IF NOT EXISTS "roles" (
    "id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "permissions" (
    "id" UUID NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "module" VARCHAR(50) NOT NULL,
    "description" TEXT,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "role_permissions" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

CREATE TABLE IF NOT EXISTS "user_role_assignments" (
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "assigned_by" UUID,
    "assigned_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_role_assignments_pkey" PRIMARY KEY ("user_id","role_id")
);

CREATE TABLE IF NOT EXISTS "auth_sessions" (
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

CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "enquiries" (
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

CREATE TABLE IF NOT EXISTS "enquiry_follow_ups" (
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

CREATE TABLE IF NOT EXISTS "media_assets" (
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

CREATE TABLE IF NOT EXISTS "website_settings" (
    "id" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "value_json" JSONB NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "website_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "audit_logs" (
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

CREATE TABLE IF NOT EXISTS "website_pages" (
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

CREATE TABLE IF NOT EXISTS "page_sections" (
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

CREATE TABLE IF NOT EXISTS "services" (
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

CREATE TABLE IF NOT EXISTS "staff_members" (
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

CREATE TABLE IF NOT EXISTS "gallery_items" (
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

CREATE TABLE IF NOT EXISTS "testimonials" (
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

CREATE TABLE IF NOT EXISTS "announcements" (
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

CREATE TABLE IF NOT EXISTS "blog_articles" (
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

CREATE TABLE IF NOT EXISTS "faq_categories" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "faq_categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "faqs" (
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

CREATE TABLE IF NOT EXISTS "patient_admissions" (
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
    "previous_treatment_periods" JSONB,
    "patient_account_id" UUID,
    "current_episode_id" UUID,
    "needs_date_review" BOOLEAN NOT NULL DEFAULT false,
    "date_review_note" VARCHAR(300),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "patient_admissions_pkey" PRIMARY KEY ("patient_name")
);

CREATE TABLE IF NOT EXISTS "patient_finance_profiles" (
    "id" UUID NOT NULL,
    "patient_id" VARCHAR(60) NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "father_name" VARCHAR(160),
    "guardian_name" VARCHAR(160),
    "guardian_phone_number" VARCHAR(40),
    "guardian_email" VARCHAR(255),
    "guardian_email_verified" BOOLEAN NOT NULL DEFAULT false,
    "guardian_email_verified_at" TIMESTAMPTZ,
    "guardian_email_verification_note" VARCHAR(300),
    "guardian_email_verified_by" UUID,
    "statement_email_excluded" BOOLEAN NOT NULL DEFAULT false,
    "statement_email_exclusion_reason" VARCHAR(300),
    "patient_photo_url" TEXT,
    "patient_photo_key" TEXT,
    "admission_status" VARCHAR(80) NOT NULL DEFAULT 'Admitted',
    "admission_date" DATE NOT NULL,
    "discharge_date" DATE,
    "last_settled_cutoff_at" TIMESTAMPTZ,
    "full_address" TEXT,
    "assigned_room_bed_no" VARCHAR(60),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_finance_profiles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "admission_episodes" (
    "id" UUID NOT NULL,
    "patient_account_id" UUID NOT NULL,
    "patient_id" VARCHAR(60) NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "admission_date" DATE NOT NULL,
    "discharge_date" DATE,
    "admission_status" VARCHAR(80) NOT NULL DEFAULT 'Admitted',
    "episode_sequence" INTEGER NOT NULL DEFAULT 1,
    "is_current_active" BOOLEAN NOT NULL DEFAULT true,
    "is_historical" BOOLEAN NOT NULL DEFAULT false,
    "source" VARCHAR(40) NOT NULL DEFAULT 'LIVE_ADMISSION',
    "total_treatment_days" INTEGER,
    "reason_for_discharge" TEXT,
    "assigned_counsellor" VARCHAR(160),
    "assigned_room_bed_no" VARCHAR(60),
    "admission_type" VARCHAR(80),
    "main_addiction" VARCHAR(160),
    "reason_for_admission" TEXT,
    "counsellor_final_remarks" TEXT,
    "doctor_final_remarks" TEXT,
    "follow_up_appointment_date" DATE,
    "aftercare_plan" TEXT,
    "family_handover_details" TEXT,
    "medication_records" TEXT,
    "clinical_snapshot_json" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admission_episodes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "patient_archive_index" (
    "id" UUID NOT NULL,
    "patient_account_id" UUID,
    "episode_id" UUID,
    "patient_id" VARCHAR(60) NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "guardian_name" VARCHAR(160),
    "guardian_phone_number" VARCHAR(40),
    "admission_date" DATE NOT NULL,
    "discharge_date" DATE NOT NULL,
    "archive_bucket" VARCHAR(120) NOT NULL,
    "archive_key" TEXT NOT NULL,
    "sidecar_key" TEXT,
    "archive_status" "AdmissionArchiveStatus" NOT NULL DEFAULT 'PENDING',
    "archive_checksum_sha256" VARCHAR(64),
    "sidecar_checksum_sha256" VARCHAR(64),
    "archive_format_version" VARCHAR(20) NOT NULL DEFAULT 'v1',
    "encryption_key_id" VARCHAR(40) NOT NULL DEFAULT 'k1',
    "error_message" TEXT,
    "archived_at" TIMESTAMPTZ,
    "restored_at" TIMESTAMPTZ,
    "archived_by" UUID,
    "restored_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_archive_index_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "admission_archive_operations" (
    "id" UUID NOT NULL,
    "archive_id" UUID,
    "patient_account_id" UUID,
    "episode_id" UUID,
    "episode_sequence" INTEGER,
    "patient_id" VARCHAR(60) NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "operation_type" "ArchiveOperationType" NOT NULL,
    "status" "ArchiveOperationStatus" NOT NULL DEFAULT 'PENDING',
    "stage" VARCHAR(60) NOT NULL DEFAULT 'INITIATED',
    "initiated_by_id" UUID,
    "initiated_by_email" VARCHAR(255),
    "initiated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_attempt_at" TIMESTAMPTZ,
    "next_retry_at" TIMESTAMPTZ,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "b2_upload_status" VARCHAR(32),
    "b2_delete_status" VARCHAR(32),
    "db_status" VARCHAR(32),
    "readmission_date" DATE,
    "orphaned_b2_keys" JSONB,
    "failure_reason" TEXT,
    "metadata_json" JSONB,
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admission_archive_operations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_archive_ops_retry_bounds" CHECK ("retry_count" >= 0 AND "max_attempts" >= 1)
);

CREATE TABLE IF NOT EXISTS "system_storage_alert_states" (
    "environment" VARCHAR(32) NOT NULL,
    "last_severity" VARCHAR(20) NOT NULL DEFAULT 'OK',
    "last_db_bytes" BIGINT NOT NULL DEFAULT 0,
    "last_storage_bytes" BIGINT NOT NULL DEFAULT 0,
    "last_alert_sent_at" TIMESTAMPTZ,
    "last_recovery_sent_at" TIMESTAMPTZ,
    "last_checked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_storage_alert_states_pkey" PRIMARY KEY ("environment")
);

CREATE TABLE IF NOT EXISTS "patient_financial_transactions" (
    "id" UUID NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "patient_account_id" UUID,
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

CREATE TABLE IF NOT EXISTS "invoice_batches" (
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

CREATE TABLE IF NOT EXISTS "patient_statements" (
    "id" UUID NOT NULL,
    "statement_number" VARCHAR(40) NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "patient_account_id" UUID,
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

CREATE TABLE IF NOT EXISTS "patient_statement_versions" (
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

CREATE TABLE IF NOT EXISTS "invoice_jobs" (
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

CREATE TABLE IF NOT EXISTS "email_campaigns" (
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

CREATE TABLE IF NOT EXISTS "email_delivery_jobs" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "statement_version_id" UUID NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "patient_account_id" UUID,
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

CREATE TABLE IF NOT EXISTS "webhook_events" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "event_id" VARCHAR(200) NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "provider_message_id" VARCHAR(255),
    "event_timestamp" TIMESTAMPTZ,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- 3. NON-DESTRUCTIVE COLUMN UPGRADES FOR EXISTING DATABASES
-- ============================================================================

-- Pre-20261222 legacy column renames/copy
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'patient_admissions' AND column_name = 'mobile_number'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'patient_admissions' AND column_name = 'patient_mobile_number'
  ) THEN
    ALTER TABLE "patient_admissions" RENAME COLUMN "mobile_number" TO "patient_mobile_number";
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'patient_admissions' AND column_name = 'guardian_phone_number'
  ) THEN
    ALTER TABLE "patient_admissions" ADD COLUMN "guardian_phone_number" VARCHAR(40);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'patient_admissions' AND column_name = 'emergency_contact_number'
  ) THEN
    UPDATE "patient_admissions"
    SET "guardian_phone_number" = COALESCE("guardian_phone_number", "emergency_contact_number")
    WHERE "emergency_contact_number" IS NOT NULL;

    ALTER TABLE "patient_admissions" DROP COLUMN "emergency_contact_number";
  END IF;
END $$;

-- Phase B & 20261224 additive columns on existing tables
ALTER TABLE "patient_admissions"
  ADD COLUMN IF NOT EXISTS "previous_treatment_periods" JSONB,
  ADD COLUMN IF NOT EXISTS "patient_account_id" UUID,
  ADD COLUMN IF NOT EXISTS "current_episode_id" UUID,
  ADD COLUMN IF NOT EXISTS "needs_date_review" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "date_review_note" VARCHAR(300);

ALTER TABLE "patient_financial_transactions"
  ADD COLUMN IF NOT EXISTS "patient_account_id" UUID;

ALTER TABLE "patient_statements"
  ADD COLUMN IF NOT EXISTS "patient_account_id" UUID;

ALTER TABLE "email_delivery_jobs"
  ADD COLUMN IF NOT EXISTS "patient_account_id" UUID;

-- 20261227 detailed episode history columns on existing admission_episodes tables
ALTER TABLE "admission_episodes"
  ADD COLUMN IF NOT EXISTS "is_historical" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "source" VARCHAR(40) NOT NULL DEFAULT 'LIVE_ADMISSION',
  ADD COLUMN IF NOT EXISTS "total_treatment_days" INTEGER,
  ADD COLUMN IF NOT EXISTS "reason_for_discharge" TEXT,
  ADD COLUMN IF NOT EXISTS "assigned_counsellor" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "assigned_room_bed_no" VARCHAR(60),
  ADD COLUMN IF NOT EXISTS "admission_type" VARCHAR(80),
  ADD COLUMN IF NOT EXISTS "main_addiction" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "reason_for_admission" TEXT,
  ADD COLUMN IF NOT EXISTS "counsellor_final_remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "doctor_final_remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "follow_up_appointment_date" DATE,
  ADD COLUMN IF NOT EXISTS "aftercare_plan" TEXT,
  ADD COLUMN IF NOT EXISTS "family_handover_details" TEXT,
  ADD COLUMN IF NOT EXISTS "medication_records" TEXT,
  ADD COLUMN IF NOT EXISTS "clinical_snapshot_json" JSONB;

-- ============================================================================
-- 4. INDEXES & PARTIAL UNIQUE INDEXES (idempotent)
-- ============================================================================

CREATE INDEX IF NOT EXISTS "admin_users_email_idx" ON "admin_users"("email");
CREATE UNIQUE INDEX IF NOT EXISTS "roles_name_key" ON "roles"("name");
CREATE UNIQUE INDEX IF NOT EXISTS "permissions_code_key" ON "permissions"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "auth_sessions_token_hash_key" ON "auth_sessions"("token_hash");
CREATE INDEX IF NOT EXISTS "auth_sessions_user_id_idx" ON "auth_sessions"("user_id");
CREATE INDEX IF NOT EXISTS "auth_sessions_expires_at_idx" ON "auth_sessions"("expires_at");
CREATE UNIQUE INDEX IF NOT EXISTS "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");
CREATE INDEX IF NOT EXISTS "password_reset_tokens_user_id_idx" ON "password_reset_tokens"("user_id");
CREATE INDEX IF NOT EXISTS "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");
CREATE UNIQUE INDEX IF NOT EXISTS "enquiries_reference_code_key" ON "enquiries"("reference_code");
CREATE INDEX IF NOT EXISTS "enquiries_status_created_at_idx" ON "enquiries"("status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "enquiries_category_status_idx" ON "enquiries"("category", "status");
CREATE INDEX IF NOT EXISTS "enquiries_assigned_to_idx" ON "enquiries"("assigned_to");
CREATE INDEX IF NOT EXISTS "enquiries_created_at_idx" ON "enquiries"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "enquiry_follow_ups_enquiry_id_created_at_idx" ON "enquiry_follow_ups"("enquiry_id", "created_at" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "media_assets_storage_key_key" ON "media_assets"("storage_key");
CREATE INDEX IF NOT EXISTS "media_assets_category_idx" ON "media_assets"("category");
CREATE UNIQUE INDEX IF NOT EXISTS "website_settings_key_key" ON "website_settings"("key");
CREATE INDEX IF NOT EXISTS "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_resource_type_resource_id_idx" ON "audit_logs"("resource_type", "resource_id");
CREATE UNIQUE INDEX IF NOT EXISTS "website_pages_slug_key" ON "website_pages"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "page_sections_page_id_section_key_key" ON "page_sections"("page_id", "section_key");
CREATE INDEX IF NOT EXISTS "services_slug_idx" ON "services"("slug");
CREATE INDEX IF NOT EXISTS "services_status_display_order_idx" ON "services"("status", "display_order");
CREATE INDEX IF NOT EXISTS "staff_members_status_display_order_idx" ON "staff_members"("status", "display_order");
CREATE INDEX IF NOT EXISTS "gallery_items_status_category_display_order_idx" ON "gallery_items"("status", "category", "display_order");
CREATE INDEX IF NOT EXISTS "testimonials_status_display_order_idx" ON "testimonials"("status", "display_order");
CREATE INDEX IF NOT EXISTS "announcements_slug_idx" ON "announcements"("slug");
CREATE INDEX IF NOT EXISTS "announcements_status_is_pinned_published_at_idx" ON "announcements"("status", "is_pinned" DESC, "published_at" DESC);
CREATE INDEX IF NOT EXISTS "blog_articles_slug_idx" ON "blog_articles"("slug");
CREATE INDEX IF NOT EXISTS "blog_articles_status_topic_published_at_idx" ON "blog_articles"("status", "topic", "published_at" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "faq_categories_name_key" ON "faq_categories"("name");
CREATE UNIQUE INDEX IF NOT EXISTS "faq_categories_slug_key" ON "faq_categories"("slug");
CREATE INDEX IF NOT EXISTS "faqs_category_id_status_display_order_idx" ON "faqs"("category_id", "status", "display_order");

CREATE UNIQUE INDEX IF NOT EXISTS "patient_admissions_patient_id_key" ON "patient_admissions"("patient_id");
CREATE INDEX IF NOT EXISTS "patient_admissions_admission_date_idx" ON "patient_admissions"("admission_date" DESC);
CREATE INDEX IF NOT EXISTS "patient_admissions_admission_status_idx" ON "patient_admissions"("admission_status");
CREATE INDEX IF NOT EXISTS "patient_admissions_guardian_email_verified_statement_emai_idx" ON "patient_admissions"("guardian_email_verified", "statement_email_excluded");
CREATE INDEX IF NOT EXISTS "patient_admissions_patient_account_id_idx" ON "patient_admissions"("patient_account_id");

CREATE UNIQUE INDEX IF NOT EXISTS "patient_finance_profiles_patient_id_key" ON "patient_finance_profiles"("patient_id");
CREATE UNIQUE INDEX IF NOT EXISTS "patient_finance_profiles_patient_name_key" ON "patient_finance_profiles"("patient_name");
CREATE INDEX IF NOT EXISTS "patient_finance_profiles_admission_status_discharge_date_idx" ON "patient_finance_profiles"("admission_status", "discharge_date");
CREATE INDEX IF NOT EXISTS "patient_finance_profiles_guardian_email_verified_statement__idx" ON "patient_finance_profiles"("guardian_email_verified", "statement_email_excluded");

CREATE UNIQUE INDEX IF NOT EXISTS "admission_episodes_patient_account_id_episode_sequence_key" ON "admission_episodes"("patient_account_id", "episode_sequence");
CREATE INDEX IF NOT EXISTS "admission_episodes_patient_id_admission_date_idx" ON "admission_episodes"("patient_id", "admission_date" DESC);
CREATE INDEX IF NOT EXISTS "admission_episodes_is_current_active_idx" ON "admission_episodes"("is_current_active");
CREATE INDEX IF NOT EXISTS "admission_episodes_is_historical_idx" ON "admission_episodes"("is_historical");

-- Ensure archive_key uses the relaxed non-unique index (re-archive safe)
DROP INDEX IF EXISTS "patient_archive_index_archive_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "patient_archive_index_episode_id_key" ON "patient_archive_index"("episode_id");
CREATE INDEX IF NOT EXISTS "patient_archive_index_archive_key_idx" ON "patient_archive_index"("archive_key");
CREATE INDEX IF NOT EXISTS "patient_archive_index_patient_id_discharge_date_idx" ON "patient_archive_index"("patient_id", "discharge_date" DESC);
CREATE INDEX IF NOT EXISTS "patient_archive_index_patient_name_idx" ON "patient_archive_index"("patient_name");
CREATE INDEX IF NOT EXISTS "patient_archive_index_archive_status_updated_at_idx" ON "patient_archive_index"("archive_status", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "admission_archive_operations_patient_name_idx" ON "admission_archive_operations"("patient_name");
CREATE INDEX IF NOT EXISTS "admission_archive_operations_patient_id_created_at_idx" ON "admission_archive_operations"("patient_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "admission_archive_operations_operation_type_status_created__idx" ON "admission_archive_operations"("operation_type", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "admission_archive_operations_status_next_retry_at_idx" ON "admission_archive_operations"("status", "next_retry_at");
CREATE INDEX IF NOT EXISTS "admission_archive_operations_archive_id_idx" ON "admission_archive_operations"("archive_id");

CREATE INDEX IF NOT EXISTS "patient_financial_transactions_patient_name_transaction_dat_idx" ON "patient_financial_transactions"("patient_name", "transaction_date" DESC);
CREATE INDEX IF NOT EXISTS "patient_financial_transactions_patient_account_id_transacti_idx" ON "patient_financial_transactions"("patient_account_id", "transaction_date" DESC);
CREATE INDEX IF NOT EXISTS "patient_financial_transactions_status_transaction_date_idx" ON "patient_financial_transactions"("status", "transaction_date" DESC);
CREATE INDEX IF NOT EXISTS "patient_financial_transactions_transaction_type_idx" ON "patient_financial_transactions"("transaction_type");

CREATE UNIQUE INDEX IF NOT EXISTS "invoice_batches_idempotency_key_key" ON "invoice_batches"("idempotency_key");
CREATE INDEX IF NOT EXISTS "invoice_batches_billing_year_month_created_at_idx" ON "invoice_batches"("billing_year_month", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "invoice_batches_status_created_at_idx" ON "invoice_batches"("status", "created_at" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS "patient_statements_statement_number_key" ON "patient_statements"("statement_number");
CREATE UNIQUE INDEX IF NOT EXISTS "patient_statements_idempotency_key_key" ON "patient_statements"("idempotency_key");
CREATE INDEX IF NOT EXISTS "patient_statements_patient_name_period_start_idx" ON "patient_statements"("patient_name", "period_start" DESC);
CREATE INDEX IF NOT EXISTS "patient_statements_patient_account_id_idx" ON "patient_statements"("patient_account_id");
CREATE INDEX IF NOT EXISTS "patient_statements_billing_year_month_is_final_settlement_idx" ON "patient_statements"("billing_year_month", "is_final_settlement");

CREATE UNIQUE INDEX IF NOT EXISTS "patient_statement_versions_statement_id_version_number_key" ON "patient_statement_versions"("statement_id", "version_number");
CREATE INDEX IF NOT EXISTS "patient_statement_versions_artifact_status_created_at_idx" ON "patient_statement_versions"("artifact_status", "created_at" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS "invoice_jobs_idempotency_key_key" ON "invoice_jobs"("idempotency_key");
CREATE INDEX IF NOT EXISTS "invoice_jobs_status_next_run_at_lock_expires_at_idx" ON "invoice_jobs"("status", "next_run_at", "lock_expires_at");
CREATE INDEX IF NOT EXISTS "invoice_jobs_batch_id_status_idx" ON "invoice_jobs"("batch_id", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "email_campaigns_idempotency_key_key" ON "email_campaigns"("idempotency_key");
CREATE INDEX IF NOT EXISTS "email_campaigns_billing_year_month_created_at_idx" ON "email_campaigns"("billing_year_month", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "email_campaigns_status_created_at_idx" ON "email_campaigns"("status", "created_at" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS "email_delivery_jobs_idempotency_key_key" ON "email_delivery_jobs"("idempotency_key");
CREATE INDEX IF NOT EXISTS "email_delivery_jobs_queue_status_next_run_at_lock_expires_at_idx" ON "email_delivery_jobs"("queue_status", "next_run_at", "lock_expires_at");
CREATE INDEX IF NOT EXISTS "email_delivery_jobs_campaign_id_delivery_status_idx" ON "email_delivery_jobs"("campaign_id", "delivery_status");
CREATE INDEX IF NOT EXISTS "email_delivery_jobs_provider_message_id_idx" ON "email_delivery_jobs"("provider_message_id");

CREATE UNIQUE INDEX IF NOT EXISTS "webhook_events_event_id_key" ON "webhook_events"("event_id");
CREATE INDEX IF NOT EXISTS "webhook_events_provider_message_id_idx" ON "webhook_events"("provider_message_id");
CREATE INDEX IF NOT EXISTS "webhook_events_received_at_idx" ON "webhook_events"("received_at" DESC);

-- Partial unique & active-record indexes
CREATE UNIQUE INDEX IF NOT EXISTS "uq_admin_users_email_active"
  ON "admin_users" (LOWER("email"))
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_services_slug_active"
  ON "services" ("slug")
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_announcements_slug_active"
  ON "announcements" ("slug")
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_blog_articles_slug_active"
  ON "blog_articles" ("slug")
  WHERE "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_enquiries_active_created_at"
  ON "enquiries" ("created_at" DESC)
  WHERE "deleted_at" IS NULL;

-- Recreate narrowed monthly batch partial index only if missing or outdated
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT indexdef INTO v_def
  FROM pg_indexes
  WHERE schemaname = 'public' AND indexname = 'uq_monthly_invoice_batch_active';

  IF v_def IS NULL OR v_def NOT LIKE '%MONTHLY_SCHEDULED%' THEN
    DROP INDEX IF EXISTS "uq_monthly_invoice_batch_active";
    CREATE UNIQUE INDEX "uq_monthly_invoice_batch_active"
      ON "invoice_batches"("billing_year_month")
      WHERE "batch_type" IN ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL')
        AND "status" IN ('PENDING', 'PROCESSING');
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_email_delivery_no_dup_active"
  ON "email_delivery_jobs"("statement_version_id", "recipient_email_snapshot", "resend_sequence")
  WHERE "delivery_status" <> 'CANCELLED';

-- Case-insensitive & whitespace-collapsed patient_name uniqueness guards
CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_admissions_name_ci"
  ON "patient_admissions" (LOWER(TRIM("patient_name")));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_finance_profiles_name_ci"
  ON "patient_finance_profiles" (LOWER(TRIM("patient_name")));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_admissions_name_ci_ws"
  ON "patient_admissions" (LOWER(regexp_replace(TRIM("patient_name"), '\s+', ' ', 'g')));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_finance_profiles_name_ci_ws"
  ON "patient_finance_profiles" (LOWER(regexp_replace(TRIM("patient_name"), '\s+', ' ', 'g')));

-- ============================================================================
-- 5. SAFE, CONDITIONAL ONE-TIME DATA BACKFILLS (skipped on current DBs)
-- ============================================================================

DO $$
DECLARE
  v_had_profiles BOOLEAN;
  v_had_is_historical BOOLEAN;
  rec RECORD;
  elem JSONB;
  v_adm_text TEXT;
  v_dis_text TEXT;
  v_adm_date DATE;
  v_dis_date DATE;
  v_days INTEGER;
  v_reason TEXT;
  v_next_seq INTEGER;
BEGIN
  SELECT "had_finance_profiles", "had_is_historical"
  INTO v_had_profiles, v_had_is_historical
  FROM "_bsf_mig_state"
  LIMIT 1;

  -- Phase B backfill: runs ONLY when upgrading from a pre-Phase-B database
  IF NOT v_had_profiles THEN
    INSERT INTO "patient_finance_profiles" (
      "id", "patient_id", "patient_name", "father_name", "guardian_name",
      "guardian_phone_number", "guardian_email", "guardian_email_verified",
      "guardian_email_verified_at", "guardian_email_verification_note",
      "guardian_email_verified_by", "statement_email_excluded",
      "statement_email_exclusion_reason", "patient_photo_url", "patient_photo_key",
      "admission_status", "admission_date", "discharge_date", "last_settled_cutoff_at",
      "full_address", "assigned_room_bed_no", "created_at", "updated_at"
    )
    SELECT
      gen_random_uuid(), pa."patient_id", pa."patient_name", pa."father_name", pa."guardian_name",
      pa."guardian_phone_number", pa."guardian_email", pa."guardian_email_verified",
      pa."guardian_email_verified_at", pa."guardian_email_verification_note",
      pa."guardian_email_verified_by", pa."statement_email_excluded",
      pa."statement_email_exclusion_reason", pa."patient_photo_url", pa."patient_photo_key",
      pa."admission_status", pa."admission_date", pa."discharge_date", pa."last_settled_cutoff_at",
      pa."full_address", pa."assigned_room_bed_no", pa."created_at", pa."updated_at"
    FROM "patient_admissions" pa
    ON CONFLICT ("patient_id") DO NOTHING;

    INSERT INTO "admission_episodes" (
      "id", "patient_account_id", "patient_id", "patient_name",
      "admission_date", "discharge_date", "admission_status",
      "episode_sequence", "is_current_active", "created_at", "updated_at"
    )
    SELECT
      gen_random_uuid(), pfp."id", pa."patient_id", pa."patient_name",
      pa."admission_date", pa."discharge_date", pa."admission_status",
      1, (LOWER(TRIM(pa."admission_status")) <> 'discharged'), pa."created_at", pa."updated_at"
    FROM "patient_admissions" pa
    JOIN "patient_finance_profiles" pfp ON pfp."patient_id" = pa."patient_id"
    ON CONFLICT ("patient_account_id", "episode_sequence") DO NOTHING;

    UPDATE "patient_admissions" pa
    SET
      "patient_account_id" = pfp."id",
      "current_episode_id" = ae."id",
      "needs_date_review" = CASE
        WHEN LOWER(TRIM(pa."admission_status")) = 'discharged' AND pa."discharge_date" IS NULL THEN true
        WHEN pa."discharge_date" IS NOT NULL AND pa."discharge_date" < pa."admission_date" THEN true
        ELSE false
      END,
      "date_review_note" = CASE
        WHEN LOWER(TRIM(pa."admission_status")) = 'discharged' AND pa."discharge_date" IS NULL
          THEN 'Legacy record marked Discharged without dischargeDate (#7 review)'
        WHEN pa."discharge_date" IS NOT NULL AND pa."discharge_date" < pa."admission_date"
          THEN 'Legacy record has dischargeDate earlier than admissionDate (#7 review)'
        ELSE NULL
      END
    FROM "patient_finance_profiles" pfp
    JOIN "admission_episodes" ae
      ON ae."patient_account_id" = pfp."id" AND ae."episode_sequence" = 1
    WHERE pa."patient_id" = pfp."patient_id";

    UPDATE "patient_financial_transactions" t
    SET "patient_account_id" = pfp."id"
    FROM "patient_finance_profiles" pfp
    WHERE t."patient_name" = pfp."patient_name" AND t."patient_account_id" IS NULL;

    UPDATE "patient_statements" s
    SET "patient_account_id" = pfp."id"
    FROM "patient_finance_profiles" pfp
    WHERE s."patient_name" = pfp."patient_name" AND s."patient_account_id" IS NULL;

    UPDATE "email_delivery_jobs" e
    SET "patient_account_id" = pfp."id"
    FROM "patient_finance_profiles" pfp
    WHERE e."patient_name" = pfp."patient_name" AND e."patient_account_id" IS NULL;
  END IF;

  -- Episode history backfill: runs ONLY when upgrading from a pre-20261227 database
  IF NOT v_had_is_historical THEN
    UPDATE "admission_episodes" ae
    SET
      "total_treatment_days"       = COALESCE(ae."total_treatment_days", pa."total_treatment_days"),
      "reason_for_discharge"       = COALESCE(ae."reason_for_discharge", pa."reason_for_discharge"),
      "assigned_counsellor"        = COALESCE(ae."assigned_counsellor", pa."assigned_counsellor"),
      "assigned_room_bed_no"       = COALESCE(ae."assigned_room_bed_no", pa."assigned_room_bed_no"),
      "admission_type"             = COALESCE(ae."admission_type", pa."admission_type"),
      "main_addiction"             = COALESCE(ae."main_addiction", pa."main_addiction"),
      "reason_for_admission"       = COALESCE(ae."reason_for_admission", pa."reason_for_admission"),
      "counsellor_final_remarks"   = COALESCE(ae."counsellor_final_remarks", pa."counsellor_final_remarks"),
      "doctor_final_remarks"       = COALESCE(ae."doctor_final_remarks", pa."doctor_final_remarks"),
      "follow_up_appointment_date" = COALESCE(ae."follow_up_appointment_date", pa."follow_up_appointment_date"),
      "aftercare_plan"             = COALESCE(ae."aftercare_plan", pa."aftercare_plan"),
      "family_handover_details"    = COALESCE(ae."family_handover_details", pa."family_handover_details"),
      "medication_records"         = COALESCE(ae."medication_records", pa."medication_records"),
      "updated_at"                 = CURRENT_TIMESTAMP
    FROM "patient_admissions" pa
    WHERE pa."current_episode_id" = ae."id";

    UPDATE "admission_episodes" ae
    SET "is_historical" = true
    WHERE ae."is_current_active" = false
      AND (
        EXISTS (
          SELECT 1 FROM "patient_admissions" pa
          WHERE pa."patient_account_id" = ae."patient_account_id"
            AND pa."current_episode_id" IS DISTINCT FROM ae."id"
        )
        OR EXISTS (
          SELECT 1 FROM "admission_episodes" newer
          WHERE newer."patient_account_id" = ae."patient_account_id"
            AND (
              newer."admission_date" > ae."admission_date"
              OR (newer."admission_date" = ae."admission_date" AND newer."episode_sequence" > ae."episode_sequence")
            )
        )
      );

    FOR rec IN
      SELECT pa."patient_account_id", pa."patient_id", pa."patient_name", pa."previous_treatment_periods"
      FROM "patient_admissions" pa
      WHERE pa."patient_account_id" IS NOT NULL
        AND pa."previous_treatment_periods" IS NOT NULL
        AND jsonb_typeof(pa."previous_treatment_periods") = 'array'
    LOOP
      FOR elem IN SELECT * FROM jsonb_array_elements(rec."previous_treatment_periods")
      LOOP
        v_adm_text := LEFT(TRIM(COALESCE(elem->>'admissionDate', '')), 10);
        v_dis_text := LEFT(TRIM(COALESCE(elem->>'dischargeDate', '')), 10);

        IF v_adm_text ~ '^\d{4}-\d{2}-\d{2}$' AND v_dis_text ~ '^\d{4}-\d{2}-\d{2}$' THEN
          v_adm_date := v_adm_text::DATE;
          v_dis_date := v_dis_text::DATE;

          IF v_dis_date >= v_adm_date THEN
            IF (elem->>'totalTreatmentDays') ~ '^\d+$' THEN
              v_days := (elem->>'totalTreatmentDays')::INTEGER;
            ELSE
              v_days := (v_dis_date - v_adm_date) + 1;
            END IF;

            v_reason := NULLIF(TRIM(COALESCE(elem->>'reasonForDischarge', '')), '');

            IF NOT EXISTS (
              SELECT 1 FROM "admission_episodes" ae
              WHERE ae."patient_account_id" = rec."patient_account_id"
                AND ae."admission_date" = v_adm_date
                AND ae."discharge_date" = v_dis_date
            ) THEN
              SELECT COALESCE(MAX("episode_sequence"), 0) + 1 INTO v_next_seq
              FROM "admission_episodes"
              WHERE "patient_account_id" = rec."patient_account_id";

              INSERT INTO "admission_episodes" (
                "id", "patient_account_id", "patient_id", "patient_name",
                "admission_date", "discharge_date", "admission_status",
                "episode_sequence", "is_current_active", "is_historical",
                "source", "total_treatment_days", "reason_for_discharge",
                "created_at", "updated_at"
              ) VALUES (
                gen_random_uuid(), rec."patient_account_id", rec."patient_id", rec."patient_name",
                v_adm_date, v_dis_date, 'Discharged',
                v_next_seq, false, true,
                'PREVIOUS_PERIOD_BACKFILL', v_days, v_reason,
                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
              );
            ELSE
              UPDATE "admission_episodes"
              SET
                "total_treatment_days" = COALESCE("total_treatment_days", v_days),
                "reason_for_discharge" = COALESCE("reason_for_discharge", v_reason),
                "updated_at" = CURRENT_TIMESTAMP
              WHERE "patient_account_id" = rec."patient_account_id"
                AND "admission_date" = v_adm_date
                AND "discharge_date" = v_dis_date;
            END IF;
          END IF;
        END IF;
      END LOOP;
    END LOOP;

    -- Chronological resequence on upgrade (only when upgrading pre-20261227)
    CREATE TEMP TABLE "_tmp_episode_rank" ON COMMIT DROP AS
    SELECT
      "id",
      ROW_NUMBER() OVER (
        PARTITION BY "patient_account_id"
        ORDER BY "admission_date" ASC, "discharge_date" ASC NULLS LAST, "created_at" ASC, "id" ASC
      )::INTEGER AS new_seq
    FROM "admission_episodes";

    UPDATE "admission_episodes" ae
    SET "episode_sequence" = -(r.new_seq + 100000)
    FROM "_tmp_episode_rank" r
    WHERE ae."id" = r."id";

    UPDATE "admission_episodes" ae
    SET "episode_sequence" = r.new_seq
    FROM "_tmp_episode_rank" r
    WHERE ae."id" = r."id";
  END IF;
END $$;

-- ============================================================================
-- 6. FOREIGN KEYS (idempotent; re-points pre-Phase-B financial FKs safely)
-- ============================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_permissions_role_id_fkey') THEN
    ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_permissions_permission_id_fkey') THEN
    ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignments_user_id_fkey') THEN
    ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignments_role_id_fkey') THEN
    ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignments_assigned_by_fkey') THEN
    ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_user_id_fkey') THEN
    ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'password_reset_tokens_user_id_fkey') THEN
    ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enquiries_assigned_to_fkey') THEN
    ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enquiry_follow_ups_enquiry_id_fkey') THEN
    ALTER TABLE "enquiry_follow_ups" ADD CONSTRAINT "enquiry_follow_ups_enquiry_id_fkey" FOREIGN KEY ("enquiry_id") REFERENCES "enquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enquiry_follow_ups_author_id_fkey') THEN
    ALTER TABLE "enquiry_follow_ups" ADD CONSTRAINT "enquiry_follow_ups_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_uploaded_by_fkey') THEN
    ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_settings_updated_by_fkey') THEN
    ALTER TABLE "website_settings" ADD CONSTRAINT "website_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_actor_id_fkey') THEN
    ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_pages_updated_by_fkey') THEN
    ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'page_sections_page_id_fkey') THEN
    ALTER TABLE "page_sections" ADD CONSTRAINT "page_sections_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_cover_media_id_fkey') THEN
    ALTER TABLE "services" ADD CONSTRAINT "services_cover_media_id_fkey" FOREIGN KEY ("cover_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_created_by_fkey') THEN
    ALTER TABLE "services" ADD CONSTRAINT "services_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_updated_by_fkey') THEN
    ALTER TABLE "services" ADD CONSTRAINT "services_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_members_photo_media_id_fkey') THEN
    ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_photo_media_id_fkey" FOREIGN KEY ("photo_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gallery_items_media_id_fkey') THEN
    ALTER TABLE "gallery_items" ADD CONSTRAINT "gallery_items_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_cover_media_id_fkey') THEN
    ALTER TABLE "announcements" ADD CONSTRAINT "announcements_cover_media_id_fkey" FOREIGN KEY ("cover_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'blog_articles_cover_media_id_fkey') THEN
    ALTER TABLE "blog_articles" ADD CONSTRAINT "blog_articles_cover_media_id_fkey" FOREIGN KEY ("cover_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'faqs_category_id_fkey') THEN
    ALTER TABLE "faqs" ADD CONSTRAINT "faqs_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "faq_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_admissions_created_by_fkey') THEN
    ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_admissions_updated_by_fkey') THEN
    ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_admissions_guardian_email_verified_by_fkey') THEN
    ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_guardian_email_verified_by_fkey" FOREIGN KEY ("guardian_email_verified_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_admissions_patient_account_id_fkey') THEN
    ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_patient_account_id_fkey" FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_episodes_patient_account_id_fkey') THEN
    ALTER TABLE "admission_episodes" ADD CONSTRAINT "admission_episodes_patient_account_id_fkey" FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_archive_index_patient_account_id_fkey') THEN
    ALTER TABLE "patient_archive_index" ADD CONSTRAINT "patient_archive_index_patient_account_id_fkey" FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_archive_index_episode_id_fkey') THEN
    ALTER TABLE "patient_archive_index" ADD CONSTRAINT "patient_archive_index_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "admission_episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_archive_index_archived_by_fkey') THEN
    ALTER TABLE "patient_archive_index" ADD CONSTRAINT "patient_archive_index_archived_by_fkey" FOREIGN KEY ("archived_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_archive_index_restored_by_fkey') THEN
    ALTER TABLE "patient_archive_index" ADD CONSTRAINT "patient_archive_index_restored_by_fkey" FOREIGN KEY ("restored_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_archive_id_fkey') THEN
    ALTER TABLE "admission_archive_operations" ADD CONSTRAINT "admission_archive_operations_archive_id_fkey" FOREIGN KEY ("archive_id") REFERENCES "patient_archive_index"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_patient_account_id_fkey') THEN
    ALTER TABLE "admission_archive_operations" ADD CONSTRAINT "admission_archive_operations_patient_account_id_fkey" FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_episode_id_fkey') THEN
    ALTER TABLE "admission_archive_operations" ADD CONSTRAINT "admission_archive_operations_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "admission_episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_initiated_by_id_fkey') THEN
    ALTER TABLE "admission_archive_operations" ADD CONSTRAINT "admission_archive_operations_initiated_by_id_fkey" FOREIGN KEY ("initiated_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  -- Financial FKs pointing to decoupled patient_finance_profiles (re-points legacy pre-Phase-B FKs cleanly)
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'patient_financial_transactions_patient_name_fkey'
      AND confrelid = 'public.patient_admissions'::regclass
  ) THEN
    ALTER TABLE "patient_financial_transactions" DROP CONSTRAINT "patient_financial_transactions_patient_name_fkey";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_financial_transactions_patient_name_fkey') THEN
    ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_patient_name_fkey" FOREIGN KEY ("patient_name") REFERENCES "patient_finance_profiles"("patient_name") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_financial_transactions_created_by_fkey') THEN
    ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_financial_transactions_updated_by_fkey') THEN
    ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_batches_triggered_by_fkey') THEN
    ALTER TABLE "invoice_batches" ADD CONSTRAINT "invoice_batches_triggered_by_fkey" FOREIGN KEY ("triggered_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'patient_statements_patient_name_fkey'
      AND confrelid = 'public.patient_admissions'::regclass
  ) THEN
    ALTER TABLE "patient_statements" DROP CONSTRAINT "patient_statements_patient_name_fkey";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_statements_patient_name_fkey') THEN
    ALTER TABLE "patient_statements" ADD CONSTRAINT "patient_statements_patient_name_fkey" FOREIGN KEY ("patient_name") REFERENCES "patient_finance_profiles"("patient_name") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_statement_versions_statement_id_fkey') THEN
    ALTER TABLE "patient_statement_versions" ADD CONSTRAINT "patient_statement_versions_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_statement_versions_generated_by_fkey') THEN
    ALTER TABLE "patient_statement_versions" ADD CONSTRAINT "patient_statement_versions_generated_by_fkey" FOREIGN KEY ("generated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_jobs_batch_id_fkey') THEN
    ALTER TABLE "invoice_jobs" ADD CONSTRAINT "invoice_jobs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "invoice_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_jobs_statement_id_fkey') THEN
    ALTER TABLE "invoice_jobs" ADD CONSTRAINT "invoice_jobs_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_jobs_statement_version_id_fkey') THEN
    ALTER TABLE "invoice_jobs" ADD CONSTRAINT "invoice_jobs_statement_version_id_fkey" FOREIGN KEY ("statement_version_id") REFERENCES "patient_statement_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_campaigns_batch_id_fkey') THEN
    ALTER TABLE "email_campaigns" ADD CONSTRAINT "email_campaigns_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "invoice_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_campaigns_created_by_fkey') THEN
    ALTER TABLE "email_campaigns" ADD CONSTRAINT "email_campaigns_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_delivery_jobs_campaign_id_fkey') THEN
    ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "email_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_delivery_jobs_statement_id_fkey') THEN
    ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "patient_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_delivery_jobs_statement_version_id_fkey') THEN
    ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_statement_version_id_fkey" FOREIGN KEY ("statement_version_id") REFERENCES "patient_statement_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'email_delivery_jobs_patient_name_fkey'
      AND confrelid = 'public.patient_admissions'::regclass
  ) THEN
    ALTER TABLE "email_delivery_jobs" DROP CONSTRAINT "email_delivery_jobs_patient_name_fkey";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_delivery_jobs_patient_name_fkey') THEN
    ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_patient_name_fkey" FOREIGN KEY ("patient_name") REFERENCES "patient_finance_profiles"("patient_name") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_delivery_jobs_initiated_by_fkey') THEN
    ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_initiated_by_fkey" FOREIGN KEY ("initiated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_delivery_jobs_resend_authorized_by_fkey') THEN
    ALTER TABLE "email_delivery_jobs" ADD CONSTRAINT "email_delivery_jobs_resend_authorized_by_fkey" FOREIGN KEY ("resend_authorized_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- ============================================================================
-- 7. ETHICAL, CONSENT & FINANCIAL CHECK CONSTRAINTS (idempotent)
-- ============================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_enquiry_consent') THEN
    ALTER TABLE "enquiries" ADD CONSTRAINT "chk_enquiry_consent" CHECK ("consent_given" = TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_gallery_consent') THEN
    ALTER TABLE "gallery_items" ADD CONSTRAINT "chk_gallery_consent" CHECK ("status" <> 'PUBLISHED' OR "consent_verified" = TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_testimonial_consent') THEN
    ALTER TABLE "testimonials" ADD CONSTRAINT "chk_testimonial_consent" CHECK ("status" <> 'PUBLISHED' OR "consent_documented" = TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_service_clinical') THEN
    ALTER TABLE "services" ADD CONSTRAINT "chk_service_clinical" CHECK ("is_clinical" = FALSE OR "status" <> 'PUBLISHED' OR "clinical_reviewed" = TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_blog_medical') THEN
    ALTER TABLE "blog_articles" ADD CONSTRAINT "chk_blog_medical" CHECK ("is_medical_topic" = FALSE OR "status" <> 'PUBLISHED' OR "medically_reviewed" = TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_finance_currency_inr') THEN
    ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "chk_finance_currency_inr" CHECK ("currency" = 'INR');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_finance_amount_positive') THEN
    ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "chk_finance_amount_positive" CHECK ("transaction_amount_inr" > 0);
  END IF;
END $$;

-- ============================================================================
-- 8. FINAL TRIGGERS (strict patient_id lookup + reuse hijack guard)
-- ============================================================================

CREATE OR REPLACE FUNCTION "bsf_sync_admission_to_finance_profile"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_account_id UUID;
  v_episode_id UUID;
  v_next_seq INTEGER;
  v_is_active BOOLEAN;
BEGIN
  v_is_active := (LOWER(TRIM(NEW."admission_status")) <> 'discharged');

  IF TG_OP = 'INSERT' THEN
    -- Match strictly on patient_id so two different patients can never share
    -- a patient_finance_profiles account/ledger by name alone.
    SELECT "id" INTO v_account_id
    FROM "patient_finance_profiles"
    WHERE "patient_id" = NEW."patient_id"
    LIMIT 1;

    -- Refuse to silently merge a brand-new admission (patient_account_id IS NULL)
    -- into an existing/archived patient's profile and historical episodes.
    IF v_account_id IS NOT NULL AND NEW."patient_account_id" IS NULL THEN
      RAISE EXCEPTION
        'Cannot create a new admission with patient_id "%" because it already belongs to existing patient finance profile "%".',
        NEW."patient_id", v_account_id
        USING ERRCODE = '23505';
    END IF;

    IF v_account_id IS NULL THEN
      v_account_id := COALESCE(NEW."patient_account_id", gen_random_uuid());
      INSERT INTO "patient_finance_profiles" (
        "id", "patient_id", "patient_name", "father_name", "guardian_name",
        "guardian_phone_number", "guardian_email", "guardian_email_verified",
        "guardian_email_verified_at", "guardian_email_verification_note",
        "guardian_email_verified_by", "statement_email_excluded",
        "statement_email_exclusion_reason", "patient_photo_url", "patient_photo_key",
        "admission_status", "admission_date", "discharge_date", "last_settled_cutoff_at",
        "full_address", "assigned_room_bed_no", "created_at", "updated_at"
      ) VALUES (
        v_account_id, NEW."patient_id", NEW."patient_name", NEW."father_name", NEW."guardian_name",
        NEW."guardian_phone_number", NEW."guardian_email", NEW."guardian_email_verified",
        NEW."guardian_email_verified_at", NEW."guardian_email_verification_note",
        NEW."guardian_email_verified_by", NEW."statement_email_excluded",
        NEW."statement_email_exclusion_reason", NEW."patient_photo_url", NEW."patient_photo_key",
        NEW."admission_status", NEW."admission_date", NEW."discharge_date", NEW."last_settled_cutoff_at",
        NEW."full_address", NEW."assigned_room_bed_no", COALESCE(NEW."created_at", CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
      );
    ELSE
      UPDATE "patient_finance_profiles"
      SET
        "patient_name" = NEW."patient_name",
        "father_name" = NEW."father_name",
        "guardian_name" = NEW."guardian_name",
        "guardian_phone_number" = NEW."guardian_phone_number",
        "guardian_email" = NEW."guardian_email",
        "guardian_email_verified" = NEW."guardian_email_verified",
        "guardian_email_verified_at" = NEW."guardian_email_verified_at",
        "guardian_email_verification_note" = NEW."guardian_email_verification_note",
        "guardian_email_verified_by" = NEW."guardian_email_verified_by",
        "statement_email_excluded" = NEW."statement_email_excluded",
        "statement_email_exclusion_reason" = NEW."statement_email_exclusion_reason",
        "patient_photo_url" = NEW."patient_photo_url",
        "patient_photo_key" = NEW."patient_photo_key",
        "admission_status" = NEW."admission_status",
        "admission_date" = NEW."admission_date",
        "discharge_date" = NEW."discharge_date",
        "last_settled_cutoff_at" = COALESCE(NEW."last_settled_cutoff_at", "last_settled_cutoff_at"),
        "full_address" = NEW."full_address",
        "assigned_room_bed_no" = NEW."assigned_room_bed_no",
        "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = v_account_id;
    END IF;

    v_episode_id := NEW."current_episode_id";
    IF v_episode_id IS NULL THEN
      SELECT COALESCE(MAX("episode_sequence"), 0) + 1 INTO v_next_seq
      FROM "admission_episodes"
      WHERE "patient_account_id" = v_account_id;

      v_episode_id := gen_random_uuid();
      INSERT INTO "admission_episodes" (
        "id", "patient_account_id", "patient_id", "patient_name",
        "admission_date", "discharge_date", "admission_status",
        "episode_sequence", "is_current_active", "created_at", "updated_at"
      ) VALUES (
        v_episode_id, v_account_id, NEW."patient_id", NEW."patient_name",
        NEW."admission_date", NEW."discharge_date", NEW."admission_status",
        v_next_seq, v_is_active, COALESCE(NEW."created_at", CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
      );
    ELSE
      UPDATE "admission_episodes"
      SET
        "patient_name" = NEW."patient_name",
        "admission_date" = NEW."admission_date",
        "discharge_date" = NEW."discharge_date",
        "admission_status" = NEW."admission_status",
        "is_current_active" = v_is_active,
        "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = v_episode_id;
    END IF;

    IF NEW."patient_account_id" IS DISTINCT FROM v_account_id
       OR NEW."current_episode_id" IS DISTINCT FROM v_episode_id THEN
      UPDATE "patient_admissions"
      SET
        "patient_account_id" = v_account_id,
        "current_episode_id" = v_episode_id
      WHERE "patient_name" = NEW."patient_name";
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  v_account_id := COALESCE(NEW."patient_account_id", OLD."patient_account_id");
  IF v_account_id IS NULL THEN
    SELECT "id" INTO v_account_id
    FROM "patient_finance_profiles"
    WHERE "patient_id" = NEW."patient_id"
    LIMIT 1;
  END IF;

  IF v_account_id IS NOT NULL THEN
    UPDATE "patient_finance_profiles"
    SET
      "patient_name" = NEW."patient_name",
      "father_name" = NEW."father_name",
      "guardian_name" = NEW."guardian_name",
      "guardian_phone_number" = NEW."guardian_phone_number",
      "guardian_email" = NEW."guardian_email",
      "guardian_email_verified" = NEW."guardian_email_verified",
      "guardian_email_verified_at" = NEW."guardian_email_verified_at",
      "guardian_email_verification_note" = NEW."guardian_email_verification_note",
      "guardian_email_verified_by" = NEW."guardian_email_verified_by",
      "statement_email_excluded" = NEW."statement_email_excluded",
      "statement_email_exclusion_reason" = NEW."statement_email_exclusion_reason",
      "patient_photo_url" = NEW."patient_photo_url",
      "patient_photo_key" = NEW."patient_photo_key",
      "admission_status" = NEW."admission_status",
      "admission_date" = NEW."admission_date",
      "discharge_date" = NEW."discharge_date",
      "last_settled_cutoff_at" = NEW."last_settled_cutoff_at",
      "full_address" = NEW."full_address",
      "assigned_room_bed_no" = NEW."assigned_room_bed_no",
      "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = v_account_id;
  END IF;

  v_episode_id := COALESCE(NEW."current_episode_id", OLD."current_episode_id");
  IF v_episode_id IS NOT NULL THEN
    UPDATE "admission_episodes"
    SET
      "patient_name" = NEW."patient_name",
      "admission_date" = NEW."admission_date",
      "discharge_date" = NEW."discharge_date",
      "admission_status" = NEW."admission_status",
      "is_current_active" = v_is_active,
      "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = v_episode_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_bsf_sync_admission_to_finance_profile" ON "patient_admissions";
CREATE TRIGGER "trg_bsf_sync_admission_to_finance_profile"
  AFTER INSERT OR UPDATE ON "patient_admissions"
  FOR EACH ROW
  WHEN (pg_trigger_depth() < 1)
  EXECUTE FUNCTION "bsf_sync_admission_to_finance_profile"();

CREATE OR REPLACE FUNCTION "bsf_attach_finance_account_id"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."patient_account_id" IS NULL AND NEW."patient_name" IS NOT NULL THEN
    SELECT "id" INTO NEW."patient_account_id"
    FROM "patient_finance_profiles"
    WHERE "patient_name" = NEW."patient_name"
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_bsf_tx_attach_account_id" ON "patient_financial_transactions";
CREATE TRIGGER "trg_bsf_tx_attach_account_id"
  BEFORE INSERT ON "patient_financial_transactions"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_attach_finance_account_id"();

DROP TRIGGER IF EXISTS "trg_bsf_stmt_attach_account_id" ON "patient_statements";
CREATE TRIGGER "trg_bsf_stmt_attach_account_id"
  BEFORE INSERT ON "patient_statements"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_attach_finance_account_id"();

DROP TRIGGER IF EXISTS "trg_bsf_email_attach_account_id" ON "email_delivery_jobs";
CREATE TRIGGER "trg_bsf_email_attach_account_id"
  BEFORE INSERT ON "email_delivery_jobs"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_attach_finance_account_id"();

-- ============================================================================
-- 9. RBAC SEED GUARANTEE: `admission:delete` (SUPER_ADMIN only)
-- ============================================================================

INSERT INTO "permissions" ("id", "code", "module", "description")
VALUES (
  gen_random_uuid(),
  'admission:delete',
  'admissions',
  'Permanently delete entire patient admission, episode, archive, and financial records with zero-trace verification'
)
ON CONFLICT ("code") DO UPDATE
SET
  "module" = EXCLUDED."module",
  "description" = EXCLUDED."description";

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."name" = 'SUPER_ADMIN'
  AND p."code" = 'admission:delete'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
