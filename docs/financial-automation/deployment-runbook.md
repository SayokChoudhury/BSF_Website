# Deployment & Operations Runbook (Pre-Production & Production Preparation)

> [!CAUTION]
> **Production Freeze Guard:** Never push directly to production, apply production database migrations, modify production secrets, send real patient statements, or run real guardian campaigns without explicit owner authorization.

---

## 1. Environment Matrix (Strictly Isolated)

| Layer | Local Dev | Pre-Production (Phase 1) | Production (Phase 2) |
| :--- | :--- | :--- | :--- |
| **Frontend** | Next.js `:3000` | Vercel Free | Hostinger KVM 1 `1 vCPU / 4 GB` VPS (PM2 + Nginx) |
| **Backend API** | NestJS `:4000` | Railway Free | Hostinger KVM 1 `1 vCPU / 4 GB` VPS (PM2 + Nginx) |
| **Database** | Docker Postgres (`bsf_db`) | Supabase Free Tier (`ap-northeast-1`, `bsf-preprod`) | Separate Free Asia DB (`bsf-prod`, `ap-south-1`/`ap-southeast-1`) |
| **Media Bucket** | RustFS `bsf-media` | `bsf-preprod-media` (`ap-northeast-1`, Milestone 11) | `bsf-prod-media` (Public CDN media + photos) |
| **Invoice Bucket (NEW)** | RustFS `bsf-invoices` *(private)* | **`bsf-preprod-invoices` (`ap-northeast-1`, STRICTLY PRIVATE)** | **`bsf-prod-invoices` (STRICTLY PRIVATE)** |
| **Background PDF/Email Worker** | Local CLI (`tsx src/workers/worker-main.ts`) | GitHub Actions (`preprod` Environment, public repo unlimited min) | GitHub Actions (`production` Environment — gated) |
| **Email Transport** | Docker Mailpit (`:1025`) | Existing **Resend Free Tier** (`re_...` pre-prod key) | Existing **Resend Free Tier** (verified custom domain) |

---

## 2. Step-by-Step Setup Checklists

### 2.1 Private Invoice Bucket Setup in Supabase Storage (No Credit Card)
1. Open your **Supabase Project** (Pre-Prod **`ap-northeast-1`**) -> **Storage** -> **New bucket**.
2. Name: `bsf-preprod-invoices` (Pre-Prod) or `bsf-prod-invoices` (Prod, kept in separate Supabase project!).
3. Ensure **Public bucket** is turned **OFF (Private)**. Keep RLS strict (`service_role` / S3 keys only; zero anonymous policies).
4. Record the Supabase Storage S3 Endpoint, Region (**`ap-northeast-1`** for Pre-Prod; region-matched for Prod), Access Key ID, and Secret Access Key safely.

### 2.2 Pre-Production Database Migration Checklist (`Phase 9` Protocol)
1. Confirm `DIRECT_URL` points to Pre-Production IPv4 Session Pooler (`:5432`, `?sslmode=require&uselibpqcompat=true`) — verify NOT production!
2. Take a fresh Step 63 encrypted `pg_dump` backup first.
3. Inspect the generated Prisma migration SQL cleanly (verify additive tables, FKs, `ON UPDATE CASCADE`, and partial unique indexes).
4. Validate migration & rollback cleanly against local disposable `bsf_test_db`.
5. Run `npx --no-install prisma migrate deploy` and `npx --no-install prisma db seed` (to seed new RBAC permissions idempotently onto `SUPER_ADMIN` and `ADMIN`).
6. Verify `/admin/finance/statements` loads cleanly in Pre-Production Admin UI.

