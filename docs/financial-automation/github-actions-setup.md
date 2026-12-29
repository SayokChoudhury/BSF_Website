# GitHub Actions Workflows, Scheduler & Free-Tier Setup Guide

> [!IMPORTANT]
> **Free-Tier & No-Credit-Card Rules:** GitHub-hosted standard Ubuntu runners (`ubuntu-latest`, `2 vCPU`, `~7–8 GB RAM`, `14 GB SSD`) are unlimited on public repositories and include **`2,000 free compute minutes/month`** on GitHub Free private repositories. Never enable paid runner minutes or larger runners.

---

## 1. Workflow Architecture (Monthly 1st-of-Month IST Schedulers)

Scheduled financial workflows run in `UTC` aligned to **`Asia/Kolkata` (IST, UTC+05:30)** on the **1st day of every month**, backed by PostgreSQL idempotency (`MONTHLY:YYYY-MM`) and manual `workflow_dispatch` / Admin Portal fallback:

| Workflow File | Trigger | Purpose |
| :--- | :--- | :--- |
| `.github/workflows/financial-statement-scheduler.yml` | Monthly cron (`0 5 1 * *` UTC = **`10:30 AM IST on the 1st of every month`**) + `workflow_dispatch` | Evaluates current IST date (`Asia/Kolkata`). Checks if the preceding calendar month's batch (`MONTHLY:YYYY-MM`) exists. If due & missing, creates the idempotent batch and triggers `financial-statement-worker.yml`. |
| `.github/workflows/financial-statement-worker.yml` | `workflow_dispatch` (from scheduler or Admin Portal backend API) | Installs Playwright Chromium (cached cleanly), claims `PENDING`/`RETRY` `InvoiceJob` rows (`CONCURRENCY=1`), generates `SF-REP-04` PDFs to `/tmp`, computes SHA-256, uploads directly to private Supabase S3, verifies `HeadObject`, updates PostgreSQL, cleans `/tmp`, and triggers `financial-email-worker.yml` when ready (if auto-send enabled). |
| `.github/workflows/financial-email-scheduler.yml` | Monthly cron (`30 6 1 * *` UTC = **`12:00 PM IST on the 1st of every month`**) + `workflow_dispatch` | Checks for `READY` statements from due campaigns whose `EmailDeliveryJob` rows are `PENDING`/`RETRY` and dispatches `financial-email-worker.yml` (also manually re-dispatchable via Admin Portal or `workflow_dispatch` for any quota-deferred overflow). |
| `.github/workflows/financial-email-worker.yml` | `workflow_dispatch` | Claims `EmailDeliveryJob` rows sequentially (`CONCURRENCY=1`), validates verified + non-excluded guardian status, sends via existing **Resend HTTPS API** (`ResendMailProvider`), records `provider_message_id` (`ACCEPTED`), and handles daily quota / exponential backoff retries safely. |

---

## 2. Minimal GitHub Repository Permissions & Secrets

- Workflow `permissions:` block restricted strictly to **`contents: read`** (and `actions: write` ONLY inside the scheduler workflow when invoking `gh workflow run` / workflow-dispatch API on sibling worker workflows).
- Zero secrets committed to git; configure via **Repository Settings -> Secrets and variables -> Actions** (using separated `preprod` and `production` **GitHub Environments** so Pre-Prod & Prod never share DB/S3/Resend keys!):

