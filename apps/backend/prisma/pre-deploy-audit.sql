-- Read-only Pre-Deploy Data Readiness Audit for migration:
--   20261231100000_episode_lifecycle_and_patient_id_hardening
--
-- Run this against Pre-Prod (and later Production) BEFORE `prisma migrate deploy`.
-- Every query is strictly SELECT-only (zero mutations).
-- Expected result for deployment-blocking checks (1–4): 0 rows returned.

-- 1. Duplicate case-insensitive/trimmed patient_id in patient_admissions (expect 0 rows)
SELECT LOWER(TRIM(patient_id)) AS normalized_id, COUNT(*) AS cnt
FROM public.patient_admissions
GROUP BY LOWER(TRIM(patient_id))
HAVING COUNT(*) > 1;

-- 2. Duplicate case-insensitive/trimmed patient_id in patient_finance_profiles (expect 0 rows)
SELECT LOWER(TRIM(patient_id)) AS normalized_id, COUNT(*) AS cnt
FROM public.patient_finance_profiles
GROUP BY LOWER(TRIM(patient_id))
HAVING COUNT(*) > 1;

-- 3. Patients with more than 1 non-discharged (active/open) episode (expect 0 rows)
SELECT patient_account_id, COUNT(*) AS open_episode_count
FROM public.admission_episodes
WHERE LOWER(TRIM(admission_status)) <> 'discharged'
GROUP BY patient_account_id
HAVING COUNT(*) > 1;

-- 4. Discharged episodes missing discharge_date (expect 0 rows)
SELECT id, patient_id, episode_sequence, admission_date, admission_status
FROM public.admission_episodes
WHERE LOWER(TRIM(admission_status)) = 'discharged'
  AND discharge_date IS NULL;

-- 5. Non-latest episodes that are NOT Discharged (expect 0 rows)
SELECT ae.id, ae.patient_id, ae.episode_sequence, ae.admission_date, ae.admission_status
FROM public.admission_episodes ae
WHERE LOWER(TRIM(ae.admission_status)) <> 'discharged'
  AND EXISTS (
    SELECT 1
    FROM public.admission_episodes later_ep
    WHERE later_ep.patient_account_id = ae.patient_account_id
      AND later_ep.id <> ae.id
      AND later_ep.admission_date > ae.admission_date
  );

-- 6. Informational: legacy financial transactions currently having episode_id IS NULL
--    (Allowed to stay NULL until edited; new NULL inserts will be blocked by trigger.)
SELECT COUNT(*) AS legacy_null_episode_tx_count
FROM public.patient_financial_transactions
WHERE episode_id IS NULL;

-- 7. Informational: legacy statements currently having episode_id IS NULL
--    (Single-episode matches are backfilled automatically by migration; multi-episode stay NULL.)
SELECT COUNT(*) AS legacy_null_episode_stmt_count
FROM public.patient_statements
WHERE episode_id IS NULL;
