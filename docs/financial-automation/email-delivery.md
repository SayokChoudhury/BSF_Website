# Automated Guardian Email Delivery Design

**Existing Abstraction Reused:** `MailerModule` (`apps/backend/src/infrastructure/mailer/`): `MailConfigService`, `ResendMailProvider` (`resend@^6.43.0`), `SmtpMailProvider` (`nodemailer@^10.6.2` for local dev/Mailpit tests), and `MailerService`.

---

## 1. Provider Strategy & Free-Tier Constraint Analysis

- **Primary & Existing Provider:** **Resend (`MAIL_PROVIDER=resend`)** per user directive to use the existing Resend integration and discard Brevo.
- **Verified Resend Free Tier Limits:**
  - `3,000 emails/month` (`$0`, no credit card required).
  - **Strict `100 emails/day` cap** (resets `00:00 UTC`).
  - Supports PDF attachments (`< 40 MB` total request ceiling; keep single statement PDF `< 5 MB`) and external delivery (`Gmail`, `Rediffmail`, `Yahoo`, `Outlook`) once custom domain `SPF`/`DKIM`/`DMARC` DNS records are verified.
  - Note: Resend real-time webhook endpoints (`DELIVERED`, `BOUNCED`) may require paid tiers depending on Resend's current plan limits. **Fallback:** Treat `Resend` API acceptance strictly as **`ACCEPTED`** (never prematurely `DELIVERED`!), parse `email.delivered` / `email.bounced` webhook payloads cleanly whenever webhook access is enabled, and allow admins to view `ACCEPTED` vs `SENT` / `DELIVERED` / `BOUNCED` honestly.
- **Handling 100–200 Monthly Recipients Safely Within Resend's `100/day` Cap:**
  - `email-delivery.processor.ts` enforces a configurable daily ceiling (`RESEND_DAILY_SEND_LIMIT`, default `90` for monthly batches, reserving `10/day` headroom for Admin password resets & admission enquiry alerts!).
  - Recipients #1–#90 send cleanly on Day 1 (`ACCEPTED`); remaining queued jobs automatically receive `next_run_at = next UTC midnight + 5 min` (`RETRY`), and `financial-email-scheduler.yml` finishes #91–#180 cleanly on Day 2 — **zero dropped recipients, zero credit card, zero Brevo required**.

---

## 2. Guardian Email Verification & Eligibility Rules (Strict Fail-Closed)

Never assume a non-empty `patient_admissions.guardian_email` is verified or permitted!

### 2.1 Recipient Eligibility Filter (Must Satisfy ALL Conditions)
1. Patient exists and either:
   - Regular Monthly Statement: `admission_status IN ('Admitted', 'Active', 'Follow-Up')`, OR
   - Post-Discharge Activity / Final Settlement: `isFinalSettlement = true` OR patient has unsettled balance / new transactions after `last_settled_cutoff_at`.
2. `guardian_email` is present and syntactically valid.
3. **`guardian_email_verified = TRUE`** (`guardian_email_verified_at IS NOT NULL`).
4. **`statement_email_excluded = FALSE`** (not opted out / excluded by Admin).
5. Target `PatientStatementVersion` has `artifact_status = 'READY'`.

### 2.2 Verification Workflows (Configurable Pending Confirmation)
- **Verification Reset Rule:** Changing `guardian_email` via Admission update or Admin Guardian management **atomically clears** `guardian_email_verified = FALSE`, `guardian_email_verified_at = NULL`, and `guardian_email_verification_note = NULL`.
- **Locked Flow — Authorised Admin Manual Verification Only (`admission:guardian:verify`):** An authorised Admin explicitly verifies a guardian email with a documented verification note/consent confirmation inside the Admin Portal (zero public self-verification link/endpoints needed), recorded immutably in `audit_logs`.
- **Exclusion / Opt-Out:** Admin can toggle **Exclude from Statement Delivery** with reason (`statement_email_excluded = TRUE`); immediately cancels any `PENDING` queued delivery jobs for that patient (`CANCELLED`).

---

## 3. Delivery Content & Direct PDF Attachment Policy (Locked)

- **Locked Email Format — Direct `< 5 MB` PDF Attachment (`Resend attachments`):** The worker streams the verified PDF bytes directly from private Supabase S3 (or `/tmp` before unlink) and attaches the `.pdf` cleanly to the Resend HTTPS API email payload so guardians can open and retain statements permanently inside Gmail/Rediffmail/Yahoo without expiring links. Private S3 URLs/credentials are **never** exposed in email content; Admin Portal downloads separately mint `60–300s` presigned URLs. Monthly guardian emails greet **`recipientNameSnapshot` (Guardian Name)** rather than the patient name.
- Email subject & body **MUST NEVER** mention clinical diagnosis, substance history, room/bed numbers, financial balances in plain text body, or private S3 credentials/permanent URLs.
- Use neutral, dignified phrasing: `"Monthly Account Statement Available — Bolpur Shanti Foundation (Ref: BSF-STMT-...)"`.

---

## 4. Email Idempotency & Auditable Resends

1. Database constraint (`uq_email_delivery_no_dup_initial`) blocks duplicate active `email_delivery_jobs` rows for the same `(statement_version_id, recipient_email_snapshot, resend_sequence)`.
2. Re-running a campaign or clicking **Retry Failed Deliveries** retries ONLY `FAILED` / `RETRY` rows and skips `ACCEPTED` / `SENT` / `DELIVERED`. Fresh re-runs on reissued versions (`reissue_existing`) or **Send Again** actions generate distinct audited `resendSequence` / version deliveries cleanly.
3. **Explicit Admin Resend (`finance:email:resend`):** Creates a **brand-new** `EmailDeliveryJob` row with `is_resend = TRUE`, `resend_sequence = max + 1`, `resend_reason`, `resend_authorized_by_id`, preserving all prior delivery records immutably alongside a `FINANCE_EMAIL_RESENT` audit log event.
4. **Planned Administrative Resend Alerts (`Phases C & F` — `NOT IMPLEMENTED` / `PARTIALLY IMPLEMENTED`):**
   - **`Outstanding Dues` Report Email (`Phase C`, `#10` Locked):** Currently `/api/v1/admin/finance/overview/email-super-admin` (`PARTIALLY IMPLEMENTED`) sends an HTML summary table to active `SUPER_ADMIN` addresses under `finance:read`. `Phase C` updates this to live-recomputed `due > 0` rows (`Patient Name`, `Guardian Name`, `Guardian Phone Number`, `Outstanding Amount`), active/discharged counts, duplicate-send cooldown, while preserving **`SUPER_ADMIN` & `ADMIN`** (`finance:read` or assignable permission) trigger access per `#10`.
   - **Daily Storage Alert Email (`Phase F`):** Daily `37 2 * * *` (`08:07 AM IST`) monitor emails `SUPER_ADMIN` (`BSF SYSTEM STORAGE ALERT — <SEVERITY>`) via Resend with DB & S3 category breakdown and PostgreSQL-persisted alert suppression/recovery tracking (`system_storage_alert_states`), sharing Resend's `10/day` operational headroom alongside monthly `90/day` billing batches.
