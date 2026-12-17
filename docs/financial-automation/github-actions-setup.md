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
| `BSF_SUPABASE_S3_ENDPOINT` | Supabase Storage S3 endpoint URL | Region-matched (Mumbai / Singapore) |
| `BSF_SUPABASE_S3_REGION` | Storage S3 region (e.g. `ap-south-1` / `ap-southeast-1`) | Must match project region |
| `BSF_SUPABASE_S3_ACCESS_KEY_ID` | Storage S3 access key | Bucket-scoped where supported |
| `BSF_SUPABASE_S3_SECRET_ACCESS_KEY` | Storage S3 secret key | Stored encrypted in GitHub Secrets |
| `BSF_SUPABASE_INVOICE_BUCKET` | Private invoice bucket (`bsf-preprod-invoices` or `bsf-prod-invoices`) | **Separate** from public `bsf-*-media` buckets! |
| `BSF_SUPABASE_MEDIA_BUCKET` | Existing media bucket (`bsf-preprod-media` / `bsf-prod-media`) | Read-only fetch of Admission patient photo (`patient_photo_key`) |
| `BSF_EMAIL_PROVIDER` | `resend` | Matches existing `MAIL_PROVIDER` |
| `BSF_RESEND_API_KEY` | Existing Resend API key (`re_...`) | Never logged |
| `BSF_MAIL_FROM` | `Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>` | Verified domain identity |
| *(Backend VPS / Railway Env Only)* `GITHUB_ACTIONS_DISPATCH_TOKEN` | Fine-grained PAT scoped strictly to `Actions: Read & Write` on this single repo | **Stored on backend server `.env` ONLY** — used by backend API to trigger `workflow_dispatch` when an Admin clicks "Generate" or "Send". Never exposed to browser! |

*(Optional `BSF_BREVO_API_KEY` is omitted per current Resend-only directive unless later approved by the user.)*

---

## 3. Free-Tier Quota Budget & Exhaustion Behaviour

### 3.1 Estimated Monthly GitHub Actions Usage
- Repository Visibility: **Public** (**unlimited free compute minutes** on standard GitHub-hosted `ubuntu-latest` runners).
- Estimated footprint: Daily scheduler (~15 min/mo) + monthly batch (`~10 min/mo`) = ~25–40 min/mo.

### 3.2 Public Repository Log Security & Approved Non-APAC Processing
- **CRITICAL PUBLIC-REPO RULE:** Because the repository is **Public**, workflow logs are publicly visible! All 4 workflows and `apps/backend/src/workers/*` must log ONLY opaque UUIDs (`batchId`, `jobId`, `statementId`), counts, and sanitized status codes — **zero patient names, guardian emails, INR figures, or raw database errors**. Never upload `/tmp` PDFs as workflow artifacts.
- **Residency Status:** Owner has approved transient non-APAC GitHub-hosted `ubuntu-latest` PDF rendering for both Pre-Production and Production under these zero-log / immediate-`/tmp`-cleanup controls.
