# Phase 0 Discovery Report — Financial Statement Generation, Background Processing & Automated Email Delivery

> **Current production hosting amendment (2026-12-24):** This discovery report records the original Phase 0 baseline and preserves its historical findings. The production VPS target has since been changed from GoDaddy 1 vCPU / 2 GB RAM to **Hostinger KVM 1 (1 vCPU / 4 GB RAM / 50 GB NVMe)**. This does not change the report's off-VPS worker architecture: Playwright/Chromium PDF rendering and bulk email dispatch remain on GitHub Actions; PostgreSQL and object storage remain external.

**Status:** Historical Phase 0 Baseline (`2026-12-15`) — **Milestones 1–10 Subsequently Implemented (`commit f0f0861`); See Section 7 for `2026-12-22` Reconciliation Sync**  
**Target Repository:** `d:\BSF Website` (`BSF Website`)  
**Discovery Date:** 2026-12-15 (Synchronised 2026-12-22)  
**Scope:** Strictly read-only inspection records (Phase 0 baseline preserved; Section 7 synchronises current live implementation vs upcoming `Phases A–L`).

---

## 1. Executive Summary & Answers to Critical Discovery Requirements (A–J)

| ID | Discovery Question | Verified Finding from Checked-Out Repository |
| :--- | :--- | :--- |
| **A** | **Active PostgreSQL provider configured** | Local dev (`apps/backend/.env`) uses local Docker PostgreSQL (`postgres:16-alpine` at `localhost:5432/bsf_db`; `test` uses `bsf_test_db`). `prisma.config.ts` supports `DIRECT_URL || DATABASE_URL` (`@prisma/adapter-pg` with `pg` `max: PG_POOL_MAX`, `connectionTimeoutMillis: 10000`). Cloud pre-prod/prod DB URLs (Supabase Free Asia / Prisma Postgres Free) are documented in `docs/deploymentPlan.md` and `.env.example`, **not stored locally or provisioned in GitHub Actions secrets yet**. |
| **B** | **Different DBs for Pre-Prod and Production?** | **Architecturally Yes (`DEC-04`), not yet provisioned in repo:** Pre-production (`bsf-preprod`) and Production (`bsf-prod`) are strictly isolated projects in Supabase Free Tier (Mumbai `ap-south-1` / Singapore `ap-southeast-1`) or Prisma Postgres (`ap-southeast-1`). Local dev (`bsf_db`) and CI (`bsf_test_db`) are isolated. |
| **C** | **Is Supabase Storage already configured with S3 credentials?** | **Code yes, local `.env` points to RustFS:** `ObjectStorageService` (`apps/backend/src/infrastructure/storage/object-storage.service.ts`) uses `@aws-sdk/client-s3` (`^3.1182.0`) with `forcePathStyle: true` (S3-compatible with RustFS & Supabase S3). Local `.env` targets `http://localhost:9000` (`bsf-media`, `us-east-1`). **Gaps:** `@aws-sdk/s3-request-presigner` is not installed; `ObjectStorageService` hardcodes a single public `STORAGE_BUCKET` with `CacheControl: public, max-age=31536000, immutable`, auto-applies public-read bucket policy in dev, and has no private-bucket upload, `HeadObject` checksum verification, `GetObject`, or presigned download URL methods. |
| **D** | **Does `bsf-preprod-media` already exist and which env uses it?** | **Documented only — cannot verify live cloud bucket from workspace:** `docs/deploymentPlan.md` (§4.2, §5.2) assigns `bsf-preprod-media` to Pre-Production (Phase 1) and `bsf-prod-media` to Production (Phase 2). Because active `.env` uses local RustFS (`bsf-media`), live Supabase/R2 bucket existence must be verified/provisioned by the project owner, and **a dedicated private invoice bucket** (e.g., `bsf-preprod-invoices` / `bsf-prod-invoices`) must be kept separate from public media buckets. |
| **E** | **Does `FinanceModule` already contain patient ledger functionality?** | **Yes (`Step 42B` implemented):** Full CRUD (`GET/POST /api/v1/admin/finance`, `GET/POST /api/v1/admin/admissions/:patientName/finance`, `PATCH/DELETE /api/v1/admin/finance/:id`), summary aggregation (`computeFinanceSummary`), and Excel export (`GET .../finance/export`). **Critical semantics gap found:** Prisma enum has `PAYMENT`, `BILL`, `EXPENSE`, `ADVANCE`, `ADJUSTMENT`, `REFUND`, yet `createFinanceTransactionSchema` only allows `BILL | PAYMENT | REFUND`, and `computeFinanceSummary` does **not** include completed `BILL` or `EXPENSE` in `rawNetDuePaise`, whereas Stitch `SF-REP-04` calculates `Opening + Received - Expenses = Balance`. See [`financial-calculation-rules.md`](./financial-calculation-rules.md). |
| **F** | **Do patient/admission models contain verified guardian email fields?** | **Partially:** Migration `20261215123000_admission_status_photo_guardian_email` added `guardian_email` (`VARCHAR(255)` nullable), `admission_status` (`'Admitted' \| 'Active' \| 'Follow-Up' \| 'Discharged'`), `patient_photo_url`, and `patient_photo_key` to `patient_admissions`. **Critical gap:** There is **no** `guardian_email_verified`, `verified_at`, verification workflow, `guardian_email_excluded` (opt-out), or guardian name snapshot field. |
| **G** | **Does `MailerModule` have working Resend and SMTP adapters?** | **Yes:** `MailerModule` exports `MailerService`, `ResendMailProvider` (`resend@^6.43.0` HTTPS API), and `SmtpMailProvider` (`nodemailer@^10.6.2`, used locally with Mailpit `:1025`). **Gaps:** No `attachments` support on `MailMessage`/providers; no email campaign/delivery log models; no delivery webhook endpoint; **Resend Free Tier enforces a strict `100 emails/day` cap** (which conflicts with `100–200` recipients sent in a single day if Brevo is excluded). |
| **H** | **Can existing Stitch statement template (`SF-REP-04`) be reused?** | **Yes (`code.html` verified):** Located at `docs/ui-mocks/admin/stitch_patient_expense_report_template/code.html` (Line 463 literally states `Form code: SF-REP-04`, A4 portrait `794px × 1123px`, 4-color branded header bar, BSF logo badge, teal Info grid, emerald Received table, blue Expense table, amber Totals & Reconciliation, Authorised footer). Needs replacement of the placeholder Google photo URL with patient photo / BSF fallback, addition of statement number / generation date / conditional Advance & status breakdown, `@page` print headers/footers + page numbering for multi-page HTML-to-PDF via Playwright Chromium off-VPS. |
| **I** | **Does the Admin UI already have financial screens?** | **Yes:** `apps/backend/admin-ui/src/pages/finance/PatientFinancePage.tsx` handles `/admin/finance`, `/admin/finance/search`, `/admin/finance/new`, and `/admin/admissions/:patientName/finance`, gated by `finance:read`, `finance:write`, `finance:export` (colon convention `module:action` in `prisma/seed.ts`). |
| **J** | **Can GitHub Actions access DB & object storage securely?** | **Workflows currently only CI + health keepalive:** `.github/workflows/backend-ci.yml`, `frontend-ci.yml`, `db-keepalive.yml`. No DB/S3 secrets are configured for workers yet. **Two constraints:** (1) Supabase direct DB host is IPv6-only on Free Tier while GitHub runners need IPv4 **Session Pooler (`:5432`)** with `?sslmode=require&uselibpqcompat=true`; (2) GitHub-hosted standard runners (`ubuntu-latest`, 2 vCPU, ~7–8 GB RAM) do **not** guarantee an APAC execution region (**Data Residency decision gate**). |

