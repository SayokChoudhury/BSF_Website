# Database Design & Migration Plan (Prisma 7 + PostgreSQL 16/17)

**Principle:** Preserve existing financial & admission integrity. Baseline Milestones 3 & 8 (`20261222000000_init_schema`) and **Expansion `Phases B, E, F, H, I, J` (`20261223000000_phase_b_finance_profile_and_archive_schema`)** — `PatientFinanceProfile` decoupling, `PatientArchiveIndex`, `PURGED` artifact state, and `system_storage_alert_states` — are **`CURRENTLY IMPLEMENTED`** (`Phase K` Pre-Prod rollout active).

---

## 1. Existing vs Proposed Changes to `PatientAdmission` (`patient_admissions`)

### 1.1 `CURRENTLY IMPLEMENTED` Fields (`20261222000000_init_schema`)
- `guardianName`, `guardianEmailVerified`, `guardianEmailVerifiedAt`, `guardianEmailVerificationNote`, `guardianEmailVerifiedById`, `statementEmailExcluded`, `statementEmailExclusionReason`, `lastSettledCutoffAt` are already implemented in `schema.prisma` (with atomic verification reset on `guardianEmail` edits).
- **Locked Phone Columns (`#11`):** Owner confirmed retaining `patient_mobile_number` (`patientMobileNumber`) and `guardian_phone_number` (`guardianPhoneNumber`) as committed in `20261222000000_init_schema`, with `emergency_contact_number` retired (`0` rename migration needed).

---

## 2. New PostgreSQL Enums

```prisma
enum StatementBatchType {
  MONTHLY_SCHEDULED
  MONTHLY_MANUAL
  INDIVIDUAL_MANUAL
  DISCHARGE_SETTLEMENT
}

enum StatementBatchStatus {
  PENDING
  PROCESSING
  COMPLETED
  PARTIAL_FAILURE
  FAILED
  CANCELLED
}

enum JobQueueStatus {
  PENDING
  PROCESSING
  COMPLETED
  RETRY
  FAILED
}

enum StatementPeriodType {
  MONTHLY
  CUSTOM
  OVERALL
  DISCHARGE_FINAL
}

enum StatementArtifactStatus {
  PENDING
  GENERATING
  UPLOADING
  READY
  FAILED
  PURGED // Physical S3 PDF deleted (3-mo expiry or superseded v+1); DB financial snapshot & checksum preserved
}

enum EmailCampaignStatus {
  DRAFT
  PENDING
  PROCESSING
  COMPLETED
  PARTIAL_FAILURE
  FAILED
  CANCELLED
}

enum EmailDeliveryStatus {
  PENDING
  PROCESSING
  ACCEPTED
  SENT
  DELIVERED
  BOUNCED
  FAILED
  CANCELLED
}

enum TriggerSource {
  CRON
  MANUAL
  DISCHARGE
}
```

---

## 3. New Prisma Models

### 3.1 `InvoiceBatch` (`invoice_batches`)
Tracks monthly/manual statement batches with strict idempotency.
- `id` UUID PK
- `idempotencyKey` `VARCHAR(120)` **UNIQUE** (e.g., `MONTHLY:2027-01` or `INDIVIDUAL:{patientId}:{periodHash}:{reqUuid}` or `DISCHARGE:{patientId}:{dischargeDate}`)
- `batchType` `StatementBatchType`
- `billingYearMonth` `VARCHAR(7)?` (`YYYY-MM` in IST)
- `periodStart` `DATE` / `periodEnd` `DATE`
- `triggerSource` `TriggerSource`
- `triggeredById` `UUID?` FK -> `admin_users.id` (`ON DELETE SET NULL`)
- `status` `StatementBatchStatus` DEFAULT `PENDING`
- `totalPatients` / `completedCount` / `failedCount` `INT` DEFAULT `0`
- `githubRunId` `VARCHAR(64)?`
- `createdAt` / `updatedAt` / `completedAt` `TIMESTAMPTZ`
- **Partial Unique Index (SQL migration):**
  - `uq_monthly_invoice_batch_active` ON `invoice_batches(billing_year_month)` WHERE `batch_type IN ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL') AND status IN ('PENDING', 'PROCESSING')` — prevents concurrent duplicate monthly batches while in progress, while allowing manual **Run Previous Month Batch** re-runs to create a fresh batch once prior runs complete!

