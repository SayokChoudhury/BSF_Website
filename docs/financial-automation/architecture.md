# Architecture Proposal — Financial Statement Generation, Worker Queue & Automated Email Delivery

**Status:** Milestones 1–10 `CURRENTLY IMPLEMENTED` (Pre-Prod Active); Lifecycle Expansion (`Phases B–J`) `LOCKED` (`#1–#11` Approved `2026-12-22`, Pending Implementation Go-Ahead)  
**Integrates With:** `FinanceModule`, `AdmissionsModule`, `StorageModule`, `MailerModule`, `AuditLogsModule`, `AuthModule`, `apps/backend/admin-ui`

---

## 1. Architectural Principles

1. **VPS Protection (`1 vCPU / 4 GB RAM`, single vCPU):** The Hostinger KVM 1 Production VPS (and Railway Phase 1 host) **never** launches headless Chromium, generates multi-page PDFs for batch runs, or processes bulk outbound email loops.
2. **Off-VPS Execution (`GitHub Actions` Free Linux Runners):** Heavy Playwright/Chromium HTML-to-PDF rendering and sequential batch dispatches run cleanly inside GitHub-hosted Ubuntu runners (`~2 CPU / 7–8 GB RAM`, `CONCURRENCY=1`).
3. **Single Source of Truth in PostgreSQL:** Durable job state (`FOR UPDATE SKIP LOCKED`), financial transaction ledger (`patient_financial_transactions`), statement versions (`patient_statements` / `patient_statement_versions`), guardian verification, and email campaign logs all live in PostgreSQL. No Redis/RabbitMQ is introduced.
4. **Extend Existing NestJS Modules:** All worker logic reuses NestJS DI services (`PrismaService`, `FinanceService`, `StorageModule`, `MailerModule`, `AuditLogsService`) via an isolated CLI worker entrypoint (`apps/backend/src/workers/worker-main.ts` using `NestFactory.createApplicationContext`), **without** starting the Express HTTP server.
5. **Strict RBAC & Privacy Isolation:** Zero changes to `apps/frontend`; all endpoints require authenticated admin session (`AuthGuard`), CSRF validation (`CsrfGuard` on Admin mutations), colon-style RBAC permissions (`finance:*`), or HMAC/secret validation on internal worker hooks. Zero PII written to GitHub Actions stdout or uploaded artifacts.

---

## 2. End-to-End Component & Data Flow

```mermaid
flowchart TB
    Admin["Authorised Admin (/admin Finance Section)"]
    BE["NestJS API (Hostinger KVM 1: 1 vCPU / 4 GB RAM / Railway Pre-Prod)"]
    PG[("Managed PostgreSQL (Supabase Asia / Pre-Prod & Prod)")]
    GHA_Sched["GitHub Actions 1st-of-Month Scheduler (10:30 AM / 12:00 PM IST)"]
    GHA_Work["GitHub Actions Worker Runner (2 vCPU / 8 GB RAM, CONCURRENCY=1)"]
    PW["Playwright Chromium HTML-to-PDF (SF-REP-04 Template)"]
    S3[("Supabase Private S3 Bucket (bsf-*-invoices)")]
    Resend["Existing Resend HTTPS API (Port 443)"]
    Guardian["Verified Guardian Inbox (Gmail / Yahoo / Rediffmail)"]

    Admin -->|"1. Manage Ledger / Verify Guardian / Trigger Statement/Campaign"| BE
    BE -->|"2. Create Idempotent Batch & Jobs / Mint Presigned URL"| PG
    BE -->|"3. Trigger workflow_dispatch (server-side GitHub PAT)"| GHA_Work

    GHA_Sched -->|"1st of month (10:30 AM / 12:00 PM IST): Create prev-month batch & dispatch"| PG
    GHA_Sched -->|"Dispatch worker"| GHA_Work

    GHA_Work -->|"4. Claim job: SELECT ... FOR UPDATE SKIP LOCKED"| PG
    GHA_Work -->|"5. Fetch Admission Photo & Ledger (Decimal-safe)"| PG
    GHA_Work -->|"6. Render SF-REP-04 HTML -> PDF to /tmp, compute SHA-256"| PW
    PW -->|"7. Upload PDF binary directly (Never routes through VPS)"| S3
    GHA_Work -->|"8. HeadObject verify + delete /tmp + mark READY"| PG

    GHA_Work -->|"9. Send to VERIFIED, non-excluded guardians (respecting daily quota)"| Resend
    Resend -->|"10. Encrypted HTTPS Delivery"| Guardian
    Admin -->|"11. Request Download -> 60-300s S3 Presigned URL"| S3
```

