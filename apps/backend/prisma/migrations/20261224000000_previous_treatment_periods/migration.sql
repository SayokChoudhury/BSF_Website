-- Additive migration: persist previous admission/discharge treatment periods
-- as an editable JSONB list in #06 Discharge Information across archive restores,
-- and relax global unique constraint on patient_archive_index.archive_key so
-- same-month re-archives with episode-suffixed filenames under <PATIENT_NAME>_<PATIENT_ID>
-- never collide.
ALTER TABLE "patient_admissions"
  ADD COLUMN IF NOT EXISTS "previous_treatment_periods" JSONB;

DROP INDEX IF EXISTS "patient_archive_index_archive_key_key";
CREATE INDEX IF NOT EXISTS "patient_archive_index_archive_key_idx"
  ON "patient_archive_index"("archive_key");
