# Security, Privacy & Data Protection Controls

This system processes sensitive patient financial ledgers, guardian contact details, and private PDF statements under India's **Digital Personal Data Protection (DPDP)** principles and Bolpur Shanti Foundation's ethical guardrails.

---

## 1. Mandatory 15-Point Security Controls Matrix

| # | Control Area | Implementation Specification |
| :--- | :--- | :--- |
| 1 | **Private Object Storage** | All statement PDFs are uploaded strictly to dedicated **private** buckets (`bsf-preprod-invoices` / `bsf-prod-invoices`) with `Public Access` disabled (`no PutBucketPolicy public-read`, `Cache-Control: private, no-store`). |
| 2 | **Short-Lived Signed URLs** | Admins downloading a stored statement receive a backend-minted S3 presigned URL (`@aws-sdk/s3-request-presigner`, TTL `60–300 seconds`, `ResponseContentDisposition: attachment`) after `AuthGuard` + `RbacPermissionsGuard('finance:statements:download')` verification. |
| 3 | **Strict Backend RBAC** | Every controller route enforces `AuthGuard`, `CsrfGuard` (for cookie mutations), and granular `RbacPermissionsGuard` (`finance:statements:*`, `finance:email:*`, `finance:jobs:retry`, `finance:settings:manage`, `admission:guardian:verify`). UI gating is purely advisory. |
| 4 | **Database Access Restrictions** | SSL/TLS required (`?sslmode=require`) for all remote Supabase/Prisma Postgres connections; minimal DB pool (`PG_POOL_MAX=3` in worker, `5` on VPS); parameterized Prisma queries only (except vetted fixed `SKIP LOCKED` SQL with bound `$1`). |
| 5 | **PII-Redacted Logs** | `PII_REDACT_PATHS` in `app.module.ts` + `SENSITIVE_KEY_FRAGMENTS` in `AuditLogsService` extended with `guardianEmail`, `recipientEmail`, `snapshotPayloadJson`, `statementHtml`, `signedUrl`, `presignedUrl`. Worker logs ONLY opaque UUIDs (`batchId`, `jobId`, `statementId`), counts, and sanitized error codes — **zero patient names, amounts, or emails in GitHub logs**. |
| 6 | **Secret Management** | `BSF_*` secrets stored solely in GitHub Environments; `GITHUB_ACTIONS_DISPATCH_TOKEN` lives strictly on backend `.env` (never returned to `/admin` SPA). |
| 7 | **Input Validation** | Strict Zod schemas on every DTO (`YYYY-MM` format, valid date ranges, positive `regenerationReason`, `limit <= 100`, integer paise bounds). |
| 8 | **File Integrity Checks** | Worker computes `SHA-256` digest before S3 `PutObject`, stores digest + byte size in PostgreSQL, verifies existence & byte length via `HeadObjectCommand`, and fails cleanly on mismatch. |
| 9 | **PDF Generation Isolation** | Headless Chromium executes ONLY inside ephemeral single-use GitHub Actions containers (`CONCURRENCY=1`, JavaScript disabled cleanly in `page.setContent` / zero external untrusted script execution, all patient strings HTML-escaped against SSRF/XSS inside Chromium!). |
| 10 | **Secure Email Delivery** | Emails travel via Resend HTTPS TLS (`443`), exclude clinical details from subjects/bodies, validate verified + non-excluded guardian status at dispatch time, and reject sending to unverified addresses. |
| 11 | **Idempotent Processing** | Deterministic `idempotency_key` unique columns + PostgreSQL partial unique indexes prevent double billing, double settlements, double uploads, or double initial emails. |
| 12 | **Audit Logging** | Append-only `AuditLogsService` records all manual statement generations, regenerations, downloads, discharge settlements, batch triggers, failed job retries, guardian verifications/exclusions, campaign creations, dispatches, and resends. |
| 13 | **Rate Limiting** | `@Throttle` strict limits on batch trigger, regeneration, verification email request, public confirmation endpoint, and manual campaign dispatch endpoints (`5–10 req/min`). |
| 14 | **Duplicate Campaign Prevention** | Unique `CAMPAIGN:MONTHLY:YYYY-MM` + Admin confirmation gate + partial unique email constraint per statement version (`reissue_existing` + explicit `Send Again` resends create audited new sequences). |
| 15 | **Secure Temp File Cleanup** | Worker creates uniquely named `/tmp/bsf-stmt-{uuid}.pdf` and removes it inside guaranteed `try { ... } finally { await unlink(tmpPath).catch(() => {}); }`. Never uploads `/tmp` PDFs as GitHub Actions Artifacts! |
| 16 | **Patient Photograph Privacy *(`#5` Locked — `Phase D` `CURRENTLY IMPLEMENTED`)*** | `AdmissionsService.uploadPatientPhoto` writes strictly to private `STORAGE_INVOICE_BUCKET` (`patient-photos/` prefix), served through RBAC-guarded proxy `GET /api/v1/admin/admissions/:patientName/photo` (`npm run migrate:patient-photos` backfills prior public-bucket keys). |
| 17 | **Admission Archive Confidentiality *(`Phases H–I` `CURRENTLY IMPLEMENTED`)*** | Discharged patient dossiers are stored exclusively in private Backblaze B2 (`bsf-patient-admission-archive-preprod` / `-prod`, `ADMISSION_ARCHIVE_S3_*`, separate from `bsf-db-backups-*`), client-side compressed + encrypted (`.sql.zst.enc` + JSON sidecar `#4`, dedicated `ADMISSION_ARCHIVE_ENCRYPTION_KEY` `#3`), verified via SHA-256 + GCM auth tag before active row removal, and never exposed via public URLs. |
| 18 | **Read-Only Archive & Restore RBAC *(`Phase I` `CURRENTLY IMPLEMENTED`)*** | `Admission Archive` (`/admin/admissions/archives`) search, read-only detail viewing (zero active DB insert), and verified B2 restore actions enforce Backend `AuthGuard` + `CsrfGuard` + `admission:archive:read` / `admission:archive:restore` permissions and mandatory `audit_logs` entries. |
| 19 | **`Outstanding Dues` Access *(`#10` Locked — `Phase C` `CURRENTLY IMPLEMENTED`)*** | `Outstanding Dues` (`due > 0`) report (`/admin/finance/overview`) stays strictly under `/api/v1/admin/*`; triggering the `SUPER_ADMIN` summary email permits **`SUPER_ADMIN` & `ADMIN`** (`finance:read` or assignable permission per `#10`), with 5-minute duplicate-send cooldown and PII-safe audit logs (`FINANCE_OVERVIEW_REPORT_EMAILED`). |
| 20 | **Destructive Automation Safeguards *(`Phases E, G, J` `CURRENTLY IMPLEMENTED`)*** | Invoice 3-mo purge, 3-mo finance cleanup (`#6` B2 encrypted export first), and archive reconcile workflows ship with **`DRY_RUN=true`** default, enforce strict `preprod` vs `production` bucket/DB checks, use Storage APIs (never raw `storage.objects` SQL), and preserve `audit_logs` history. |