### 3.2 `PatientStatement` (`patient_statements`) & `PatientStatementVersion` (`patient_statement_versions`)
Separates the logical billing statement (per patient + period + type) from immutable issued versions:
- **`patient_statements`:**
  - `id` UUID PK
  - `statementNumber` `VARCHAR(40)` **UNIQUE** (e.g., `BSF-STMT-202701-0042` or `BSF-FNL-202701-0042`)
  - `patientName` `VARCHAR(160)` FK -> `patient_admissions.patient_name` (`ON UPDATE CASCADE ON DELETE RESTRICT`)
  - `periodType` `StatementPeriodType`
  - `billingYearMonth` `VARCHAR(7)?`
  - `periodStart` `TIMESTAMPTZ` / `periodEnd` `TIMESTAMPTZ`
  - `idempotencyKey` `VARCHAR(160)` **UNIQUE** (e.g., `STMT:MONTHLY:2027-01:{patientId}` or `STMT:DISCHARGE:{patientId}:{dischargeCutoffIso}`)
  - `isFinalSettlement` `BOOLEAN DEFAULT FALSE`
  - `currentVersion` `INT DEFAULT 1`
  - `latestReadyVersionId` `UUID?`
  - `createdAt` / `updatedAt` `TIMESTAMPTZ`
- **`patient_statement_versions` (Immutable snapshots once `READY`):**
  - `id` UUID PK
  - `statementId` `UUID` FK -> `patient_statements.id` (`ON DELETE CASCADE`)
  - `versionNumber` `INT`
  - **UNIQUE** `(statement_id, version_number)`
  - `artifactStatus` `StatementArtifactStatus` DEFAULT `PENDING`
  - `regenerationReason` `VARCHAR(300)?`
  - `generatedById` `UUID?` FK -> `admin_users.id` (`ON DELETE SET NULL`)
  - `triggerSource` `TriggerSource`
  - **Immutable Financial Snapshot (paise / integer INR or `Decimal(12,2)` — zero recomputation drift!):**
    - `currency` `VARCHAR(3) DEFAULT 'INR'`
    - `openingBalanceInr`, `previousOutstandingInr`, `paymentsReceivedInr`, `billsChargesInr`, `expensesInr`, `advancesInr`, `adjustmentsInr`, `refundsInr`, `totalChargesInr`, `totalPaymentsInr`, `closingBalanceInr`, `pendingAmountInr`, `outstandingAmountInr` (`Decimal(12,2)`)
    - `snapshotPayloadJson` `JSONB` (exact sanitized itemized entries + patient non-clinical metadata snapshot at time of generation so historical reprints are 100% deterministic)
  - **Private Object Storage Metadata:**
    - `storageBucket` `VARCHAR(120)?` (e.g. `bsf-preprod-invoices` / `bsf-prod-invoices`)
    - `storageKey` `TEXT?` (e.g. `invoices/preprod/2027/01/{statementId}/version-1.pdf`)
    - `originalFilename` `VARCHAR(255)?`
    - `mimeType` `VARCHAR(80) DEFAULT 'application/pdf'`
    - `fileSizeBytes` `INT?`
    - `sha256Checksum` `VARCHAR(64)?`
    - `generatedAt` `TIMESTAMPTZ?`
    - `createdAt` / `updatedAt` `TIMESTAMPTZ`

### 3.3 `InvoiceJob` (`invoice_jobs`) — Durable `SKIP LOCKED` PDF Queue
- `id` UUID PK
- `jobType` `VARCHAR(40)` (`GENERATE_STATEMENT` | `REGENERATE_STATEMENT` | `DISCHARGE_SETTLEMENT`)
- `batchId` `UUID` FK -> `invoice_batches.id` (`ON DELETE CASCADE`)
- `statementId` `UUID` FK -> `patient_statements.id` (`ON DELETE CASCADE`)
- `statementVersionId` `UUID` FK -> `patient_statement_versions.id` (`ON DELETE CASCADE`)
- `idempotencyKey` `VARCHAR(160)` **UNIQUE**
- `status` `JobQueueStatus` DEFAULT `PENDING`
- `attemptCount` `INT DEFAULT 0`
- `maxAttempts` `INT DEFAULT 5`
- `nextRunAt` `TIMESTAMPTZ DEFAULT NOW()`
- `lockedAt` `TIMESTAMPTZ?`
- `lockExpiresAt` `TIMESTAMPTZ?`
- `workerId` `VARCHAR(120)?`
- `lastError` `TEXT?`
- `createdAt` / `updatedAt` / `completedAt` `TIMESTAMPTZ`
- **Queue Claim Index:** `@@index([status, nextRunAt, lockExpiresAt])`

