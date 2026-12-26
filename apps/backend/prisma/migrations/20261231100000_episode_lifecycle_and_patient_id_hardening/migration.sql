-- Squashed additive, idempotent migration combining:
--   A. Zero-PII `retired_patient_ids` registry + strict `patient_id` immutability triggers
--      across all 5 patient-bearing tables + hardened `bsf_sync_admission_to_finance_profile()`.
--   B. Nullable `patient_statements.episode_id` UUID FK (`ON DELETE SET NULL`) + safe
--      single-match IST backfill.
--   C. Strict episode linkage on `patient_financial_transactions`: FK changed from
--      `ON DELETE SET NULL` to `ON DELETE RESTRICT` + `BEFORE INSERT OR UPDATE` trigger
--      `bsf_enforce_transaction_episode_id()` blocking new NULL inserts and updates clearing
--      `episode_id` or changing `transaction_date` while NULL (legacy NULL rows stay intact).

-- =============================================================================
-- A. Zero-PII retired Patient ID registry & immutable patient_id triggers
-- =============================================================================

CREATE TABLE IF NOT EXISTS "retired_patient_ids" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "patient_id_hash" CHAR(64) NOT NULL,
  "id_year" INTEGER,
  "id_seq" INTEGER,
  "retired_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "retired_patient_ids_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "retired_patient_ids_patient_id_hash_key"
  ON "retired_patient_ids"("patient_id_hash");

CREATE INDEX IF NOT EXISTS "retired_patient_ids_id_year_id_seq_idx"
  ON "retired_patient_ids"("id_year", "id_seq" DESC);

CREATE OR REPLACE FUNCTION "bsf_reject_patient_id_change"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."patient_id" IS DISTINCT FROM OLD."patient_id" THEN
    RAISE EXCEPTION
      'Patient ID is permanent once assigned and cannot be changed.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_patient_admissions_immutable_patient_id" ON "patient_admissions";
CREATE TRIGGER "trg_patient_admissions_immutable_patient_id"
  BEFORE UPDATE OF "patient_id" ON "patient_admissions"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_reject_patient_id_change"();

DROP TRIGGER IF EXISTS "trg_patient_finance_profiles_immutable_patient_id" ON "patient_finance_profiles";
CREATE TRIGGER "trg_patient_finance_profiles_immutable_patient_id"
  BEFORE UPDATE OF "patient_id" ON "patient_finance_profiles"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_reject_patient_id_change"();

DROP TRIGGER IF EXISTS "trg_admission_episodes_immutable_patient_id" ON "admission_episodes";
CREATE TRIGGER "trg_admission_episodes_immutable_patient_id"
  BEFORE UPDATE OF "patient_id" ON "admission_episodes"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_reject_patient_id_change"();

DROP TRIGGER IF EXISTS "trg_patient_archive_index_immutable_patient_id" ON "patient_archive_index";
CREATE TRIGGER "trg_patient_archive_index_immutable_patient_id"
  BEFORE UPDATE OF "patient_id" ON "patient_archive_index"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_reject_patient_id_change"();

DROP TRIGGER IF EXISTS "trg_admission_archive_operations_immutable_patient_id" ON "admission_archive_operations";
CREATE TRIGGER "trg_admission_archive_operations_immutable_patient_id"
  BEFORE UPDATE OF "patient_id" ON "admission_archive_operations"
  FOR EACH ROW
  EXECUTE FUNCTION "bsf_reject_patient_id_change"();

CREATE OR REPLACE FUNCTION "bsf_sync_admission_to_finance_profile"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_account_id UUID;
  v_episode_id UUID;
  v_next_seq INTEGER;
  v_is_active BOOLEAN;
  v_patient_id_hash CHAR(64);
