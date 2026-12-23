-- Additive migration: expand `admission_episodes` to store full previous admission
-- details/history (typed summary columns + full 6-section clinical_snapshot_json),
-- backfill current admissions' fields onto their linked current episode row,
-- expand all existing `patient_admissions.previous_treatment_periods` JSONB entries
-- into dedicated historical `admission_episodes` rows, and resequence episodes
-- chronologically per patient while preserving every episode UUID.

-- 1. Add detailed episode history columns (idempotent)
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

CREATE INDEX IF NOT EXISTS "admission_episodes_is_historical_idx"
  ON "admission_episodes"("is_historical");

-- 2. Backfill summary fields from active `patient_admissions` onto their current episode row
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

-- 3. Mark any non-current episode (not referenced as current_episode_id and belonging to
--    a patient who has an active row OR a newer episode) as historical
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

-- 4. Expand `patient_admissions.previous_treatment_periods` JSONB entries into
--    dedicated historical `admission_episodes` rows (deduplicated by admission_date + discharge_date)
DO $$
DECLARE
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
              "id",
              "patient_account_id",
              "patient_id",
              "patient_name",
              "admission_date",
              "discharge_date",
              "admission_status",
              "episode_sequence",
              "is_current_active",
              "is_historical",
              "source",
              "total_treatment_days",
              "reason_for_discharge",
              "created_at",
              "updated_at"
            ) VALUES (
              gen_random_uuid(),
              rec."patient_account_id",
              rec."patient_id",
              rec."patient_name",
              v_adm_date,
              v_dis_date,
              'Discharged',
              v_next_seq,
              false,
              true,
              'PREVIOUS_PERIOD_BACKFILL',
              v_days,
              v_reason,
              CURRENT_TIMESTAMP,
              CURRENT_TIMESTAMP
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
END $$;

-- 5. Resequence `episode_sequence` chronologically per patient (preserving every UUID)
--    using two separate sequential UPDATE statements so the unique constraint on
--    (patient_account_id, episode_sequence) never collides.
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