---

## 2. Existing Architecture & Relevant Modules

### 2.1 Verified Technology Stack (`apps/backend/package.json` & Repo)
- **Monorepo Layout:** `apps/frontend` (Next.js 16 + React 19, Vercel / VPS) and `apps/backend` (NestJS `12.0.1`, TypeScript `6.0.2` ESM `.js` relative imports, bundled React/Vite Admin SPA at `/admin`, Railway / Hostinger KVM 1 (current production target: 1 vCPU / 4 GB RAM / 50 GB NVMe; prior GoDaddy baseline superseded).
- **ORM & DB:** Prisma `7.10.1` (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg@^8.23.1`), `prisma.config.ts` using `process.env.DIRECT_URL?.trim() || env('DATABASE_URL')`.
- **Storage & Image:** `@aws-sdk/client-s3@^3.1182.0`, `sharp@^0.35.6`, `file-type@^22.3.0`.
- **Email:** `resend@^6.43.0`, `nodemailer@^10.6.2`.
- **Validation & Security:** `zod@^4.6.7`, `argon2@^0.45.2`, `helmet@^8.3.0`, `@nestjs/throttler@^6.8.0`, `nestjs-pino@^5.3.2` (with `PII_REDACT_PATHS` in `app.module.ts`), `AuditLogsService` (`SENSITIVE_KEY_FRAGMENTS` recursive redaction, append-only).
- **Testing:** Vitest `4.1.2` (`test/unit/*.spec.ts`, `test/integration/*.e2e-spec.ts`) + Supertest `7.0.0` + Docker Mailpit & RustFS in `backend-ci.yml`.
- **Observability Hook (`AGENTS.md`):** `ObserveModule` present in `app.module.ts` (`OBSERVE_APP_KEY` unlinked locally until user runs `npx @nestjs/observe link`).

### 2.2 Existing Modules Directly Relevant to Financial Automation
- `FinanceModule` (`apps/backend/src/modules/finance/`): `FinanceController`, `FinanceService`, `finance-summary.util.ts`, `finance-xlsx-export.util.ts`, `dto/finance.dto.ts`.
- `AdmissionsModule` (`apps/backend/src/modules/admissions/`): `AdmissionsController`, `AdmissionsService` (stores `patient_admissions` keyed by `patientName`, generates `BSF-PAT-YYYY-NNNN`, uploads EXIF-stripped `640px` WebP patient photo to `admissions/patients/{year}/{uuid}.webp` inside `STORAGE_BUCKET`).
- `StorageModule` (`apps/backend/src/infrastructure/storage/`): Global module wrapping single-bucket `S3Client`.
- `MailerModule` (`apps/backend/src/infrastructure/mailer/`): Global module wrapping `MailConfigService`, `ResendMailProvider`, `SmtpMailProvider`, `MailerService`.
- `AuditLogsModule` (`apps/backend/src/modules/audit-logs/`): Global append-only `audit_logs` table with automatic key redaction (`password`, `token`, `phone`, `mobile`, `address`, `psychiatric`, `medical`, etc.).
- `AuthModule` & Guards (`apps/backend/src/common/guards/`): `AuthGuard` (DB `auth_sessions` HttpOnly cookie), `CsrfGuard` (Origin/Referer + `X-CSRF-Token` double-submit), `RbacPermissionsGuard` (`@RequirePermissions(...)` / `@RequireAnyPermission(...)`).

---

## 3. Existing Database Models (`apps/backend/prisma/schema.prisma`)

5 existing migrations in `apps/backend/prisma/migrations/`:
1. `20261201104055_init_schema`
2. `20261208081748_add_website_page_published_snapshot`
3. `20261208185202_add_step_42b_admissions_finance`
4. `20261215062000_add_finance_refund_type` (`REFUND` enum added)
5. `20261215123000_admission_status_photo_guardian_email` (`admission_status`, `guardian_email`, `patient_photo_url`, `patient_photo_key`)

Relevant Finance & Admission models:
- `patient_admissions`: PK `patient_name VARCHAR(160)`, `patient_id VARCHAR(60) UNIQUE`, `admission_date DATE`, `admission_status VARCHAR(80) NOT NULL DEFAULT 'Admitted'` (`'Admitted' | 'Active' | 'Follow-Up' | 'Discharged'`), `discharge_date DATE?`, `guardian_email VARCHAR(255)?`, `patient_photo_url TEXT?`, `patient_photo_key TEXT?`.
- `patient_financial_transactions`: PK `id UUID`, FK `patient_name -> patient_admissions.patient_name (ON UPDATE CASCADE ON DELETE RESTRICT)`, `transaction_type FinanceTransactionType` (`PAYMENT`, `BILL`, `EXPENSE`, `ADVANCE`, `ADJUSTMENT`, `REFUND`), `category FinanceCategory` (`TREATMENT_FEE`, `MEDICINE`, `DOCTOR_VISIT`, `ROOM_BOARD`, `DIAGNOSTICS`, `ADMISSION_ADVANCE`, `OTHER`), `currency VARCHAR(3)` CHECK `= 'INR'`, `transaction_amount_inr DECIMAL(12,2)` CHECK `> 0`, `transaction_date TIMESTAMPTZ`, `transaction_reason VARCHAR(500)`, `payment_method FinancePaymentMethod?`, `reference_no VARCHAR(100)?`, `status FinanceTransactionStatus` (`PENDING`, `COMPLETED`, `CANCELLED`, `REFUNDED`), `is_settled BOOLEAN`, `settled_at TIMESTAMPTZ?`, `cancelled_or_refunded_at TIMESTAMPTZ?`, `status_note VARCHAR(300)?`.

---

## 4. Existing Finance & Admission API Endpoints & UI Screens

### 4.1 API Endpoints
- `GET /api/v1/admin/admissions/suggestions` (`admission:read` or `finance:read`)
- `GET/POST /api/v1/admin/admissions`, `GET/PATCH /api/v1/admin/admissions/:patientName`, `GET .../export`, `POST/DELETE .../photo`
- `GET /api/v1/admin/finance` (`finance:read`)
- `POST /api/v1/admin/finance` (`finance:write`)
- `PATCH /api/v1/admin/finance/:id` (`finance:write`)
- `DELETE /api/v1/admin/finance/:id` (`finance:write`) — *Note: hard delete exists for mistaken entries; must block or handle carefully once statements reference a freeze/version or ledger audit!*
- `GET /api/v1/admin/admissions/:patientName/finance` (`finance:read`)
- `POST /api/v1/admin/admissions/:patientName/finance` (`finance:write`)
- `GET /api/v1/admin/admissions/:patientName/finance/export` (`finance:export` — streams OpenXML `.xlsx` in memory via `StreamableFile` with `Cache-Control: no-store`)

### 4.2 Admin UI Routing & Permissions
- `AdminLayout.tsx` + `config/navigation.ts`: Workspace sidebar uses `finance` item (`Patient Finance`, `to: '/finance'`, requires `finance:read`).
- `App.tsx`: `/finance`, `/finance/search`, `/finance/new`, and `/admissions/:patientName/finance` all render `<PatientFinancePage />` (2,073 lines).
- **Existing RBAC Convention (`prisma/seed.ts`):** Uses `module:action` strings (`finance:read`, `finance:write`, `finance:export`, `admission:read`, `admission:write`, `admission:export`), NOT dot-notation.

---

## 5. Resolved Phase 0 Decision Gates (Locked 2026-12-15)

All critical business, accounting, security, storage, email, and residency decisions have been **explicitly locked by the project owner** prior to Milestone 3 implementation:

1. **Accounting & Ledger Sign Convention (LOCKED — Option A Unified Wallet Model matching `SF-REP-04`):**
   - Formula: `Closing Balance = Opening + (Completed Payments + Completed Advances + Completed Credit Adjustments) − (All Non-Cancelled Bills + Expenses + Refunds)` using integer **paise (`BigInt`)** / decimal-string parsing (`0` floating-point arithmetic) and `Asia/Kolkata` (`IST`) calendar boundaries. Positive `Closing >= 0` = Remaining Credit/Advance; Negative `Closing < 0` = Outstanding Due.
   - `createFinanceTransactionSchema` will enable all **6** existing Prisma enum types (`BILL`, `PAYMENT`, `EXPENSE`, `ADVANCE`, `ADJUSTMENT`, `REFUND`).
2. **Email Provider Quota vs Volume (`100–200` recipients) (LOCKED — Resend-Only + Automatic Daily Rollover):**
   - Keep strictly the existing **Resend Free Tier** (`MAIL_PROVIDER=resend`, zero Brevo, `$0`, no card). Enforce **`RESEND_DAILY_SEND_LIMIT = 90`** (leaving `10/day` headroom for admin resets & enquiry alerts) so recipients #91+ defer cleanly via `RETRY` to the next UTC day (`00:05 UTC`) via daily scheduler reconciliation.
3. **Ad-Hoc Finance Downloads vs Archived Statements (LOCKED — Hybrid Model):**
   - Official **Monthly Cron Statements** & **Final Discharge Settlements** execute off-VPS on GitHub Actions (`Playwright` HTML-to-PDF reusing `SF-REP-04`, `CONCURRENCY=1`), archive versioned PDFs into strictly private Supabase S3 (`bsf-preprod-invoices` / `bsf-prod-invoices`), and serve Admin downloads via `60–300s` presigned URLs.
   - Ad-hoc Admin Finance views (**Custom Period**, **Overall**, **Current Month**, **Previous Month**) stay unstored via instant `SF-REP-04` HTML Preview & browser Save-as-PDF (`window.print()`), using zero VPS PDF rendering RAM and zero extra S3 storage.
4. **Guardian Email Verification Workflow (LOCKED — Admin Manual Verification Only):**
   - Require `guardian_email_verified = TRUE` via authorised Admin manual verification (`admission:guardian:verify` + documented verification note/audit log; automatic reset if `guardian_email` changes). **Zero public self-verification tokens or endpoints** are needed.
5. **Email Payload Content (LOCKED — Direct `< 5 MB` PDF Attachment):**
   - Monthly emails attach the `< 5 MB` PDF statement directly via Resend (`attachments`) so guardians can open and retain statements offline inside Gmail/Rediffmail/Yahoo without link expiry, while Private S3 stores the immutable archive for Admin presigned downloads. Email subjects/bodies remain strictly free of clinical details and ledger figures.
6. **GitHub Actions Residency & Public Repo Logistics (LOCKED — Approved + Public-Repo Strict Zero-PII Logs):**
   - GitHub repository is **Public** (**unlimited** free Linux runner minutes). Owner approved transient non-APAC GitHub-hosted `ubuntu-latest` processing for Pre-Prod and Production **with strict zero-PII stdout/stderr logs** (essential because public repo workflow logs are visible to anyone), zero GitHub Artifacts, and immediate `/tmp` deletion.
7. **Sender Identity & Live Pre-Prod Region (LOCKED — Verified Custom Domain + `ap-northeast-1`):**
   - `MAIL_FROM`: Verified custom domain identity (`Bolpur Shanti Foundation <accounts@YOUR_DOMAIN>` / `notifications@YOUR_DOMAIN`; local Mailpit/`onboarding@resend.dev` in dev prior to DNS).
   - Pre-Production Supabase project is hosted in **`ap-northeast-1`** (Tokyo); `bsf-preprod-media` & private `bsf-preprod-invoices` buckets will be provisioned there cleanly during Milestone 11 (Production later uses separate Asia Supabase project + `bsf-prod-invoices`).

---

## 6. Potential Migration Risks

1. **Destructive Transaction Edits/Deletes After Statement Issuance:** Currently `DELETE /api/v1/admin/finance/:id` hard-deletes rows. Once a `PatientStatementVersion` is issued, mutating or deleting historical transactions in a finalized period without audit/version tracking would break reconciliation. Solution: freeze/flag finalized period warnings and require explicit **Regenerate Version** (`version + 1`) + adjustment notes.
2. **Existing Migration History (`prisma.config.ts`):** All historical migrations were squashed into `20261222000000_init_schema` (`f0f0861`), already applied to Pre-Prod (`bsf-preprod`). Future `Phases B–J` changes MUST use additive expand-and-contract migrations tested on `bsf_test_db` first.
3. **Float Rounding Drift:** Migrating `toPaise()` in `finance-summary.util.ts` from `Number(...) * 100` to exact decimal-string parsing eliminates IEEE-754 rounding errors cleanly without breaking existing integer-paise results.
4. **Renaming/Updating `patient_admissions.patient_name` PK (`ON DELETE RESTRICT` Blocker):** Foreign keys referencing `patient_admissions(patient_name)` enforce `ON UPDATE CASCADE ON DELETE RESTRICT`, blocking direct row deletion upon discharge archival (`Phase B/H` solves this via `PatientFinanceProfile` decoupling).

---

## 7. Post-Implementation Reconciliation Sync (`2026-12-22` — `Phases B–J` Complete)

Subsequent to the `2026-12-15` discovery snapshot and `f0f0861` baseline above, **Expansion `Phases B–J`** were implemented and verified locally (`26/26` backend E2E files, `36/36` backend unit files):
1. **Database & Migrations:** Additive expansion migrations `20261223000000_phase_b_finance_profile_and_archive_schema`, `20261224000000_previous_treatment_periods`, and `20261225000000_patient_name_case_insensitive_guard` build atop `20261222000000_init_schema`, introducing `patient_finance_profiles`, `admission_episodes`, `patient_archive_index` (non-unique `archive_key`), `system_storage_alert_states`, `StatementArtifactStatus.PURGED`, `patient_admissions.previous_treatment_periods JSONB`, case-insensitive unique `patient_name` indexes, strict `patient_id` lookup in `bsf_sync_admission_to_finance_profile`, and `33` RBAC permissions (`admission:archive:read`, `admission:archive:restore`). Existing `patient_mobile_number` and `guardian_phone_number` columns remain intact per `#11`.
2. **Transactions & `/admin/finance/overview` (`Phase C` Complete):** `createFinanceTransactionSchema` retains disabled direct `EXPENSE` creation while preserving `EXPENSE` in Prisma enum/calculators; `/admin/finance/overview` filters strictly to `Outstanding Dues > 0` across active & discharged profiles (backed by `patient_finance_profiles`) with `SUPER_ADMIN` + `ADMIN` (`#10`) trigger access and 5-minute duplicate-send cooldown.
3. **Private Storage Boundary & PDF Optimisation (`Phases D–E` Complete):** `AdmissionsService.uploadPatientPhoto` writes strictly to private `STORAGE_INVOICE_BUCKET` (`patient-photos/` prefix, `#5`) served via RBAC proxy (`migrate:patient-photos` backfills legacy keys); off-VPS Playwright applies `qpdf` non-rasterised optimisation + validation (`Phase D`), writes patient-scoped sibling keys (`monthly-statement.pdf` / `discharge-settlement.pdf`, `#1`), and `invoice-retention-purge.yml` enforces `3-calendar-month` IST expiry (`PURGED`).
4. **Monitoring, Retention & B2 Admission Archives (`Phases F–J` Complete):** `storage-usage-monitor.yml` (`37 2 * * *`), `db-backup.yml` (`5 daily + 1 monthly` = `6` max), B2 encrypted admission archiving (`ADMISSION_ARCHIVE_S3_*`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY`) + `/admin/admissions/archives` sidecar viewer/restore, `admission-archive-reconcile.yml`, and `finance-retention-cleanup.yml` (`#6` B2 export-first) are implemented (`DRY_RUN=true` default).
