-- Rename discharge_status to admission_status cleanly, enforce allowed status default, and add guardian_email + patient_photo columns
DROP INDEX IF EXISTS "patient_admissions_discharge_status_idx";

ALTER TABLE "patient_admissions"
  RENAME COLUMN "discharge_status" TO "admission_status";

UPDATE "patient_admissions"
SET "admission_status" = 'Admitted'
WHERE "admission_status" IS NULL
   OR TRIM("admission_status") = ''
   OR "admission_status" NOT IN ('Admitted', 'Active', 'Follow-Up', 'Discharged');

ALTER TABLE "patient_admissions"
  ALTER COLUMN "admission_status" SET DEFAULT 'Admitted',
  ALTER COLUMN "admission_status" SET NOT NULL;

ALTER TABLE "patient_admissions"
  ADD COLUMN IF NOT EXISTS "guardian_email" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "patient_photo_url" TEXT,
  ADD COLUMN IF NOT EXISTS "patient_photo_key" TEXT;

CREATE INDEX IF NOT EXISTS "patient_admissions_admission_status_idx"
  ON "patient_admissions"("admission_status");