---

## 3. Component Boundaries

| Component | Host | Responsibilities | Explicitly Prohibited |
| :--- | :--- | :--- | :--- |
| **`apps/backend` HTTP API** | Hostinger KVM 1 VPS / Railway | Auth/RBAC, Finance ledger CRUD, Guardian verification API, Batch/Campaign creation, GitHub `workflow_dispatch` trigger, Presigned URL minting, Delivery & Audit log queries | Running Chromium PDF renders, writing PDFs to VPS disk, exposing `GITHUB_TOKEN` or S3 keys |
| **`apps/backend/src/workers/`** | GitHub Actions (`ubuntu-latest`) | Standalone NestJS DI application context (`worker-main.ts`): claim `StatementJob` / `EmailDeliveryJob` via `SKIP LOCKED`, compute billing snapshot, render `SF-REP-04` PDF (`CONCURRENCY=1`), SHA-256 checksum, upload to private Supabase S3, `HeadObject` verify, cleanup `/tmp`, execute email sends & reconcile locks | Starting HTTP listener, logging patient names/amounts/emails to console, uploading PDFs as GitHub Artifacts |
| **`apps/backend/admin-ui`** | `/admin` SPA | Financial Records + sub-navigation: Monthly Statements, Invoice Batches, Email Campaigns, Delivery Logs, Guardian Email Verification & Statement Settings | Storing S3 keys, generating authoritative official statements client-side, trusting UI-only permission checks |
| **PostgreSQL** | Managed Asia DB | Ledger, immutable statement snapshots & versions, durable job queue, email campaign/recipient audit snapshots | Keeping transactions open during Playwright or HTTP calls |
| **Supabase S3 Private Bucket** | Asia Storage | Patient-scoped (`Phase E` + `#1`): `invoices/{env}/{YYYY}/{MM}/<PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf` & `discharge-settlement.pdf` *(legacy `{statementId}` keys remain readable until 3-cal-month purge)*; plus private `patient-photos/` (`#5`) | Public-read bucket policy or unexpiring URLs |
| **Backblaze B2 Archive Bucket *(`Phases H–I` `CURRENTLY IMPLEMENTED`)*** | Private B2 (`bsf-patient-admission-archive-*`, `ADMISSION_ARCHIVE_S3_*`) | Store patient-only encrypted discharge admission archives (`.sql.zst.enc` + encrypted JSON sidecar `#4`) and pre-cleanup settled finance exports (`#6`), completely separate from DB backup buckets (`bsf-db-backups-*`) | Deleting active PostgreSQL admission row before upload & SHA-256 verification |

---

## 4. State Transitions

### 4.1 Background Queue Job Lifecycle (`StatementJob` & `EmailDeliveryJob`)
```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING: "Worker claim via FOR UPDATE SKIP LOCKED (set locked_at, lock_expires_at, worker_id)"
    PROCESSING --> COMPLETED: "PDF uploaded & verified / Email accepted"
    PROCESSING --> RETRY: "Transient error & attempt_count < max_attempts (set next_run_at backoff)"
    PROCESSING --> FAILED: "Permanent error or attempt_count >= max_attempts"
    PROCESSING --> RETRY: "Expired lock_expires_at recovered by watchdog"
    RETRY --> PROCESSING: "Next worker run claims when next_run_at <= NOW()"
    FAILED --> PENDING: "Admin explicit Retry Action (audit logged)"
```

### 4.2 Statement Artifact Lifecycle (`PatientStatementVersion`)
```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> GENERATING: "Worker starts snapshot + Playwright"
    GENERATING --> UPLOADING: "Temp PDF -> (Phase D: qpdf Optimise + Validate) -> SHA-256"
    UPLOADING --> READY: "S3 PutObject + HeadObject verified + DB updated + /tmp unlinked"
    GENERATING --> FAILED: "Render/Optimise error -> /tmp unlinked"
    UPLOADING --> FAILED: "S3 error -> retry checks HeadObject first before re-rendering"
    READY --> PURGED: "Phase E: Superseded by v+1 OR >= 3 cal. months (IST) post-generatedAt (DB history retained)"
```

> **Decoupling Note (`Phases B, H, J` — `CURRENTLY IMPLEMENTED`):** Via migration `20261223000000_phase_b_finance_profile_and_archive_schema` (with sync trigger `bsf_sync_admission_to_finance_profile`), `patient_statements`, `patient_financial_transactions`, and `email_delivery_jobs` bind to `patient_finance_profiles.id` (`patient_account_id`), safely allowing automatic B2 discharge archival (`Phase H`) and 3-month settled finance cleanup (`Phase J`) without `ON DELETE RESTRICT` blockers. See [`database-design.md`](./database-design.md) and [`docs/architecturePlan.md` §4.5](../architecturePlan.md).