| Secret Name | Usage | Target Notes |
| :--- | :--- | :--- |
| `BSF_DATABASE_URL` | PostgreSQL connection string for worker & scheduler | Use **IPv4 Session Pooler (`:5432`)** (`?sslmode=require&uselibpqcompat=true`) for Supabase Free Tier because GitHub runners are IPv4-only! |
| `BSF_SUPABASE_S3_ENDPOINT` | Supabase Storage S3 endpoint URL (`https://<ref>.storage.supabase.co/storage/v1/s3`) | `ap-northeast-1` (Pre-Prod) / `eu-west-3` (Prod) |
| `BSF_SUPABASE_S3_REGION` | Storage S3 region (`ap-northeast-1` for Pre-Prod, `eu-west-3` for Prod) | Must match project region |
| `BSF_SUPABASE_S3_ACCESS_KEY_ID` | Storage S3 access key | Bucket-scoped where supported |
| `BSF_SUPABASE_S3_SECRET_ACCESS_KEY` | Storage S3 secret key | Stored encrypted in GitHub Secrets |
| `BSF_SUPABASE_INVOICE_BUCKET` | Private invoice bucket (`bsf-preprod-invoices` or `bsf-prod-invoices`) | **Separate** from public `bsf-*-media` buckets! |
| `BSF_SUPABASE_MEDIA_BUCKET` | Existing media bucket (`bsf-preprod-media` / `bsf-prod-media`) | Read-only fetch of Admission patient photo (`patient_photo_key`) |
| `BSF_EMAIL_PROVIDER` | `resend` | Matches existing `MAIL_PROVIDER` |
| `BSF_RESEND_API_KEY` | Existing Resend API key (`re_...`) | Never logged |
| `BSF_MAIL_FROM` | `Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>` | Verified domain identity (`onboarding@resend.dev` in Pre-Prod) |
| `BSF_MAIL_REPLY_TO` *(Optional Secret or Variable)* | Foundation reply-to inbox (e.g. `office@YOUR_VERIFIED_DOMAIN`) | Wired into `financial-email-worker.yml`; omitted cleanly if unset |
| *(Environment Variable)* `RESEND_DAILY_SEND_LIMIT` | `90` (default) | Mapped to `BSF_RESEND_DAILY_SEND_LIMIT` inside `financial-email-worker.yml` |
| *(Environment Variable)* `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` | `24` (default; `72`/`84` for statutory retention) | Controls B2 `finance-ledger.json.enc` purge age in `finance-retention-cleanup.yml` |
| *(Environment Variable)* `FINANCE_CLEANUP_DRY_RUN` | `true` (default on schedule) | Set `false` only after Phase K Pre-Prod QA sign-off to allow scheduled live finance archiving & cleanup |
| *(Repository Variable)* `BSF_ACTIVE_TARGET_ENVIRONMENT` | `preprod` or `production` | Routes scheduled crons (also checked by backend `AdmissionArchiveStorageService` if set) |
| *(Repository Secret/Variable)* `BACKEND_HEALTH_URL` | `https://<backend-domain>/api/v1/health` | Used by `db-keepalive.yml` (12h poller) |
| *(Backend VPS / Railway Env Only)* `GITHUB_ACTIONS_DISPATCH_TOKEN` (+ `GITHUB_REPOSITORY_OWNER`, `GITHUB_REPOSITORY_NAME`, `GITHUB_WORKFLOW_REF`, `GITHUB_TARGET_ENVIRONMENT`, `RESEND_WEBHOOK_SECRET`, `MAIL_REPLY_TO`) | Fine-grained PAT scoped strictly to `Actions: Read & Write` on this single repo | **Stored on backend server `.env` ONLY** — used by backend API to trigger `workflow_dispatch` when an Admin clicks "Generate" or "Send". Never exposed to browser! |

*(Optional worker CLI overrides with safe defaults — no GitHub secret needed unless overriding: `WORKER_LOCK_TTL_MINUTES=5`, `WORKER_MAX_JOBS_PER_RUN=500`, `BSF_RESEND_DAILY_SEND_LIMIT=90`, `STORAGE_MEDIA_BUCKET`, `DRY_RUN=true`, and `PG_DUMP_BIN`/`PG_RESTORE_BIN`.)*

*(Optional `BSF_BREVO_API_KEY` is omitted per current Resend-only directive unless later approved by the user.)*

---

## 3. Free-Tier Quota Budget & Exhaustion Behaviour

### 3.1 Estimated Monthly GitHub Actions Usage
- Repository Visibility: **Public** (**unlimited free compute minutes** on standard GitHub-hosted `ubuntu-latest` runners; `2,000 free min/month` rule only applies to private repos).
- Estimated footprint across existing + planned workflows: keepalive (~10 min/mo) + nightly backups & drills (~30 min/mo) + monthly statements/emails (~20 min/mo) + planned daily monitoring & monthly purge/cleanup (~35 min/mo) ≈ ~95 min/mo.

### 3.2 Public Repository Log Security & Approved Non-APAC Processing
- **CRITICAL PUBLIC-REPO RULE:** Because the repository is **Public**, workflow logs are publicly visible! All existing and planned workflows and `apps/backend/src/workers/*` must log ONLY opaque UUIDs (`batchId`, `jobId`, `statementId`, aggregate counts, MB totals), never patient names, guardian emails, INR figures, or raw DB errors. Never upload `/tmp` PDFs or archives as workflow artifacts.
- **Residency Status:** Owner has approved transient non-APAC GitHub-hosted `ubuntu-latest` processing for Pre-Production and Production under these zero-log / immediate-`/tmp`-cleanup controls.

