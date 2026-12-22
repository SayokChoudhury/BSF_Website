# Background Worker & PostgreSQL Queue Architecture

**Execution Platform:** GitHub Actions (`ubuntu-latest`, `~2 CPU / 7–8 GB RAM`, Free Tier)  
**Entrypoint:** `apps/backend/src/workers/worker-main.ts` (NestJS standalone `createApplicationContext` — **no HTTP server port opened**)

---

## 1. Queue Tables & Locking Mechanism (`FOR UPDATE SKIP LOCKED`)

PostgreSQL serves as the single durable queue (zero Redis/RabbitMQ needed). Both `invoice_jobs` and `email_delivery_jobs` follow identical safe locking patterns:

### 1.1 Atomic Short-Transaction Job Claiming
Workers **never** hold PostgreSQL transactions open while running Playwright or calling Resend/S3! Claiming runs in a fast `<10 ms` transaction:

```sql
WITH next_job AS (
  SELECT id
  FROM invoice_jobs
  WHERE (
    status IN ('PENDING', 'RETRY') AND next_run_at <= NOW()
  ) OR (
    status = 'PROCESSING' AND lock_expires_at IS NOT NULL AND lock_expires_at < NOW()
  )
  ORDER BY created_at ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
UPDATE invoice_jobs j
SET
  status = 'PROCESSING',
  attempt_count = j.attempt_count + 1,
  locked_at = NOW(),
  lock_expires_at = NOW() + INTERVAL '5 minutes',
  worker_id = $1,
  updated_at = NOW()
FROM next_job
WHERE j.id = next_job.id
RETURNING j.*;
```

### 1.2 Expired Lock Recovery & Attempt Exhaustion
- Before/alongside claiming, if `status = 'PROCESSING'` and `lock_expires_at < NOW()` (e.g., GitHub runner crashed or hit 6h/timeout), a job is recoverable:
  - If `attempt_count < max_attempts` (`5`), it can be re-claimed safely.
  - A cleanup sweep marks any stalled lock with `attempt_count >= max_attempts` as `FAILED` with error `"Exceeded max attempts after lock expiration"`.

### 1.3 Exponential Backoff (No Infinite Retries)
On recoverable failure (`attemptCount < maxAttempts`):
- `delayMinutes = min(60, 2 ** attemptCount)` -> `2m, 4m, 8m, 16m, 32m`
- Status transitions `PROCESSING -> RETRY`, `locked_at = NULL`, `lock_expires_at = NULL`, `next_run_at = NOW() + delay`, `last_error = sanitizedError` (PII stripped!).
- When `attemptCount >= maxAttempts`: transitions `PROCESSING -> FAILED`, rolls up batch status to `PARTIAL_FAILURE` or `FAILED`.

---

## 2. Deterministic Idempotency & Partial Failure Recovery

| Scope | Deterministic Key | Guarantee |
| :--- | :--- | :--- |
| Monthly Batch | `MONTHLY:YYYY-MM` + Partial Unique SQL Index | Repeated cron runs or manual clicks return the existing batch cleanly; zero duplicate monthly runs. |
| Statement Record | `STMT:MONTHLY:YYYY-MM:{patientId}` or `STMT:DISCHARGE:{patientId}:{cutoff}` | Zero duplicate statements per patient/period/settlement. |
| S3 PDF Upload Recovery | `UPLOADING` state + `storage_key` + `sha256_checksum` persisted cleanly | If S3 upload succeeds (`PutObject`) but PostgreSQL update crashes before `COMPLETED`, retry checks `HeadObjectCommand` on expected `storageKey`. If object exists & matches expected SHA-256/size, worker skips re-rendering Chromium PDF and simply finalizes DB state `READY` + `COMPLETED`! |
| Email Delivery | `DELIVERY:{campaignId}:{versionId}:{email}:resend{N}` + Partial Unique Index | Concurrent email workers cannot send two emails for the same statement version unless an Admin creates a new audited `resendSequence > 0`. |

---

## 3. Worker CLI Structure (`apps/backend/src/workers/`)

Keep worker responsibilities modular inside `apps/backend/src/workers/`, reusing existing backend services:
- `worker-main.ts`: CLI argument dispatcher (`statement-worker`, `email-worker`, `monthly-reconcile`) + graceful SIGINT/SIGTERM cleanup + browser lifecycle teardown (`CONCURRENCY=1`).
- `invoice-batch.processor.ts`: Evaluates due monthly batches (`Asia/Kolkata` 1st of month / missed recovery), creates `InvoiceBatch`, `PatientStatement`, `PatientStatementVersion`, and `InvoiceJob` rows atomically.
- `statement-job.processor.ts`: Sequential `CONCURRENCY=1` job claimer -> snapshot calculation -> Playwright `SF-REP-04` render -> SHA-256 -> S3 upload & verify -> DB commit -> `/tmp` cleanup.
- `email-campaign.processor.ts`: Filters verified & non-excluded guardians, freezes recipient snapshot, creates `EmailDeliveryJob` rows.
- `email-delivery.processor.ts`: Claims `EmailDeliveryJob` sequentially, enforces daily provider quota ceiling (e.g. `RESEND_DAILY_SEND_LIMIT <= 95` with deferred `RETRY` next UTC day if exceeded), mints attachment or signed URL, dispatches via `MailerService`, updates `ACCEPTED` / `message_id`.
- `reconciliation.processor.ts`: Recomputes batch & campaign rollups (`COMPLETED` vs `PARTIAL_FAILURE` vs `FAILED`) and recovers expired locks.

