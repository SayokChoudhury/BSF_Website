-- Phase B: Additive Expand-and-Contract Decoupling for PatientFinanceProfile,
-- AdmissionEpisode, PatientArchiveIndex, SystemStorageAlertState & PURGED State.
-- Preserves all existing Pre-Prod records (including patient_mobile_number and
-- guardian_phone_number per Locked Decision #11).

-- 1. Extend StatementArtifactStatus & introduce AdmissionArchiveStatus
ALTER TYPE "StatementArtifactStatus" ADD VALUE IF NOT EXISTS 'PURGED';

CREATE TYPE "AdmissionArchiveStatus" AS ENUM (
  'PENDING',
  'ARCHIVING',
  'ARCHIVED',
  'FAILED',
  'RESTORE_PENDING',
  'RESTORED'
);

-- 2. Create decoupled PatientFinanceProfile, AdmissionEpisode, PatientArchiveIndex & Monitoring tables
CREATE TABLE "patient_finance_profiles" (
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

CREATE TABLE "admission_episodes" (
    "id" UUID NOT NULL,
    "patient_account_id" UUID NOT NULL,
    "patient_id" VARCHAR(60) NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "admission_date" DATE NOT NULL,
    "discharge_date" DATE,
    "admission_status" VARCHAR(80) NOT NULL DEFAULT 'Admitted',
    "episode_sequence" INTEGER NOT NULL DEFAULT 1,
    "is_current_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admission_episodes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "patient_archive_index" (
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

CREATE TABLE "system_storage_alert_states" (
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

-- 3. Additive linking & date-review columns on existing tables
ALTER TABLE "patient_admissions"
  ADD COLUMN "patient_account_id" UUID,
  ADD COLUMN "current_episode_id" UUID,
  ADD COLUMN "needs_date_review" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "date_review_note" VARCHAR(300);

ALTER TABLE "patient_financial_transactions"
  ADD COLUMN "patient_account_id" UUID;

ALTER TABLE "patient_statements"
  ADD COLUMN "patient_account_id" UUID;

ALTER TABLE "email_delivery_jobs"
  ADD COLUMN "patient_account_id" UUID;

-- 4. Indexes & uniqueness constraints for new tables and link columns
CREATE UNIQUE INDEX "patient_finance_profiles_patient_id_key" ON "patient_finance_profiles"("patient_id");
CREATE UNIQUE INDEX "patient_finance_profiles_patient_name_key" ON "patient_finance_profiles"("patient_name");
CREATE INDEX "patient_finance_profiles_admission_status_discharge_date_idx" ON "patient_finance_profiles"("admission_status", "discharge_date");
CREATE INDEX "patient_finance_profiles_guardian_email_verified_statement__idx" ON "patient_finance_profiles"("guardian_email_verified", "statement_email_excluded");

CREATE UNIQUE INDEX "admission_episodes_patient_account_id_episode_sequence_key" ON "admission_episodes"("patient_account_id", "episode_sequence");
CREATE INDEX "admission_episodes_patient_id_admission_date_idx" ON "admission_episodes"("patient_id", "admission_date" DESC);
CREATE INDEX "admission_episodes_is_current_active_idx" ON "admission_episodes"("is_current_active");

CREATE UNIQUE INDEX "patient_archive_index_episode_id_key" ON "patient_archive_index"("episode_id");
CREATE UNIQUE INDEX "patient_archive_index_archive_key_key" ON "patient_archive_index"("archive_key");
CREATE INDEX "patient_archive_index_patient_id_discharge_date_idx" ON "patient_archive_index"("patient_id", "discharge_date" DESC);
CREATE INDEX "patient_archive_index_patient_name_idx" ON "patient_archive_index"("patient_name");
CREATE INDEX "patient_archive_index_archive_status_updated_at_idx" ON "patient_archive_index"("archive_status", "updated_at" DESC);

CREATE INDEX "patient_admissions_patient_account_id_idx" ON "patient_admissions"("patient_account_id");
CREATE INDEX "patient_financial_transactions_patient_account_id_transacti_idx" ON "patient_financial_transactions"("patient_account_id", "transaction_date" DESC);
CREATE INDEX "patient_statements_patient_account_id_idx" ON "patient_statements"("patient_account_id");

-- 5. Backfill existing records atomically before re-pointing Foreign Keys
INSERT INTO "patient_finance_profiles" (
    "id",
    "patient_id",
    "patient_name",
    "father_name",
    "guardian_name",
    "guardian_phone_number",
    "guardian_email",
    "guardian_email_verified",
    "guardian_email_verified_at",
    "guardian_email_verification_note",
    "guardian_email_verified_by",
    "statement_email_excluded",
    "statement_email_exclusion_reason",
    "patient_photo_url",
    "patient_photo_key",
    "admission_status",
    "admission_date",
    "discharge_date",
    "last_settled_cutoff_at",
    "full_address",
    "assigned_room_bed_no",
    "created_at",
    "updated_at"
)
SELECT
    gen_random_uuid(),
    pa."patient_id",
    pa."patient_name",
    pa."father_name",
    pa."guardian_name",
    pa."guardian_phone_number",
    pa."guardian_email",
    pa."guardian_email_verified",
    pa."guardian_email_verified_at",
    pa."guardian_email_verification_note",
    pa."guardian_email_verified_by",
    pa."statement_email_excluded",
    pa."statement_email_exclusion_reason",
    pa."patient_photo_url",
    pa."patient_photo_key",
    pa."admission_status",
    pa."admission_date",
    pa."discharge_date",
    pa."last_settled_cutoff_at",
    pa."full_address",
    pa."assigned_room_bed_no",
    pa."created_at",
    pa."updated_at"
FROM "patient_admissions" pa
ON CONFLICT ("patient_id") DO NOTHING;

INSERT INTO "admission_episodes" (
    "id",
    "patient_account_id",
    "patient_id",
    "patient_name",
    "admission_date",
    "discharge_date",
    "admission_status",
    "episode_sequence",
    "is_current_active",
    "created_at",
    "updated_at"
)
SELECT
    gen_random_uuid(),
    pfp."id",
    pa."patient_id",
    pa."patient_name",
    pa."admission_date",
    pa."discharge_date",
    pa."admission_status",
    1,
    (LOWER(TRIM(pa."admission_status")) <> 'discharged'),
    pa."created_at",
    pa."updated_at"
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

-- 6. Re-point financial Foreign Keys off active patient_admissions onto patient_finance_profiles
ALTER TABLE "patient_financial_transactions"
  DROP CONSTRAINT "patient_financial_transactions_patient_name_fkey";
ALTER TABLE "patient_financial_transactions"
  ADD CONSTRAINT "patient_financial_transactions_patient_name_fkey"
  FOREIGN KEY ("patient_name") REFERENCES "patient_finance_profiles"("patient_name")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "patient_statements"
  DROP CONSTRAINT "patient_statements_patient_name_fkey";
ALTER TABLE "patient_statements"
  ADD CONSTRAINT "patient_statements_patient_name_fkey"
  FOREIGN KEY ("patient_name") REFERENCES "patient_finance_profiles"("patient_name")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "email_delivery_jobs"
  DROP CONSTRAINT "email_delivery_jobs_patient_name_fkey";
ALTER TABLE "email_delivery_jobs"
  ADD CONSTRAINT "email_delivery_jobs_patient_name_fkey"
  FOREIGN KEY ("patient_name") REFERENCES "patient_finance_profiles"("patient_name")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "patient_admissions"
  ADD CONSTRAINT "patient_admissions_patient_account_id_fkey"
  FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "admission_episodes"
  ADD CONSTRAINT "admission_episodes_patient_account_id_fkey"
  FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "patient_archive_index"
  ADD CONSTRAINT "patient_archive_index_patient_account_id_fkey"
  FOREIGN KEY ("patient_account_id") REFERENCES "patient_finance_profiles"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "patient_archive_index"
  ADD CONSTRAINT "patient_archive_index_episode_id_fkey"
  FOREIGN KEY ("episode_id") REFERENCES "admission_episodes"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "patient_archive_index"
  ADD CONSTRAINT "patient_archive_index_archived_by_fkey"
  FOREIGN KEY ("archived_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "patient_archive_index"
  ADD CONSTRAINT "patient_archive_index_restored_by_fkey"
  FOREIGN KEY ("restored_by") REFERENCES "admin_users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Trigger keeping patient_finance_profiles & admission_episodes synchronised on admission inserts/updates,
--    while NEVER deleting finance history when an active patient_admissions row is archived and removed.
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
    SELECT "id" INTO v_account_id
    FROM "patient_finance_profiles"
    WHERE ("patient_id" = NEW."patient_id" OR "patient_name" = NEW."patient_name")
    LIMIT 1;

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
    WHERE "patient_id" = NEW."patient_id" OR "patient_name" = OLD."patient_name"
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
