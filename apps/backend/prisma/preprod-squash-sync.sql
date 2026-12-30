-- One-time, non-destructive migration-history sync script for EXISTING databases
-- (Dev / Pre-Prod / Production) after squashing migrations 20261222–20261230 into:
--   20261230000000_init_squashed_schema
--
-- NEVER drops or modifies application data rows.
--
-- Recommended transition procedure (run from apps/backend using local Prisma 7.10.1):
--   Option A (zero manual SQL needed — preferred for rolling forward safely):
--     npx --no-install prisma migrate deploy
--     (Because `20261230000000_init_squashed_schema` is fully idempotent, it applies
--      only any missing schema objects/permission without touching existing data.)
--
--   Option B (clean `_prisma_migrations` history table after Option A succeeds):
--     Run this SQL once in Supabase SQL Editor / psql, then run:
--       npx --no-install prisma migrate resolve --applied 20261230000000_init_squashed_schema
--       npx --no-install prisma migrate status

DO $$
BEGIN
  -- Safety check: refuse to reset `_prisma_migrations` unless the squashed schema is present
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'patient_finance_profiles'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'admission_archive_operations'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'webhook_events'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_episodes' AND column_name = 'is_historical'
  ) OR NOT EXISTS (
    SELECT 1 FROM "permissions" WHERE "code" = 'admission:delete'
  ) THEN
    RAISE EXCEPTION
      'Refusing to clear _prisma_migrations: run `npx --no-install prisma migrate deploy` first so all squashed schema objects exist.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "_prisma_migrations"
    WHERE "migration_name" > '20261230000000_init_squashed_schema'
  ) THEN
    RAISE EXCEPTION
      'Refusing to clear _prisma_migrations: post-squash migrations are already recorded. Do NOT run preprod-squash-sync.sql.';
  END IF;
END $$;

-- Clear legacy pre-squash migration rows ONLY after safety verification passes.
DELETE FROM "_prisma_migrations"
WHERE "migration_name" < '20261230000000_init_squashed_schema';
