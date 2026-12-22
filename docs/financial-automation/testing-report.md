# Testing Strategy & Step 64 Verification Matrix

**Test Framework (Preserved):** `Vitest` (`vitest.config.ts` & `vitest.config.e2e.ts`) + `Supertest` + local Docker PostgreSQL (`bsf_test_db`), RustFS S3 (`:9000`), and Mailpit SMTP / mocked `MailTransportProvider`.

> **Current Status (`2026-12-22`):**
> - **Milestones 3–10 Unit & Build Suites (`CURRENTLY IMPLEMENTED`):** Unit suites (`31/31` backend files, `177` tests; `7/7` frontend files, `24` tests), `oxlint` (`0` errors across `244` files), and `tsc --noEmit` / `nest build` / `admin-ui` Vite build verified prior to commit `f0f0861`. Note: after the `f0f0861` schema squash (`20261222000000_init_schema`), E2E integration suites require `bsf_test_db` reset/migration + full re-run before release sign-off.
> - **Expansion Roadmap Suites (`Phases B–J` — `NOT IMPLEMENTED` / Planned):** Test specifications in **Section 3** below (phone-field continuity `#11`, `Outstanding Dues`, PDF optimisation, 3-mo `PURGED` invoice lifecycle, daily monitor cooldowns, `5` daily + `1` monthly backup retention, B2 archive/restore, B2-backed 3-mo finance cleanup) are **planned only — not yet authored or executed**. **Zero real patient data permitted in any automated test.**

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
| **1** | Admin enters synthetic ledger items, generates manual single statement & downloads via presigned URL | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Run` |
| **2** | Monthly scheduler evaluates 1st of month / missed day (`MONTHLY:YYYY-MM` idempotent; no duplicates) | `financial-automation-12-scenarios.e2e-spec.ts` & `financial-worker-queue.e2e-spec.ts` | `Implemented — Pending Run` |
| **3** | Worker processes 10 synthetic statements sequentially (`CONCURRENCY=1`, S3 READY, SHA-256, `/tmp` clean) | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Run` |
| **4** | S3 upload succeeds, DB commit simulated crash (`UPLOADING -> READY` via `HeadObject` without re-render) | `financial-automation-12-scenarios.e2e-spec.ts` & `invoice-storage.e2e-spec.ts` | `Implemented — Pending Run` |
| **5** | Worker process crashes mid-job (`PROCESSING`, expired lock reclaimed safely) | `financial-automation-12-scenarios.e2e-spec.ts` & `financial-worker-queue.e2e-spec.ts` | `Implemented — Pending Run` |
| **6** | Email campaign sends to 10 verified synthetic recipients (`ACCEPTED`, provider IDs saved) | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Run` |
| **7** | One email fails transiently (`500` mock) and retries cleanly to `ACCEPTED` | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Run` |
| **8** | Patient with unverified/excluded guardian email in cohort excluded automatically | `financial-automation-12-scenarios.e2e-spec.ts` & `email-delivery-pipeline.e2e-spec.ts` | `Implemented — Pending Run` |
| **9** | Discharged patient receives final settlement statement idempotently | `financial-automation-12-scenarios.e2e-spec.ts` & `financial-statements-dispatch.e2e-spec.ts` | `Implemented — Pending Run` |
| **10** | Subsequent monthly run skips 0-balance discharged patient & bills only unpaid/new post-discharge activity | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Run` |
| **11** | User without `finance:email:resend` attempts resend -> `403 Forbidden` | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Run` |
| **12** | Unauthenticated (`401`) & non-finance role (`403`) blocked across financial triggers/downloads | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Re-Run on Squashed DB` |

---

## 3. Planned Expansion Verification Matrix (`Phases B–K` — `NOT IMPLEMENTED`)

All expansion suites must pass in CI and isolated Pre-Prod (`Phase K`) **before** enabling non-`DRY_RUN` schedules in Production (`Phase L`):

| Feature Area | Planned Automated & `DRY_RUN` Test Coverage | Target Phase | Status |
| :--- | :--- | :---: | :---: |
| **Phone Field Continuity (`#11` Locked)** | Existing `patientMobileNumber` + `guardianPhoneNumber` unit/integration assertions across `.txt`/`.docx`/`.csv`/`.xlsx` exports & `Outstanding Dues` (`step42b-admissions-finance.spec.ts`, `patient-discharge-overview.spec.ts`) | Phase C | `Baseline Passing / Verify` |
| **Outstanding Dues & Email** | `finance-summary.util.ts` parity across active/discharged `due > 0`, advance (`advanceInr > 0`), pending, cancelled, refunded; `SUPER_ADMIN` & `ADMIN` RBAC (`#10`); duplicate-send cooldown (`DUES-01`–`DUES-12`) | Phase C | `Planned` |
| **Announcement Banner & Image/PDF Optimisation** | Playwright visual/responsive viewport layout (`375px` & `1440px`); `file-type`/EXIF/WebP unit checks across all upload paths + private `patient-photos/` proxy/signed-URL test (`#5`); `qpdf`/Ghostscript compression & structural `%PDF-` check verifying vector text & reduced byte size (`IMG-01`–`IMG-13`) | Phase D | `Planned` |
| **Invoice Directory, Pruning & 3-Mo Purge** | IST calendar-month clamping (`Jan 31`/`May 31`/leap Feb); sibling `monthly-statement.pdf` & `discharge-settlement.pdf` isolation (`#1`); active email `PENDING`/`RETRY` exclusion; post-verify pruning (`Upload New -> Verify -> Mark Old PURGED -> Delete`); `DRY_RUN=true` & idempotent Storage API sweep (`INV-01`–`INV-14`) | Phase E | `Planned` |
| **Daily DB & Storage Monitoring** | `pg_database_size()` + deduplicated category sum (`Public Media`/`Photos`/`Invoices`/`Other`); `70/80/90%` & `60/70/80%` threshold triggers (`#9`); PostgreSQL cooldown suppression & `RECOVERY` mail; non-zero fail on S3/DB outage (`MON-01`–`MON-11`) | Phase F | `Planned` |
| **5 Daily + 1 Monthly Backup Retention & `--latest`** | Unit & integration tests proving `DAYS=5, WEEKS=0, MONTHS=1` (`#8`) leaves <= `6` backups (`5` daily + `1` monthly), deletes paired `.meta.json`, and `--latest` skips orphan dumps missing valid manifest (`BKP-01`–`BKP-10`) | Phase G | `Planned` |
| **B2 Admission Archive, Viewer & Restore** | `DISCHARGED` confirmation gate, `PatientFinanceProfile` decoupling (`ON DELETE RESTRICT` removed), SHA-256 + AES-256-GCM `.sql.zst.enc` + encrypted JSON sidecar (`#2–#4`) round-trip, read-only viewer without active DB insert, and idempotent restore + post-verify B2 delete (`ARC-01`–`ARC-19`) | Phases H–I | `Planned` |
| **Post-Discharge Finance Cleanup** | Strict `DISCHARGED` + `>= 3 cal. months IST` + `balance = 0` + zero pending/active jobs + **encrypted B2 ledger export verified before PostgreSQL delete** (`#6`) + audit preservation under `DRY_RUN=true` & live synthetic test (`FCL-01`–`FCL-11`) | Phase J | `Planned` |
