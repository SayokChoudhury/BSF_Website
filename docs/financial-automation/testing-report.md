# Testing Strategy & Step 64 Verification Matrix

**Test Framework (Preserved):** `Vitest` (`vitest.config.ts` & `vitest.config.e2e.ts`) + `Supertest` + local Docker PostgreSQL (`bsf_test_db`), RustFS S3 (`:9000`), and Mailpit SMTP / mocked `MailTransportProvider`.

> **Current Status:** All Milestone 3–10 automated unit, PostgreSQL integration, RustFS S3 recovery, email pipeline, and 12-scenario synthetic E2E test suites have been **authored, linted (`oxlint`: 0 warnings/errors across 243 files), typechecked (`tsc --noEmit`), and built**. **Test execution is deferred per owner instruction ("don't run any tests now").** **Zero real patient data permitted in any automated test.**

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
| **12** | Unauthenticated (`401`) & non-finance role (`403`) blocked across financial triggers/downloads | `financial-automation-12-scenarios.e2e-spec.ts` | `Implemented — Pending Run` |