BEGIN
  v_is_active := (LOWER(TRIM(NEW."admission_status")) <> 'discharged');

  IF TG_OP = 'INSERT' THEN
    v_patient_id_hash := encode(
      sha256(convert_to(LOWER(TRIM(NEW."patient_id")), 'UTF8')),
      'hex'
    );

    -- Permanently retired Patient IDs can never be reused for any patient.
    IF EXISTS (
      SELECT 1
      FROM "retired_patient_ids"
      WHERE "patient_id_hash" = v_patient_id_hash
    ) THEN
      RAISE EXCEPTION
        'Cannot assign patient_id "%" because it has been permanently retired and can never be reused.',
        NEW."patient_id"
        USING ERRCODE = '23505';
    END IF;

    -- Match strictly on normalized patient_id so two different patients can never share
    -- a patient_finance_profiles account/ledger by name or casing difference.
    SELECT "id" INTO v_account_id
    FROM "patient_finance_profiles"
    WHERE LOWER(TRIM("patient_id")) = LOWER(TRIM(NEW."patient_id"))
    LIMIT 1;

    -- Refuse to silently merge a brand-new admission (patient_account_id IS NULL)
    -- into an existing/archived patient's profile and historical episodes.
    IF v_account_id IS NOT NULL AND NEW."patient_account_id" IS NULL THEN
      RAISE EXCEPTION
        'Cannot create a new admission with patient_id "%" because it already belongs to existing patient finance profile "%".',
        NEW."patient_id", v_account_id
        USING ERRCODE = '23505';
    END IF;

    -- Refuse to link a patient_id to a different patient_account_id.
    IF v_account_id IS NOT NULL
       AND NEW."patient_account_id" IS NOT NULL
       AND NEW."patient_account_id" <> v_account_id THEN
      RAISE EXCEPTION
        'Cannot link patient_id "%" to patient_account_id "%" because it already belongs to "%".',
        NEW."patient_id", NEW."patient_account_id", v_account_id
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

  -- TG_OP = 'UPDATE': Patient ID is strictly immutable once assigned.
  IF NEW."patient_id" IS DISTINCT FROM OLD."patient_id" THEN
    RAISE EXCEPTION
      'Patient ID is permanent once assigned and cannot be changed.'
      USING ERRCODE = '23514';
  END IF;

  v_account_id := COALESCE(NEW."patient_account_id", OLD."patient_account_id");
  IF v_account_id IS NULL THEN
    SELECT "id" INTO v_account_id
    FROM "patient_finance_profiles"
    WHERE LOWER(TRIM("patient_id")) = LOWER(TRIM(NEW."patient_id"))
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

-- =============================================================================
-- B. Statement <-> Episode link (`patient_statements.episode_id`) + backfill
-- =============================================================================

ALTER TABLE "patient_statements"
  ADD COLUMN IF NOT EXISTS "episode_id" UUID;

CREATE INDEX IF NOT EXISTS "patient_statements_episode_id_period_start_idx"
  ON "patient_statements"("episode_id", "period_start" DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'patient_statements_episode_id_fkey'
  ) THEN
    ALTER TABLE "patient_statements"
      ADD CONSTRAINT "patient_statements_episode_id_fkey"
      FOREIGN KEY ("episode_id") REFERENCES "admission_episodes"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

WITH stmt_ranges AS (
  SELECT
    ps."id" AS stmt_id,
    ps."patient_account_id",
    (ps."period_start" + INTERVAL '330 minutes')::DATE AS start_day_ist,
    (ps."period_end" + INTERVAL '330 minutes')::DATE AS end_day_ist
  FROM "patient_statements" ps
  WHERE ps."episode_id" IS NULL
    AND ps."patient_account_id" IS NOT NULL
),
single_match AS (
  SELECT
    sr.stmt_id,
    MIN(ae."id"::TEXT)::UUID AS resolved_episode_id
  FROM stmt_ranges sr
  JOIN "admission_episodes" ae
    ON ae."patient_account_id" = sr."patient_account_id"
   AND ae."admission_date" <= sr.end_day_ist
   AND (ae."discharge_date" IS NULL OR sr.start_day_ist <= ae."discharge_date")
  GROUP BY sr.stmt_id
  HAVING COUNT(*) = 1
)
UPDATE "patient_statements" ps
SET "episode_id" = sm.resolved_episode_id
FROM single_match sm
WHERE ps."id" = sm.stmt_id
  AND ps."episode_id" IS NULL;

-- =============================================================================
-- C. Strict episode linkage on `patient_financial_transactions`
-- =============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'patient_financial_transactions_episode_id_fkey'
      AND conrelid = 'public.patient_financial_transactions'::regclass
  ) THEN
    ALTER TABLE "public"."patient_financial_transactions"
      DROP CONSTRAINT "patient_financial_transactions_episode_id_fkey";
  END IF;

  ALTER TABLE "public"."patient_financial_transactions"
    ADD CONSTRAINT "patient_financial_transactions_episode_id_fkey"
    FOREIGN KEY ("episode_id")
    REFERENCES "public"."admission_episodes"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
END $$;

CREATE OR REPLACE FUNCTION public.bsf_enforce_transaction_episode_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.episode_id IS NULL THEN
      RAISE EXCEPTION 'patient_financial_transactions.episode_id cannot be NULL on INSERT'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.episode_id IS NULL AND (
      OLD.episode_id IS NOT NULL
      OR NEW.transaction_date IS DISTINCT FROM OLD.transaction_date
    ) THEN
      RAISE EXCEPTION 'patient_financial_transactions.episode_id cannot be cleared or left NULL when transaction_date changes'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bsf_enforce_transaction_episode_id
  ON "public"."patient_financial_transactions";

