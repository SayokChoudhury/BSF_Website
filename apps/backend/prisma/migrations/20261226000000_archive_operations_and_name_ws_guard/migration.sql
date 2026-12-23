-- Additive migration for approved Patient Archive Lifecycle, Operation History,
-- and whitespace- + case-insensitive patient name uniqueness guards.
-- Preserves all existing tables, enums, triggers, and production data.

-- 1. Operation History enums
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ArchiveOperationType') THEN
    CREATE TYPE "ArchiveOperationType" AS ENUM (
      'ARCHIVE',
      'EXACT_RESTORE',
      'READMISSION_RESTORE',
      'B2_CLEANUP',
      'RECONCILE'
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ArchiveOperationStatus') THEN
    CREATE TYPE "ArchiveOperationStatus" AS ENUM (
      'PENDING',
      'PROCESSING',
      'ARCHIVED',
      'RESTORE_PENDING',
      'RESTORED',
      'CLEANUP_PENDING',
      'COMPLETED',
      'FAILED'
    );
  END IF;
END $$;

-- 2. Durable Archive & Restore Operation History table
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

CREATE INDEX IF NOT EXISTS "admission_archive_operations_patient_name_idx"
  ON "admission_archive_operations"("patient_name");
CREATE INDEX IF NOT EXISTS "admission_archive_operations_patient_id_created_at_idx"
  ON "admission_archive_operations"("patient_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "admission_archive_operations_operation_type_status_created__idx"
  ON "admission_archive_operations"("operation_type", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "admission_archive_operations_status_next_retry_at_idx"
  ON "admission_archive_operations"("status", "next_retry_at");
CREATE INDEX IF NOT EXISTS "admission_archive_operations_archive_id_idx"
  ON "admission_archive_operations"("archive_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_archive_id_fkey') THEN
    ALTER TABLE "admission_archive_operations"
      ADD CONSTRAINT "admission_archive_operations_archive_id_fkey"
      FOREIGN KEY ("archive_id") REFERENCES "patient_archive_index"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_patient_account_id_fkey') THEN
    ALTER TABLE "admission_archive_operations"
      ADD CONSTRAINT "admission_archive_operations_patient_account_id_fkey"
      FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_episode_id_fkey') THEN
    ALTER TABLE "admission_archive_operations"
      ADD CONSTRAINT "admission_archive_operations_episode_id_fkey"
      FOREIGN KEY ("episode_id") REFERENCES "admission_episodes"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admission_archive_operations_initiated_by_id_fkey') THEN
    ALTER TABLE "admission_archive_operations"
      ADD CONSTRAINT "admission_archive_operations_initiated_by_id_fkey"
      FOREIGN KEY ("initiated_by_id") REFERENCES "admin_users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. Strengthen case-insensitive uniqueness to also collapse repeated whitespace
--    so "Rahul Das", "rahul das", " Rahul  Das " are treated as the same identity.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_admissions_name_ci_ws"
  ON "patient_admissions" (LOWER(regexp_replace(TRIM("patient_name"), '\s+', ' ', 'g')));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_finance_profiles_name_ci_ws"
  ON "patient_finance_profiles" (LOWER(regexp_replace(TRIM("patient_name"), '\s+', ' ', 'g')));
