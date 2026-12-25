-- One-time, non-destructive Pre-Prod / existing DB transition script when squashing
-- historical migrations into `20261222000000_init_schema`.
-- Run this SQL once in Supabase SQL Editor (or psql), then run:
--   npx --no-install prisma migrate resolve --applied 20261222000000_init_schema
--   npx --no-install prisma migrate status

DO $$
BEGIN
  -- 1. Rename mobile_number -> patient_mobile_number cleanly without data loss
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'patient_admissions' AND column_name = 'mobile_number'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'patient_admissions' AND column_name = 'patient_mobile_number'
  ) THEN
    ALTER TABLE "patient_admissions" RENAME COLUMN "mobile_number" TO "patient_mobile_number";
  END IF;

  -- 2. Ensure guardian_phone_number exists, migrate existing emergency_contact_number values, and drop emergency_contact_number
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

-- 3. Ensure narrowed monthly batch partial index matches squashed baseline
DROP INDEX IF EXISTS "uq_monthly_invoice_batch_active";
CREATE UNIQUE INDEX "uq_monthly_invoice_batch_active"
  ON "invoice_batches"("billing_year_month")
  WHERE "batch_type" IN ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL')
    AND "status" IN ('PENDING', 'PROCESSING');

-- 4. Clear legacy pre-squash migration rows so `prisma migrate resolve --applied 20261222000000_init_schema` registers cleanly
DELETE FROM "_prisma_migrations";