### 3.4 `EmailCampaign` (`email_campaigns`) & `EmailDeliveryJob` (`email_delivery_jobs`)
- **`email_campaigns`:**
  - `id` UUID PK
  - `idempotencyKey` `VARCHAR(120)` **UNIQUE** (e.g., `CAMPAIGN:MONTHLY:2027-01` or `CAMPAIGN:MANUAL:{uuid}`)
  - `batchId` `UUID?` FK -> `invoice_batches.id` (`ON DELETE SET NULL`)
  - `billingYearMonth` `VARCHAR(7)?`
  - `triggerSource` `TriggerSource`
  - `createdById` `UUID?` FK -> `admin_users.id` (`ON DELETE SET NULL`)
  - `status` `EmailCampaignStatus` DEFAULT `PENDING`
  - `totalRecipients`, `verifiedRecipients`, `excludedRecipients`, `pendingCount`, `acceptedCount`, `deliveredCount`, `failedCount`, `bouncedCount` (`INT DEFAULT 0`)
  - `createdAt` / `updatedAt` / `completedAt` `TIMESTAMPTZ`
- **`email_delivery_jobs` (Combines Queue + Immutable Recipient Log):**
  - `id` UUID PK
  - `campaignId` `UUID` FK -> `email_campaigns.id` (`ON DELETE CASCADE`)
  - `statementId` `UUID` FK -> `patient_statements.id` (`ON DELETE RESTRICT`)
  - `statementVersionId` `UUID` FK -> `patient_statement_versions.id` (`ON DELETE RESTRICT`)
  - `patientName` `VARCHAR(160)` FK -> `patient_admissions.patient_name` (`ON UPDATE CASCADE ON DELETE RESTRICT`)
  - **Immutable Recipient Snapshot at Send Time:**
    - `recipientNameSnapshot` `VARCHAR(160)`
    - `recipientEmailSnapshot` `VARCHAR(255)`
    - `guardianVerifiedAtSnapshot` `TIMESTAMPTZ`
  - `idempotencyKey` `VARCHAR(180)` **UNIQUE** (`DELIVERY:{campaignId}:{statementVersionId}:{recipientEmailSnapshot}:attemptGroup{resendSeq}`)
  - `isResend` `BOOLEAN DEFAULT FALSE`
  - `resendSequence` `INT DEFAULT 0` (`0` = initial, `1+` = explicit admin-authorized resend!)
  - `resendReason` `VARCHAR(300)?`
  - `resendAuthorizedById` `UUID?` FK -> `admin_users.id` (`ON DELETE SET NULL`)
  - `queueStatus` `JobQueueStatus` DEFAULT `PENDING`
  - `deliveryStatus` `EmailDeliveryStatus` DEFAULT `PENDING`
  - `provider` `VARCHAR(32)` (`resend` | `smtp`)
  - `providerMessageId` `VARCHAR(255)?` (`@@index([providerMessageId])`)
  - `attemptCount` `INT DEFAULT 0`, `maxAttempts` `INT DEFAULT 5`
  - `nextRunAt` `TIMESTAMPTZ DEFAULT NOW()`, `lockedAt` `TIMESTAMPTZ?`, `lockExpiresAt` `TIMESTAMPTZ?`, `workerId` `VARCHAR(120)?`
  - `failureReason` `TEXT?`
  - `triggerSource` `TriggerSource`
  - `initiatedById` `UUID?` FK -> `admin_users.id` (`ON DELETE SET NULL`)
  - `lastAttemptedAt` / `acceptedAt` / `deliveredAt` / `createdAt` / `updatedAt` `TIMESTAMPTZ`
  - **Partial Unique Index (SQL migration):**
    - `uq_email_delivery_no_dup_initial` ON `email_delivery_jobs(statement_version_id, recipient_email_snapshot, resend_sequence)` WHERE `delivery_status <> 'CANCELLED'` — database-enforced guarantee against duplicate initial sends!