---

## 2. Chromium SSRF / XSS Protection During HTML-to-PDF Rendering

Even though internal admins enter financial records, worker-side Playwright rendering must treat all DB strings as untrusted:
- Strictly HTML-escape (`& < > " '`) every patient name, father's name, ID, transaction reason, reference number, and status note before inserting into `SF-REP-04` HTML.
- Intercept Playwright network requests (`await page.route('**/*', route => route.abort())`) so Chromium **cannot** make arbitrary SSRF HTTP calls to local/cloud metadata endpoints (`169.254.169.254`) or external servers! Fonts and patient images MUST be preloaded safely by Node (with validated S3 key only) and embedded as `data:` URIs.

---

## 3. Public GitHub Repository & Data Residency Posture (Approved)

- Because the GitHub repository is **Public**, Actions compute minutes are **unlimited**, **AND workflow stdout/stderr logs are publicly viewable by anyone on the internet**. Therefore, zero patient PII (names, emails, amounts, errors containing row values) may EVER be logged by worker scripts or uploaded to GitHub Actions artifacts!
- Transient processing of Pre-Prod & Production PDFs on GitHub-hosted `ubuntu-latest` runners (outside APAC, `~2s` per PDF with immediate `/tmp` deletion) has been explicitly **approved** under these zero-log, zero-artifact guarantees. Synthetic non-real fixtures remain mandatory for all automated CI unit, integration, and E2E tests.