### 3.1 Worker Runtime & Connection Safety (`CURRENTLY IMPLEMENTED`)
- Implemented CLI subcommands in `worker-main.ts`: `statement-worker`, `email-worker`, `monthly-reconcile`, `email-reconcile`, `reconcile`.
- Uses `DIRECT_URL || DATABASE_URL` (IPv4 Session Pooler `:5432` for Supabase in GitHub Actions) with conservative `PG_POOL_MAX=3` so CI runners never exhaust free-tier Supabase session limits.
- Strict logging rule: Worker logger **must never** print `patientName`, `guardianEmail`, `amount`, or raw SQL error parameters to `stdout`/`stderr` (only UUIDs `batchId`, `jobId`, `statementId`, status, durationMs).

---

## 4. Expansion Workers (`Phases E, F, H, I, J` — `CURRENTLY IMPLEMENTED`)

> **Safety Gate:** Every destructive retention/cleanup worker defaults to **`DRY_RUN=true`**, validates `target_environment` against bucket/DB naming, and has Decisions `#1–#11` implemented & unit/E2E verified locally.

1. **Invoice Retention Purge & Version Pruning Worker (`Phase E`):**
   - *Version Pruning:* Runs inside `statement-job.processor.ts` **only after** replacement PDF `HeadObject` verification succeeds: updates `currentVersion`, marks superseded prior versions `PURGED` (preserving DB audit/financial snapshots), and deletes superseded S3 objects.
   - *Monthly 3-Month Purge CLI (`npm run worker:invoice-retention-purge` / `.github/workflows/invoice-retention-purge.yml`, `15 21 2 * *`):* Identifies `READY` versions with `generatedAt <= now - 3 calendar months (Asia/Kolkata)`, excludes `GENERATING`/`UPLOADING` versions and `PENDING`/`PROCESSING`/`RETRY` `EmailDeliveryJob` rows, reports unmapped S3 orphans under Manual Review without auto-deleting, deletes verified expired objects via Supabase Storage API, marks `artifactStatus = 'PURGED'`, and prints zero-PII audit summary.
2. **Daily DB & Supabase S3 Storage Usage Monitor (`Phase F` — `storage-usage-monitor.yml`, `37 2 * * *` / `08:07 AM IST`):**
   - Read-only worker (`npm run worker:storage-monitor`) measuring `pg_database_size(current_database())` (`DATABASE_STORAGE_LIMIT_MB=500`) and deduplicated Supabase Storage totals by category (`Public Media`, `Patient Photographs`, `Invoices`, `Other Documents`, `Total`; `OBJECT_STORAGE_LIMIT_MB=1000`), dispatching Resend alerts to `SUPER_ADMIN` with PostgreSQL-persisted cooldown/recovery state (`system_storage_alert_states`, `STORAGE_MONITOR_COOLDOWN_HOURS=24`) and exiting non-zero on outage (never reporting `0 MB`).
3. **Patient Admission Archive & Reconciliation Workers (`Phases H–I`):**
   - Executes **off-VPS** when a patient transitions to `DISCHARGED`: exports patient-scoped `.sql.zst.enc` + encrypted JSON sidecar (`#2–#4`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY`), uploads to private Backblaze B2 (`ADMISSION_ARCHIVE_S3_BUCKET`: `bsf-patient-admission-archive-preprod` / `-prod`), verifies checksum + `patient_archive_index` (`ARCHIVED`), and removes active `patient_admissions` row **only after verification**. Weekly `admission-archive-reconcile.yml` (`0 22 * * 6`, `npm run worker:admission-archive-reconcile`) repairs interrupted `ARCHIVING`/`RESTORE_PENDING` states and runs verified B2-to-DB restore cleanup.
4. **Post-Discharge Finance Retention & Cleanup Worker (`Phase J` — `finance-retention-cleanup.yml`, `45 21 2 * *`):**
   - Monthly CLI (`npm run worker:finance-retention-cleanup`) scanning `PatientFinanceProfile` where `admission_status = 'DISCHARGED'`, `discharge_date >= 3 calendar months ago (IST)`, live calculated balance `= 0` (`advanceInr === 0 && balanceDueInr === 0`), zero `PENDING` transactions, and zero active `InvoiceJob` / `EmailDeliveryJob` rows; exports & encrypts each eligible patient's settled finance ledger to private Backblaze B2 **first** (`#6`), then cleans PostgreSQL ledger rows transactionally while preserving immutable `audit_logs`.