---

## 4. Scheduled Monitoring, Retention & Archive Workflows (`Phases E–J` — `CURRENTLY IMPLEMENTED`)

> **Environment Guard Rule:** Every workflow below inspects `target_environment` (`preprod` vs `production`), verifies the target Supabase/B2 bucket suffix matches, and defaults destructive runs to **`DRY_RUN=true`** (`Phase K` Pre-Prod QA & `Phase L` Prod gating).

| Workflow | Trigger / Schedule (IST) | Concurrency & Failure Mode | Configured Secrets / Variables (`preprod` & `production` Environments) |
| :--- | :--- | :--- | :--- |
| **`storage-usage-monitor.yml`** *(Phase F)* | Daily **`37 2 * * *`** (`08:07 AM IST`, note GitHub cron jitter possible) + `workflow_dispatch` | Read-only (`10m` timeout, `worker:storage-monitor`); fails non-zero on DB/S3 errors (never reports `0 MB`); Resend alert w/ DB cooldown | Existing `BSF_*` + `DATABASE_STORAGE_LIMIT_MB` (`500`), `OBJECT_STORAGE_LIMIT_MB` (`1000`), `STORAGE_MONITOR_COOLDOWN_HOURS` (`24`) |
| **`invoice-retention-purge.yml`** *(Phase E)* | Monthly **`15 21 2 * *`** (`02:45 AM IST`, 3rd of month) + `workflow_dispatch` (`dry_run`) | `DRY_RUN=true` default (`worker:invoice-retention-purge`); deletes PDFs `>= 3 cal. months` post-`generatedAt` via Storage API only; sets `PURGED` | Existing `BSF_*` (`BSF_SUPABASE_INVOICE_BUCKET`) + `DRY_RUN` |
| **`finance-retention-cleanup.yml`** *(Phase J)* | Monthly **`45 21 2 * *`** (`03:15 AM IST`, 3rd of month) + `workflow_dispatch` (`dry_run`) | `DRY_RUN=true` default (`FINANCE_CLEANUP_DRY_RUN` for schedule; `worker:finance-retention-cleanup`); merges into **1** encrypted B2 `finance-ledger.json.enc` per patient first (`#6`), skips active `PENDING`/`RETRY`/`PROCESSING` jobs, cleans `DISCHARGED` >= 3 mo settled rows (`audit_logs` kept), and purges B2 finance archives older than `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default) | Existing `BSF_*` + `ADMISSION_ARCHIVE_S3_*` + `ADMISSION_ARCHIVE_ENCRYPTION_KEY` + `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` + `FINANCE_CLEANUP_DRY_RUN` + `DRY_RUN` |
| **`admission-archive-reconcile.yml`** *(Phase H)* | Weekly **`0 22 * * 6`** (`03:30 AM IST` Sunday) + `workflow_dispatch` (`dry_run`) | Serialised (`max-parallel: 1`, `worker:admission-archive-reconcile`); SHA-256 verification mandatory before deleting active `patient_admissions` row | Existing `BSF_*` + `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET` (`bsf-patient-admission-archive-*`), `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY` |
| **`db-backup.yml`** *(Phase G Updated)* | Daily `30 20 * * *` (`02:00 AM IST`) | GFS configured at **5 daily + 1 monthly snapshot (`6` objects max)** + paired `.meta.json` cleanup (`#8`) | Repository secrets `BACKUP_*` + `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1` |


---

## Hardening Addendum (2026-12-25)

- **Archive Reconcile (`admission-archive-reconcile.yml`):** Now forwards `DIRECT_URL` and optional `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` (must be session-capable `:5432`, never `:6543`). Shares advisory lock `(20261224, 1)` per patient with the API/scheduler. Fails loudly if `BSF_DATABASE_URL` is missing unless `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=true`.
- **Database Backup & Restore Drill (`db-backup.yml`, `db-restore-drill.yml`):** Added `target_environment` (`preprod` / `production`) GitHub Environment routing and fail-loud secret checks so missed backups/drills never appear green.
- **Synthetic Archive Recovery Drill (`archive-recovery-drill.yml`):** Monthly synthetic-only drill verifying archive crypto, checksum tampering detection, decompression cap, finance archive merge, bucket isolation, and lock codec with zero real patient data.
- **PDF & Email Workers:** Lease-renewal heartbeats + `worker_id` ownership fencing added; unrelated PDF/email workflows are **not** blocked by the admission archive advisory lock.