---

## Security & Privacy Hardening Addendum (2026-12-25)

- **Fail-Closed RBAC:** `RbacPermissionsGuard` denies guarded routes lacking `@RequirePermissions`, `@RequireAnyPermission`, or explicit `@AllowAuthenticated()`.
- **Zero-PII Logs:** `sanitizeWorkerError()` redacts PostgreSQL URIs, emails, presigned query strings, and patient-bearing `archives/...`, `finance-archives/...`, and `invoices/...` object keys; archive logs emit opaque `archiveId`/`episodeId`/`profileId` references only.
- **Strict Production Storage Isolation:** Production archive & finance-retention code paths forbid fallback to `BACKUP_*` or `STORAGE_*`, reject media/invoice/backup buckets, and use token-boundary environment matching (`hasProductionBucketToken` / `hasPreprodBucketToken`).
- **Webhook Replay Protection:** Resend webhooks require `svix-id`, persist event IDs in `webhook_events` (`UNIQUE`), ignore duplicates idempotently, and enforce monotonic delivery status transitions.
- **Verified Permanent Patient Erasure (`admission:delete`, `SUPER_ADMIN` only):**
  - Endpoint: `POST /api/v1/admin/admissions/patients/:patientId/permanent-delete` (requires exact case-sensitive `confirmPatientName` + `acknowledged: true`).
  - Runs under the global PostgreSQL advisory lock (`PATIENT_PURGE`, returning `409 ARCHIVE_OPERATION_BUSY` if another lifecycle operation holds the lock).
  - **Storage-first fail-closed verification:** Uses exact folder-segment matching (`/${safeName}_${safeId}/`) across Backblaze B2 (`archives/<env>/`, `finance-archives/<env>/`), private invoice PDFs (`invoices/<env>/`), private patient photos (`patient-photos/`), legacy media photos, and `orphanedB2Keys`. Permanently deletes and re-verifies every object (including exact-version deletion + prefix re-scan) **before** mutating PostgreSQL; any storage failure aborts with `502` and preserves DB records for safe retry.
  - **Zero-trace DB removal & verification:** Deletes all 11 patient-bearing tables (`webhook_events` matched via `providerMessageId`, `email_delivery_jobs`, `invoice_jobs`, `patient_statement_versions`, `patient_statements`, `patient_financial_transactions`, `admission_archive_operations`, `patient_archive_index`, `patient_admissions`, `admission_episodes`, `patient_finance_profiles`) inside one FK-safe `$transaction`, prunes empty parent `invoice_batches`/`email_campaigns` or recalculates counts on shared ones, and independently asserts `0` remaining rows across all tables before reporting `{ deleted: true, verified: true }`.
  - **Zero-PII Audit Log & Scope Note:** Keeps `audit_logs` strictly append-only by recording a single zero-PII `PATIENT_RECORD_PERMANENTLY_DELETED` event containing only counts and verification booleans (no patient name, ID, email, phone, or address). To guarantee deleted Patient IDs are **never reused** without retaining raw IDs or PII, only a lowercase trimmed `SHA-256` hash (`patient_id_hash`) plus optional monotonic `(id_year, id_seq)` for `BSF-PAT-YYYY-NNNN` IDs is stored in `retired_patient_ids`. Encrypted full-DB disaster-recovery backups (`bsf-db-backups-*`) and external Resend provider delivery logs lie outside immediate erasure scope and age out naturally by retention policy.