### 2.3 GitHub Environments & Secrets Configuration (`CURRENTLY IMPLEMENTED`)
Create two GitHub Environments under **Settings -> Environments**: `preprod` and `production` (enable **Required reviewers** on `production`!). Never store real values in docs; populate:
- **Implemented (`Phases B–J` — `Phase K` Pre-Prod Verification & `Phase L` Prod Rollout Remaining):**
  - *Environment Secrets (`preprod` / `production`):* `BSF_DATABASE_URL`, `BSF_SUPABASE_S3_ENDPOINT`, `BSF_SUPABASE_S3_REGION`, `BSF_SUPABASE_S3_ACCESS_KEY_ID`, `BSF_SUPABASE_S3_SECRET_ACCESS_KEY`, `BSF_SUPABASE_INVOICE_BUCKET` (`bsf-preprod-invoices` / `bsf-prod-invoices`), `BSF_SUPABASE_MEDIA_BUCKET` (`bsf-preprod-media` / `bsf-prod-media`), `BSF_EMAIL_PROVIDER=resend`, `BSF_RESEND_API_KEY`, `BSF_MAIL_FROM`.
  - *Environment Secrets — B2 Archives (`preprod` / `production`):* `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET` (`bsf-patient-admission-archive-preprod` / `-prod`), `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY`.
  - *Environment Variables (`preprod` / `production`):* `RESEND_DAILY_SEND_LIMIT` (`90`), `DATABASE_STORAGE_LIMIT_MB` (`500`), `OBJECT_STORAGE_LIMIT_MB` (`1000`), `STORAGE_MONITOR_COOLDOWN_HOURS` (`24`), `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default; `72`/`84` if 6–7 yr statutory retention required), `FINANCE_CLEANUP_DRY_RUN` (`true` default for scheduled `finance-retention-cleanup.yml` runs).
  - *Repository Secrets & Variables (`db-keepalive.yml`, `db-backup.yml`, `db-restore-drill.yml`, scheduler routing):* `BACKEND_HEALTH_URL`, `BSF_ACTIVE_TARGET_ENVIRONMENT` (`preprod` / `production`), `BACKUP_DATABASE_URL`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `BACKUP_KEY_PREFIX` (`backups/postgres`), `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1` (`5 daily + 1 monthly`, max `6` snapshots).

And on **Backend VPS / Railway `.env`**:
- `DIRECT_URL` *(optional — required if `DATABASE_URL` uses a transaction/pooled URL)*, `STORAGE_INVOICE_BUCKET`, `STORAGE_INVOICE_PRESIGN_TTL_SECONDS` (`180` default, valid `60–300`), `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY`, `GITHUB_ACTIONS_DISPATCH_TOKEN` *(fine-grained PAT: single repo, Actions read/write only)*, `GITHUB_REPOSITORY_OWNER`, `GITHUB_REPOSITORY_NAME`, `GITHUB_WORKFLOW_REF` (`master`), `GITHUB_TARGET_ENVIRONMENT` (`preprod` / `production`), `GITHUB_STATEMENT_WORKFLOW_FILE=financial-statement-worker.yml`, `GITHUB_EMAIL_WORKFLOW_FILE=financial-email-worker.yml`, `RESEND_DAILY_SEND_LIMIT=90`, `RESEND_WEBHOOK_SECRET` *(optional)*, `MAIL_REPLY_TO` *(optional)*.
- *(Note: `AdmissionArchiveStorageService` also checks `BSF_ACTIVE_TARGET_ENVIRONMENT` if set on the backend host, falling back to checking `-prod` in `ADMISSION_ARCHIVE_S3_BUCKET`.)*

---

## 3. Free-Tier Consumption & Suspension Monitoring
- **Daily Automated Monitor (`Phase F` — `CURRENTLY IMPLEMENTED`):** `storage-usage-monitor.yml` (`37 2 * * *` / `08:07 AM IST`) alerts `SUPER_ADMIN` automatically if PostgreSQL reaches `70/80/90%` of `DATABASE_STORAGE_LIMIT_MB` (`500 MB`) or deduplicated S3 reaches `60/70/80%` of `OBJECT_STORAGE_LIMIT_MB` (`1000 MB`).
- **Monthly Manual Review Check (1st–3rd of Month):**
  - Check **GitHub Actions** runs & **Resend Dashboard -> Usage & Logs** (`< 100/day`, `< 3,000/month`).
  - Check **Supabase Dashboard -> Database & Storage** (`< 500 MB` DB, `< 1 GB` S3) & **Backblaze B2** (`<= 6` backup snapshots under `5/0/1` retention).
  - Check **Admin Portal -> `/admin/finance/batches` & `/admin/finance/delivery-logs`**: confirm `COMPLETED` batches and retry any `FAILED` deliveries cleanly.

---

## 4. Rollout & Rollback Safeguards (`Phases B–L`)
1. **Expand-and-Contract DB Rule (`20261223000000_phase_b_finance_profile_and_archive_schema`, `20261224000000_previous_treatment_periods`, `20261225000000_patient_name_case_insensitive_guard`):** Run encrypted Pre-Prod backup before migration -> run `npx --no-install prisma migrate deploy` (creates `patient_finance_profiles`, `admission_episodes`, `patient_archive_index`, `system_storage_alert_states`, `PURGED`, `previous_treatment_periods JSONB`, case-insensitive unique `patient_name` indexes, strict `patient_id` trigger lookup, and non-unique `archive_key` index while keeping `patient_mobile_number` / `guardian_phone_number` intact per `#11`) -> run `npm run migrate:patient-photos` -> run `npx --no-install prisma db seed` (only if not yet seeded) -> deploy backend + Admin UI.
2. **Storage Key Migration Rollback:** Legacy `{statementId}` S3 objects remain readable alongside `<PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf` (`Phase E`) because presigned URLs read DB `storageKey` verbatim.
3. **`DRY_RUN=true` Gate:** Always execute `invoice-retention-purge.yml`, `finance-retention-cleanup.yml`, and `admission-archive-reconcile.yml` with `DRY_RUN=true` and verify `target_environment` (`preprod` vs `production`) before enabling live cleanup.
4. **Archive & Backup Recovery:** If admission restore or schema migration fails cleanly, PostgreSQL keeps un-archived rows untouched and B2 retains `.sql.zst.enc` / `.dump.enc` intact until explicit verified restoration completes.
