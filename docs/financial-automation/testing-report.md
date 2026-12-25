# Testing Strategy & Step 64 Verification Matrix

**Test Framework (Preserved):** `Vitest` (`vitest.config.ts` & `vitest.config.e2e.ts`) + `Supertest` + local Docker PostgreSQL (`bsf_test_db`), RustFS S3 (`:9000`), and Mailpit SMTP / mocked `MailTransportProvider`.

> **Current Status (`2026-12-22`):**
> - **Milestones 3–10 & Expansion Phases B–J (`CURRENTLY IMPLEMENTED` & Locally Verified):** After applying `20261223000000_phase_b_finance_profile_and_archive_schema` to local `bsf_test_db`, all `apps/backend` unit tests (`36/36` files, `196/196` tests), integration/E2E suites (`26/26` files, `111/111` tests, including `phase-b-c-d-e-f-lifecycle.e2e-spec.ts` and `phase-h-i-j-archive-cleanup.e2e-spec.ts`), `oxlint` (`0` errors across `263` files), `nest build` + `admin-ui` `tsc`/Vite build, and `apps/frontend` `tsc`/`eslint`/`vitest` (`7/7` files, `24/24` tests) + `next build` (`25/25` routes) pass locally.
> - **Remaining `Phase K` Verification:** Run `apps/frontend` Playwright browser suite (including `tests/e2e/announcement-banner.spec.ts`) on a clean port `4000`, and complete Pre-Production `DRY_RUN=true` rollout validation before `Phase L` sign-off. **Zero real patient data permitted in any automated test.**

---

## 1. Implemented Test Suites (`apps/backend/test/`)

