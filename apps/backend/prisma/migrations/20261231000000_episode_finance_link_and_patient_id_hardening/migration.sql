-- Additive, idempotent migration:
--   1. Link `patient_financial_transactions` to `admission_episodes` via nullable `episode_id`
--      (ON DELETE SET NULL at DB level; explicit deletion on episode delete in service).
--   2. Backfill `episode_id` safely for existing transactions:
--        Rule 1: exact stay match [admission_date, discharge_date] (or open >= admission_date)
--        Rule 2: pre-admission / inter-episode advance (earliest episode with admission_date >= tx_day_ist)
--   3. Add case-insensitive trimmed unique indexes on `patient_id` across
--      `patient_admissions` and `patient_finance_profiles`.
--   4. Harden `bsf_sync_admission_to_finance_profile()`:
--        - INSERT matches `LOWER(TRIM("patient_id"))` (prevents case-bypass of hijack guard)
--        - UPDATE propagates `NEW."patient_id"` to `patient_finance_profiles` AND all `admission_episodes`
--          for that `patient_account_id`.

-- 1. Add nullable episode_id column, index, and FK
ALTER TABLE "patient_financial_transactions"
  ADD COLUMN IF NOT EXISTS "episode_id" UUID;

CREATE INDEX IF NOT EXISTS "patient_financial_transactions_episode_id_transaction_date_idx"
  ON "patient_financial_transactions"("episode_id", "transaction_date" DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'patient_financial_transactions_episode_id_fkey'
  ) THEN
    ALTER TABLE "patient_financial_transactions"
      ADD CONSTRAINT "patient_financial_transactions_episode_id_fkey"
      FOREIGN KEY ("episode_id") REFERENCES "admission_episodes"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 2. Backfill existing transactions where episode_id IS NULL (zero rows deleted/mutated otherwise)
WITH tx_days AS (
  SELECT
    t."id" AS tx_id,
    t."patient_account_id",
    (t."transaction_date" + INTERVAL '330 minutes')::DATE AS tx_day_ist
  FROM "patient_financial_transactions" t
  WHERE t."episode_id" IS NULL
    AND t."patient_account_id" IS NOT NULL
),
matched AS (
  SELECT
    td.tx_id,
    COALESCE(
      (
        SELECT ae."id"
        FROM "admission_episodes" ae
        WHERE ae."patient_account_id" = td."patient_account_id"
          AND ae."admission_date" <= td.tx_day_ist
          AND (ae."discharge_date" IS NULL OR td.tx_day_ist <= ae."discharge_date")
        ORDER BY ae."episode_sequence" DESC, ae."admission_date" DESC
        LIMIT 1
      ),
      (
        SELECT ae."id"
        FROM "admission_episodes" ae
        WHERE ae."patient_account_id" = td."patient_account_id"
          AND ae."admission_date" >= td.tx_day_ist
        ORDER BY ae."admission_date" ASC, ae."episode_sequence" ASC
        LIMIT 1
      )
    ) AS resolved_episode_id
  FROM tx_days td
)
UPDATE "patient_financial_transactions" t
SET "episode_id" = m.resolved_episode_id
FROM matched m
WHERE t."id" = m.tx_id
  AND t."episode_id" IS NULL
  AND m.resolved_episode_id IS NOT NULL;

-- 3. Case-insensitive trimmed unique indexes on patient_id
CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_admissions_patient_id_ci"
  ON "patient_admissions" (LOWER(TRIM("patient_id")));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_finance_profiles_patient_id_ci"
  ON "patient_finance_profiles" (LOWER(TRIM("patient_id")));

-- 4. Update sync trigger: case-insensitive INSERT lookup + UPDATE propagates patient_id everywhere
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
        "patient_id" = NEW."patient_id",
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
        "patient_id" = NEW."patient_id",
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
    WHERE LOWER(TRIM("patient_id")) = LOWER(TRIM(NEW."patient_id"))
       OR LOWER(TRIM("patient_id")) = LOWER(TRIM(OLD."patient_id"))
    LIMIT 1;
  END IF;

  IF v_account_id IS NOT NULL THEN
    UPDATE "patient_finance_profiles"
    SET
      "patient_id" = NEW."patient_id",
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

    -- Keep patient_id in sync across ALL episodes of this account when patient_id changes
    IF NEW."patient_id" IS DISTINCT FROM OLD."patient_id" THEN
      UPDATE "admission_episodes"
      SET
        "patient_id" = NEW."patient_id",
        "updated_at" = CURRENT_TIMESTAMP
      WHERE "patient_account_id" = v_account_id;
    END IF;
  END IF;

  v_episode_id := COALESCE(NEW."current_episode_id", OLD."current_episode_id");
  IF v_episode_id IS NOT NULL THEN
    UPDATE "admission_episodes"
    SET
      "patient_id" = NEW."patient_id",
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