CREATE TRIGGER trg_bsf_enforce_transaction_episode_id
  BEFORE INSERT OR UPDATE ON "public"."patient_financial_transactions"
  FOR EACH ROW
  EXECUTE FUNCTION public.bsf_enforce_transaction_episode_id();

-- =============================================================================
-- D. Single active/latest episode invariant on `admission_episodes`
--    (At most one non-discharged episode per patient; all earlier episodes MUST
--     be Discharged with a non-null discharge_date. Trigger compares admission_date
--     so 2-phase negative episode_sequence resequencing never trips false errors.)
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_admission_episodes_discharged_requires_date'
      AND conrelid = 'public.admission_episodes'::regclass
  ) THEN
    ALTER TABLE "public"."admission_episodes"
      ADD CONSTRAINT "chk_admission_episodes_discharged_requires_date"
      CHECK (LOWER(TRIM("admission_status")) <> 'discharged' OR "discharge_date" IS NOT NULL);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_admission_episodes_one_open_per_patient"
  ON "public"."admission_episodes" ("patient_account_id")
  WHERE LOWER(TRIM("admission_status")) <> 'discharged';

CREATE OR REPLACE FUNCTION public.bsf_enforce_latest_active_episode()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF LOWER(TRIM(NEW."admission_status")) <> 'discharged' THEN
    -- Block having any other episode chronologically after an active episode
    IF EXISTS (
      SELECT 1
      FROM "public"."admission_episodes" ae
      WHERE ae."patient_account_id" = NEW."patient_account_id"
        AND ae."id" <> NEW."id"
        AND ae."admission_date" > NEW."admission_date"
    ) THEN
      RAISE EXCEPTION 'Only the latest admission episode can be active; all earlier episodes must be Discharged.'
        USING ERRCODE = '23514';
    END IF;

    -- Defense-in-depth alongside partial unique index
    IF EXISTS (
      SELECT 1
      FROM "public"."admission_episodes" ae
      WHERE ae."patient_account_id" = NEW."patient_account_id"
        AND ae."id" <> NEW."id"
        AND LOWER(TRIM(ae."admission_status")) <> 'discharged'
    ) THEN
      RAISE EXCEPTION 'Only one episode per patient can be active at a time.'
        USING ERRCODE = '23505';
    END IF;
  ELSE
    -- Block placing a Discharged episode chronologically after an existing open active episode
    IF EXISTS (
      SELECT 1
      FROM "public"."admission_episodes" ae
      WHERE ae."patient_account_id" = NEW."patient_account_id"
        AND ae."id" <> NEW."id"
        AND LOWER(TRIM(ae."admission_status")) <> 'discharged'
        AND ae."admission_date" <= NEW."admission_date"
    ) THEN
      RAISE EXCEPTION 'Cannot place an episode on or after an open active episode; discharge the active episode first.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bsf_enforce_latest_active_episode
  ON "public"."admission_episodes";

CREATE TRIGGER trg_bsf_enforce_latest_active_episode
  BEFORE INSERT OR UPDATE OF "admission_status", "admission_date", "discharge_date"
  ON "public"."admission_episodes"
  FOR EACH ROW
  EXECUTE FUNCTION public.bsf_enforce_latest_active_episode();

-- =============================================================================
-- E. Enforce admission_episodes.patient_id matches patient_finance_profiles on INSERT
-- =============================================================================

CREATE OR REPLACE FUNCTION public.bsf_enforce_episode_patient_id_match()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_profile_patient_id VARCHAR(60);
BEGIN
  SELECT "patient_id" INTO v_profile_patient_id
  FROM "public"."patient_finance_profiles"
  WHERE "id" = NEW."patient_account_id"
  LIMIT 1;

  IF v_profile_patient_id IS NOT NULL
     AND LOWER(TRIM(NEW."patient_id")) IS DISTINCT FROM LOWER(TRIM(v_profile_patient_id)) THEN
    RAISE EXCEPTION
      'Episode patient_id "%" does not match patient_finance_profiles.patient_id "%" for patient_account_id "%".',
      NEW."patient_id", v_profile_patient_id, NEW."patient_account_id"
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bsf_enforce_episode_patient_id_match
  ON "public"."admission_episodes";

CREATE TRIGGER trg_bsf_enforce_episode_patient_id_match
  BEFORE INSERT ON "public"."admission_episodes"
  FOR EACH ROW
  EXECUTE FUNCTION public.bsf_enforce_episode_patient_id_match();