### 1.1 Unit Tests (`apps/backend/test/unit/`)
- [`milestone3-schema-finance-dto.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/milestone3-schema-finance-dto.spec.ts): Schema/enum parity, 6 `FinanceTransactionType` DTO values (`PAYMENT`, `BILL`, `EXPENSE`, `ADVANCE`, `ADJUSTMENT`, `REFUND`), guardian email verification reset rules, PII redaction.
- [`financial-statement-pdf.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/financial-statement-pdf.spec.ts): `BigInt` paise Option A Wallet math, IST month boundaries (leap-year Feb & DST-free IST), `SF-REP-04` HTML compilation, strict XSS escaping, `₹` (`en-IN`) formatting, Playwright network abort SSRF guard, SHA-256 digest calculation.
- [`worker-queue-processor.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/worker-queue-processor.spec.ts): Exponential backoff delays (`2m–60m`), expired lock rollup, error PII sanitization, `BigInt` JSON round-trip, and `UPLOADING -> READY` recovery skipping Playwright.
- [`invoice-storage-adapter.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/invoice-storage-adapter.spec.ts): Private bucket assertions (`bsf-*-invoices` isolated from `*-media`), `HeadObject` SHA-256 verification, `[60, 300]s` presigned URL clamping, and S3 patient photo data-URI conversion.
- [`guardian-email-delivery.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/guardian-email-delivery.spec.ts): Fail-closed guardian eligibility evaluator (`UNVERIFIED`, `EXCLUDED`, `NOT_READY`, `INACTIVE_SETTLED`), `< 5 MB` PDF attachment transport forwarding (`ResendMailProvider` & `SmtpMailProvider`), Svix/Resend HMAC-SHA256 webhook signature verification, and `RESEND_DAILY_SEND_LIMIT=90` next-UTC-day deferral.
- [`github-actions-dispatch.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/github-actions-dispatch.spec.ts): Server-side `GithubActionsDispatchService` allowlists, zero PAT leakage, graceful unconfigured fallback, and static validation of all 4 `.github/workflows/financial-*.yml` definitions.
- [`milestone10-edge-cases.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/milestone10-edge-cases.spec.ts): Multi-month opening/closing carry-forward continuity across all 6 transaction types + `PENDING`/`CANCELLED`/`REFUNDED` transitions, and zero-eligible email batch `COMPLETED` state transition.

### 1.2 PostgreSQL, RustFS S3 & Full 12-Scenario Integration Tests (`apps/backend/test/integration/`)
- [`financial-worker-queue.e2e-spec.ts`](file:///d:/BSF%20Website/apps/backend/test/integration/financial-worker-queue.e2e-spec.ts): Concurrent idempotent `MONTHLY:YYYY-MM` creation, disjoint `FOR UPDATE SKIP LOCKED` claiming, expired `lock_expires_at` recovery (`RETRY` vs terminal `FAILED`), and discharge cutoff idempotency.
- [`invoice-storage.e2e-spec.ts`](file:///d:/BSF%20Website/apps/backend/test/integration/invoice-storage.e2e-spec.ts): Private RustFS `bsf-invoices` upload, unauthenticated HTTP GET denial (`!= 200`), `90s` presigned URL `200 OK` PDF download + SHA-256 verification, `UPLOADING -> READY` recovery skipping Playwright, and `fetchPatientPhotoDataUri`.
- [`email-delivery-pipeline.e2e-spec.ts`](file:///d:/BSF%20Website/apps/backend/test/integration/email-delivery-pipeline.e2e-spec.ts): RBAC-gated guardian verification & exclusion, automatic verification reset on email edit, recipient eligibility preview, idempotent campaign creation, attachment send (`ACCEPTED`), signed webhook delivery updates (`DELIVERED`), and audited manual resend sequence preservation.
- [`financial-statements-dispatch.e2e-spec.ts`](file:///d:/BSF%20Website/apps/backend/test/integration/financial-statements-dispatch.e2e-spec.ts): RBAC guards, unstored `ad-hoc-preview` HTML rendering, manual monthly batch dispatch, immutable `v2` regeneration without mutating `v1`, and `discharge-settlement` API workflow.
- [`financial-automation-12-scenarios.e2e-spec.ts`](file:///d:/BSF%20Website/apps/backend/test/integration/financial-automation-12-scenarios.e2e-spec.ts): Consolidated synthetic E2E walkthrough covering Scenarios 1–12 sequentially.

---

## 2. End-to-End 12-Scenario Verification Matrix (Milestone 10)

| Scenario | Description | Automated Coverage | Execution Status |
| :--- | :--- | :--- | :--- |
| **1** | Admin enters synthetic ledger items, generates manual single statement & downloads via presigned URL | `financial-automation-12-scenarios.e2e-spec.ts` | `Passing (Local E2E)` |
| **2** | Monthly scheduler evaluates 1st of month / missed day (`MONTHLY:YYYY-MM` idempotent; no duplicates) | `financial-automation-12-scenarios.e2e-spec.ts` & `financial-worker-queue.e2e-spec.ts` | `Passing (Local E2E)` |
| **3** | Worker processes 10 synthetic statements sequentially (`CONCURRENCY=1`, S3 READY, SHA-256, `/tmp` clean) | `financial-automation-12-scenarios.e2e-spec.ts` | `Passing (Local E2E)` |
| **4** | S3 upload succeeds, DB commit simulated crash (`UPLOADING -> READY` via `HeadObject` without re-render) | `financial-automation-12-scenarios.e2e-spec.ts` & `invoice-storage.e2e-spec.ts` | `Passing (Local E2E)` |
| **5** | Worker process crashes mid-job (`PROCESSING`, expired lock reclaimed safely) | `financial-automation-12-scenarios.e2e-spec.ts` & `financial-worker-queue.e2e-spec.ts` | `Passing (Local E2E)` |
| **6** | Email campaign sends to 10 verified synthetic recipients (`ACCEPTED`, provider IDs saved) | `financial-automation-12-scenarios.e2e-spec.ts` | `Passing (Local E2E)` |
| **7** | One email fails transiently (`500` mock) and retries cleanly to `ACCEPTED` | `financial-automation-12-scenarios.e2e-spec.ts` | `Passing (Local E2E)` |
| **8** | Patient with unverified/excluded guardian email in cohort excluded automatically | `financial-automation-12-scenarios.e2e-spec.ts` & `email-delivery-pipeline.e2e-spec.ts` | `Passing (Local E2E)` |
| **9** | Discharged patient receives final settlement statement idempotently | `financial-automation-12-scenarios.e2e-spec.ts` & `financial-statements-dispatch.e2e-spec.ts` | `Passing (Local E2E)` |
| **10** | Subsequent monthly run skips 0-balance discharged patient & bills only unpaid/new post-discharge activity | `financial-automation-12-scenarios.e2e-spec.ts` | `Passing (Local E2E)` |
| **11** | User without `finance:email:resend` attempts resend -> `403 Forbidden` | `financial-automation-12-scenarios.e2e-spec.ts` | `Passing (Local E2E)` |
| **12** | Unauthenticated (`401`) & non-finance role (`403`) blocked across financial triggers/downloads | `financial-automation-12-scenarios.e2e-spec.ts` | `Passing (Local E2E)` |

---

## 3. Expansion Verification Matrix (`Phases B–K` — `CURRENTLY IMPLEMENTED` Locally; Pre-Prod `DRY_RUN` Pending)

All expansion suites passed locally in `apps/backend` (`26/26` E2E, `36/36` unit); isolated Pre-Prod `DRY_RUN=true` runs (`Phase K`) must pass **before** enabling Production schedules (`Phase L`):

| Feature Area | Automated & `DRY_RUN` Test Coverage | Target Phase | Status |
| :--- | :--- | :---: | :---: |
| **Phone Field Continuity (`#11` Locked)** | `patientMobileNumber` + `guardianPhoneNumber` assertions across `.txt`/`.docx`/`.csv`/`.xlsx` exports, `PatientFinanceProfile`, `PatientArchiveIndex` & `Outstanding Dues` | Phase B–C | `Passing (Unit + E2E)` |
| **Outstanding Dues & Email** | `finance-summary.util.ts` parity across active/discharged `due > 0`, advance (`advanceInr > 0`), pending, cancelled, refunded; `SUPER_ADMIN` & `ADMIN` RBAC (`#10`); 5-min cooldown (`DUES-01`–`DUES-12`) | Phase C | `Passing (Unit + E2E)` |
| **Announcement Banner & Image/PDF Optimisation** | `apps/frontend/tests/e2e/announcement-banner.spec.ts` (`375px` & `1440px`, linted cleanly — live Playwright run pending port `4000`); private `patient-photos/` proxy & `migrate:patient-photos` (`#5`); `qpdf` + `%PDF-` validation (`IMG-01`–`IMG-13`) | Phase D | `Backend Passing / UI Playwright Pending` |
| **Invoice Directory, Pruning & 3-Mo Purge** | IST calendar-month clamping (`Jan 31`/`May 31`/leap Feb); sibling `monthly-statement.pdf` & `discharge-settlement.pdf` isolation (`#1`); active email `PENDING`/`RETRY` exclusion; post-verify pruning (`Upload New -> Verify -> Mark Old PURGED -> Delete`); `phase-b-c-d-e-f-lifecycle.e2e-spec.ts` (`INV-01`–`INV-14`) | Phase E | `Passing (Unit + E2E)` |
| **Daily DB & Storage Monitoring** | `pg_database_size()` + deduplicated category sum (`Public Media`/`Photos`/`Invoices`/`Other`); `70/80/90%` & `60/70/80%` threshold triggers (`#9`); PostgreSQL cooldown suppression & `RECOVERY` mail (`MON-01`–`MON-11`) | Phase F | `Passing (Unit + E2E)` |
| **5 Daily + 1 Monthly Backup Retention & `--latest`** | Unit tests proving `DAYS=5, WEEKS=0, MONTHS=1` (`#8`) retains `<= 6` backups (`5` daily + `1` monthly), deletes paired `.meta.json`, permanently deletes exact-match B2 versions & delete markers (throwing on `resp.Errors`), and `--latest` skips orphan dumps missing valid manifest (`BKP-01`–`BKP-10`) | Phase G | `Passing (Unit)` |
| **B2 Admission Archive, Viewer & Restore** | `DISCHARGED` confirmation gate, `PatientFinanceProfile` decoupling (`ON DELETE RESTRICT` removed), `<PATIENT_NAME>_<PATIENT_ID>/admission_ep<N>.sql.zst.enc` naming, SHA-256 + AES-256-GCM `.sql.zst.enc` + encrypted JSON sidecar (`#2–#4`) round-trip, read-only viewer without active DB insert, dual-mode Restore (`readmission` vs `exact`), `previous_treatment_periods` append across cycles, same-month re-archive without `P2002`, Option 2 case-insensitive name guard (`409` on archived/active/profile match), Discharged census (`Active + Archived`), and permanent versioned post-verify B2 delete (`phase-h-i-j-archive-cleanup.e2e-spec.ts`, `ARC-01`–`ARC-19`) | Phases H–I | `Passing (Unit + E2E)` |
| **Post-Discharge Finance Cleanup & 24-Mo B2 Purge** | `Discharged` + `>= 3 cal. months IST` + zero pending dues (`advance > 0` permitted) + **encrypted B2 ledger export verified first** (`#6`) + automatic clearing of remaining/in-flight statement PDFs + **24-month B2 finance archive purge** (`FINANCE_B2_ARCHIVE_RETENTION_MONTHS`, readmission skip guard, `archives/` untouched, env isolation) + audit preservation under `DRY_RUN=true` & live execute (`finance-retention-cleanup.spec.ts`, `phase-h-i-j-archive-cleanup.e2e-spec.ts`, `FCL-01`–`FCL-11`) | Phase J | `Passing (Unit + E2E)` |


---

## Production-Hardening Verification Addendum (2026-12-25)

- **Automated verification passing locally:** 11 backend unit suites (`85/85`), synthetic archive recovery drill (`6/6`), NestJS HTTP concurrency E2E (`3/3` in `admission-archive-concurrency.e2e-spec.ts`), backend `nest build` + `admin-ui` `tsc --noEmit && vite build` (`0` errors).
- **Live PostgreSQL advisory-lock tests (`3` tests):** Skipped in sandbox (`127.0.0.1:5432` unreachable); run locally against `bsf_test_db` before Production cutover.
- **Manual Pre-Prod → Prod sign-off flows:** Tracked in full in `docs/deploymentPlan.md` (*Additional Manual Verification & Sign-Off Flows*), covering real Backblaze B2 versioned deletion, two-tab HTTP `409` busy-modal countdown & explicit retry, snapshot rebuilds, `patientId` rename guard, Resend webhook replay/ordering, fail-loud CI checks, zero-PII log inspection, and Hostinger KVM 1 resource soak verification.