### 4.3 Email Delivery Lifecycle (`EmailDeliveryJob`)
```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING: "Email worker claims job"
    PROCESSING --> ACCEPTED: "Resend API returned message_id (HTTP 2xx)"
    ACCEPTED --> SENT: "Provider confirmed dispatch / relay"
    SENT --> DELIVERED: "Webhook delivery event received"
    ACCEPTED --> BOUNCED: "Webhook bounce/complaint event"
    SENT --> BOUNCED: "Webhook bounce event"
    PROCESSING --> FAILED: "API error / unverified recipient / quota cap"
    PENDING --> CANCELLED: "Guardian excluded or email unverified before send"
```

---

## 5. Planned Backend & Admin UI Surface (To Be Built Across Milestones 3–9)

### 5.1 RBAC Permission Codes (Aligned with Existing `module:action` Convention)
*(Replacing suggested dot-notation `finance.statements.read` with existing repo colon convention per `apps/backend/prisma/seed.ts`):*
- Existing: `finance:read`, `finance:write`, `finance:export`
- New additive permissions (granted to `SUPER_ADMIN` & `ADMIN` in `seed.ts`):
  - `finance:statements:read`
  - `finance:statements:generate`
  - `finance:statements:download`
  - `finance:statements:regenerate`
  - `finance:email:read`
  - `finance:email:send`
  - `finance:email:resend`
  - `finance:jobs:retry`
  - `finance:settings:manage`
  - `admission:guardian:verify`

### 5.2 Admin UI Navigation (`config/navigation.ts` + `App.tsx`)
Grouped under existing **Patient Finance** workspace area:
- `/admin/finance` — Financial Records & Ledger (`/admissions/:patientName/finance` preserved)
- `/admin/finance/statements` — Monthly Statements, Individual Preview/Download, Discharge Final Settlement
- `/admin/finance/batches` — Invoice Batches & Persistent Queue Jobs (status, lock recovery, retry failed)
- `/admin/finance/campaigns` — Email Campaigns & Recipient Verification / Exclusion Preview
- `/admin/finance/delivery-logs` — Per-Recipient Delivery Statuses & Auditable Resends
- `/admin/finance/settings` — Statement Settings (sender display checks, billing schedule defaults, guardian verification controls)

### 5.3 API Endpoints (`/api/v1/admin/finance/*` + Webhooks)
- **Statements & Batches:**
  - `GET /api/v1/admin/finance/statements` (list/filter patient statements & versions)
  - `POST /api/v1/admin/finance/statements/generate` (manual single-patient monthly/custom/discharge statement job or batch)
  - `POST /api/v1/admin/finance/statements/:id/regenerate` (audited new version `v+1` with reason)
  - `GET /api/v1/admin/finance/statements/:id/preview` (returns rendered `SF-REP-04` HTML / JSON snapshot for Admin UI preview)
  - `GET /api/v1/admin/finance/statements/:id/download-url` (returns short-lived S3 presigned URL `[60–300s]`; audit logged)
  - `GET /api/v1/admin/finance/batches` & `GET /api/v1/admin/finance/batches/:batchId`
  - `POST /api/v1/admin/finance/batches/monthly` (creates idempotent previous-month batch + dispatches GitHub workflow)
  - `POST /api/v1/admin/finance/batches/:batchId/retry-failed` (resets `FAILED` jobs -> `PENDING` + dispatches worker)
- **Discharge Settlement:**
  - `POST /api/v1/admin/admissions/:patientName/discharge-settlement` (idempotent discharge cut-off + settlement statement generation)
- **Guardian Verification (Admin-Verified Only) & Email Campaigns:**
  - `POST /api/v1/admin/admissions/:patientName/guardian-email/verify` (authorised Admin marks verified with documented note; automatic reset on email change)
  - `PATCH /api/v1/admin/admissions/:patientName/guardian-email/preferences` (exclude/include from statement delivery + audit)
  - `POST /api/v1/admin/finance/campaigns`, `GET /api/v1/admin/finance/campaigns`, `POST .../send`, `POST .../retry-failed`, `POST .../deliveries/:deliveryId/resend` (audited explicit resend)
- **Provider Webhooks:**
  - `POST /api/v1/webhooks/email/resend` *(Signature-verified webhook for `DELIVERED` / `BOUNCED`, when enabled on Resend)*
