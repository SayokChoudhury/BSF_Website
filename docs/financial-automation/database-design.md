# Database Design & Migration Plan (Prisma 7 + PostgreSQL 16/17)

**Principle:** Preserve all existing models (`patient_admissions`, `patient_financial_transactions`, `admin_users`, `audit_logs`, etc.) and all 5 existing migrations verbatim. Add the minimum normalized models and strict PostgreSQL constraints needed for versioned statements, discharge idempotency, verified guardian emails, durable `SKIP LOCKED` queues, and email campaign tracking.

---

## 1. Additive Changes to Existing Models

### 1.1 `PatientAdmission` (`patient_admissions`)
Add strictly additive, backwards-compatible fields (avoiding any data loss on existing rows):
- `guardianName String? @map("guardian_name") @db.VarChar(160)` *(Optional guardian/contact name snapshot)*
- `guardianEmailVerified Boolean @default(false) @map("guardian_email_verified")` *(Never assume non-empty email is verified!)*
- `guardianEmailVerifiedAt DateTime? @map("guardian_email_verified_at") @db.Timestamptz`
- `guardianEmailVerificationNote String? @map("guardian_email_verification_note") @db.VarChar(300)` *(Admin-documented verification note; Option 3 — zero public token endpoints needed)*
- `guardianEmailVerifiedById String? @map("guardian_email_verified_by") @db.Uuid`
- `statementEmailExcluded Boolean @default(false) @map("statement_email_excluded")` *(Explicit opt-out / admin exclusion)*
- `statementEmailExclusionReason String? @map("statement_email_exclusion_reason") @db.VarChar(300)`
- `lastSettledCutoffAt DateTime? @map("last_settled_cutoff_at") @db.Timestamptz` *(Idempotent final settlement cut-off anchor)*

**Invariant:** Any update to `patient_admissions.guardian_email` inside `AdmissionsService` or `GuardianVerificationService` **must atomically reset** `guardianEmailVerified = false`, `guardianEmailVerifiedAt = null`, `guardianEmailVerificationNote = null`, and `guardianEmailVerifiedById = null` until re-verified by an authorised Admin.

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

1. Generate SQL draft (`npx prisma migrate dev --create-only --name add_financial_automation_pipeline`) and inspect generated SQL + hand-written partial unique indexes & `CHECK` constraints (`currency = 'INR'`, `version_number >= 1`).
2. Validate against disposable local PostgreSQL (`bsf_test_db`), verify existing `apps/backend` test suites pass with zero regressions.
3. Take an encrypted Step 63 `pg_dump` snapshot of Pre-Production before running `npx prisma migrate deploy`.
4. Production migration remains strictly **gated behind explicit stakeholder sign-off** (`Phase 11`). All new tables/columns are purely additive, so down-migration rollback (if needed prior to cutover) can drop the new tables cleanly without touching `patient_admissions` or `patient_financial_transactions` ledger rows.