---

## 4. Safe Migration & Rollback Strategy (Prisma 7)

1. Generate SQL draft (`npx --no-install prisma migrate dev --create-only --name add_financial_automation_pipeline`) and inspect generated SQL + hand-written partial unique indexes & `CHECK` constraints (`currency = 'INR'`, `version_number >= 1`).
2. Validate against disposable local PostgreSQL (`bsf_test_db`), verify existing `apps/backend` test suites pass with zero regressions.
3. Take an encrypted Step 63 `pg_dump` snapshot of Pre-Production before running `npx --no-install prisma migrate deploy`.
4. Production migration remains strictly **gated behind explicit stakeholder sign-off** (`Phase L`). All new tables/columns are purely additive, so down-migration rollback (if needed prior to cutover) can drop the new tables cleanly without touching `patient_admissions` or `patient_financial_transactions` ledger rows.

---

## 5. Admission/Finance Decoupling, Archive Index & Lifecycle Retention (`Phases B, E, F, H, I, J` — `CURRENTLY IMPLEMENTED`)

### 5.1 Decoupling Resolution (`20261223000000_phase_b_finance_profile_and_archive_schema` + Follow-Up Migrations)
Previously, `PatientFinancialTransaction.patient`, `PatientStatement.patient`, and `EmailDeliveryJob.patient` only referenced active `patient_admissions(patient_name)` with `ON DELETE RESTRICT`. Phase B resolved this via `patient_finance_profiles` (`patient_account_id`), `patient_archive_index`, and the DB sync trigger `bsf_sync_admission_to_finance_profile` so discharging and archiving a patient's dossier to B2 does not violate active-row FKs.

Follow-up migrations added:
- **`20261224000000_previous_treatment_periods`:** adds `patient_admissions.previous_treatment_periods JSONB` (storing editable `{ admissionDate, dischargeDate, totalTreatmentDays, reasonForDischarge }[]` across readmission restores) and replaces the global `@unique` constraint on `patient_archive_index.archive_key` with a non-unique index so same-month re-archives using `admission_ep<N>.sql.zst.enc` never collide.
- **`20261225000000_patient_name_case_insensitive_guard`:** adds case-insensitive unique indexes `uq_patient_admissions_name_ci` and `uq_patient_finance_profiles_name_ci` on `LOWER(TRIM("patient_name"))` and tightens `bsf_sync_admission_to_finance_profile()` to match `patient_finance_profiles` strictly on `patient_id` (never `patient_name` alone).

> **Squashed Baseline (`20261230000000_init_squashed_schema`):** All migrations from `20261222` through `20261230` (including `admission_archive_operations`, expanded `admission_episodes`, `webhook_events`, `ERRCODE '23505'` patient-ID reuse hijack guard, and `SUPER_ADMIN`-only `admission:delete`) are now squashed into a single idempotent, non-destructive migration under `apps/backend/prisma/migrations/20261230000000_init_squashed_schema/migration.sql` (with optional `_prisma_migrations` history cleanup script `apps/backend/prisma/preprod-squash-sync.sql`). Historical migration names above remain for design provenance.
>
> **Additive Hardening Migrations (`2026-12-25` – `2026-12-26`):**
> - **`20261231000000_episode_finance_link_and_patient_id_hardening`:** adds nullable `patient_financial_transactions.episode_id` FK (`ON DELETE SET NULL`), index `(episode_id, transaction_date DESC)`, and case-insensitive unique indexes `uq_patient_admissions_patient_id_ci` & `uq_patient_finance_profiles_patient_id_ci`.
> - **`20261231100000_episode_lifecycle_and_patient_id_hardening` (squashed):** adds zero-PII **`retired_patient_ids`** (`patient_id_hash CHAR(64) UNIQUE`, `id_year`, `id_seq`, `retired_at`), attaches `BEFORE UPDATE OF "patient_id"` immutability triggers (`bsf_reject_patient_id_change`, `ERRCODE = '23514'`) across all 5 patient-bearing tables, hardens `bsf_sync_admission_to_finance_profile()` to reject retired hashes on `INSERT` (`ERRCODE = '23505'`), adds nullable `patient_statements.episode_id` UUID FK (`ON DELETE SET NULL`) + single-match IST backfill, and changes `patient_financial_transactions_episode_id_fkey` to `ON DELETE RESTRICT` with `BEFORE INSERT OR UPDATE` trigger `bsf_enforce_transaction_episode_id()` blocking new `NULL` `episode_id` inserts/updates.

### 5.2 Implemented Decoupled Tables (`Phase B` Expand-and-Contract)
1. **`patient_finance_profiles` (`CURRENTLY IMPLEMENTED`):** Stable finance anchor decoupled from active admissions:
   - `id` UUID PK (`patientAccountId`), `patient_id VARCHAR(60) UNIQUE NOT NULL`, `patient_name VARCHAR(160) NOT NULL` (case-insensitively unique via `uq_patient_finance_profiles_name_ci`), `guardian_name`, **`guardian_phone_number`** *(kept per `#11`)*, `guardian_email`, verification/exclusion flags, `admission_status VARCHAR(80)` (`Admitted` | `Active` | `Follow-Up` | `Discharged`), `admission_date DATE NOT NULL`, `discharge_date DATE?`, `last_settled_cutoff_at TIMESTAMPTZ?`, `created_at`, `updated_at`.
   - **Synchronisation Rules:** Populated initially from `patient_admissions` and kept in sync via `bsf_sync_admission_to_finance_profile` (strict `patient_id` lookup); transitions to `Discharged` sync `admissionStatus = 'Discharged'` and verified `dischargeDate` cleanly before archival removes the active `patient_admissions` row; readmission restores leave `current_episode_id = NULL` so the trigger creates a new `AdmissionEpisode` without mutating prior episodes.
   - **FK Cutover:** Re-points `patient_financial_transactions`, `patient_statements`, and `email_delivery_jobs` FKs to `patient_finance_profiles.id` (`patient_account_id`) while retaining `patient_name` snapshot columns for fast reporting.
2. **`admission_episodes` & `patient_archive_index` (`CURRENTLY IMPLEMENTED`):**
   - `patient_archive_index`: `id` UUID PK, `patient_account_id` UUID FK, `patient_id VARCHAR(60)`, `patient_name VARCHAR(160)`, `guardian_name`, **`guardian_phone_number`** *(kept per `#11`)*, `admission_date DATE`, `discharge_date DATE`, `archive_bucket VARCHAR(120)`, `archive_key TEXT` *(non-unique indexed; `<PATIENT_NAME>_<PATIENT_ID>/admission_ep<N>.sql.zst.enc`)*, `sidecar_key TEXT?`, `archive_status` (`PENDING` | `ARCHIVING` | `ARCHIVED` | `FAILED` | `RESTORE_PENDING` | `RESTORED`), `archive_checksum_sha256 CHAR(64)`, `archive_format_version VARCHAR(20)`, `encryption_key_id VARCHAR(40)`, `archived_at TIMESTAMPTZ?`, `restored_at TIMESTAMPTZ?`. (Zero full clinical fields duplicated in index.)
3. **`system_storage_alert_states` (`CURRENTLY IMPLEMENTED` — `Phase F`):** Tracks `(environment, last_severity, last_db_bytes, last_storage_bytes, last_alert_sent_at, recovery_sent_at)` for Resend alert deduplication & recovery notices.
4. **Post-Discharge Finance Cleanup & 24-Month B2 Archive Purge (`Phase J` — `CURRENTLY IMPLEMENTED`):**
   - Monthly worker (`worker:finance-retention-cleanup`) cleans finance records when `admission_status = 'Discharged'`, `discharge_date < 3 calendar months ago (IST)`, and **zero pending dues** (`balanceDueInr === 0 && pendingCount === 0`; `advanceInr > 0` is allowed) — **after** exporting & encrypting the ledger to `finance-archives/<env>/<YYYY>/<MM>/<PATIENT_NAME>_<PATIENT_ID>/finance-ledger.json.enc` in private Backblaze B2 first (`#6`) and automatically deleting any remaining/in-flight statement PDFs from private object storage. `patient_finance_profiles` and `audit_logs` remain intact.
   - Step B (`purgeExpiredFinanceB2Archives`) permanently purges expired `finance-archives/<env>/` objects older than `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default, IST) via versioned B2 delete, skipping active readmissions and never touching `archives/<env>/...`.
