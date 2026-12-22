# Financial Calculation Rules & Accounting Semantics (Verified Against Existing Codebase)

> [!IMPORTANT]
> **Implementation Status (`2026-12-22`):** `Option A` BigInt paise calculations (`financial-statement-calculator.util.ts`), decimal-string `parseInrToPaise` (`finance-summary.util.ts`), `Asia/Kolkata` boundaries (`statement-period.util.ts`), and `DISCHARGE_FINAL` idempotent settlement are **`CURRENTLY IMPLEMENTED`**. Note: `createFinanceTransactionSchema` currently creates `[BILL, PAYMENT, ADVANCE, ADJUSTMENT, REFUND]` (commit `f0f0861` removed direct `EXPENSE` creation per owner request while keeping historical `EXPENSE` enum support in calculators/DB). Reusing `finance-summary.util.ts` cleanly for `Outstanding Dues`, **`PatientFinanceProfile` decoupling (`Phase B`)**, and **3-month post-discharge cleanup (`Phase J`)** is `PROPOSED`.

---

## 1. Exact Existing Semantics Discovered in `apps/backend`

### 1.1 Existing Prisma & DTO Schema
- **Prisma `FinanceTransactionType`:** `PAYMENT`, `BILL`, `EXPENSE`, `ADVANCE`, `ADJUSTMENT`, `REFUND`.
- **Current `createFinanceTransactionSchema` (`finance.dto.ts` lines 35–39):** Only permits `[BILL, PAYMENT, REFUND]` on create, while `updateFinanceTransactionSchema` and `PatientFinancePage.tsx` reference `EXPENSE`, `ADVANCE`, `ADJUSTMENT`.
- **Prisma `FinanceTransactionStatus`:** `PENDING`, `COMPLETED`, `CANCELLED`, `REFUNDED`.
- **Currency & DB Constraints:** Strictly `'INR'`, `DECIMAL(12,2)`, DB constraint `chk_finance_amount_positive CHECK (transaction_amount_inr > 0)`.

### 1.2 Exact Existing Formula in `finance-summary.util.ts` (Lines 92–173)
Currently, `computeFinanceSummary(rows)` classifies rows as:
1. `COMPLETED`:
   - `BILL` -> adds to `completedBilledInr`
   - `PAYMENT` or `ADVANCE` -> adds to `completedPaidInr`
   - `ADJUSTMENT` -> adds to `completedAdjustmentsInr`
   - `EXPENSE` -> adds to `completedExpensesInr`
   - `REFUND` -> adds to `refundedTotalInr` (`refundedCount++`)
2. `PENDING`:
   - adds to `pendingTotalInr` (`pendingCount++`)
   - `BILL` -> `pendingBilledPaise`
   - `PAYMENT` -> `pendingPaymentsPaise` *(Note: pending `EXPENSE`, `ADVANCE`, `ADJUSTMENT` are counted in `pendingTotalInr` but excluded from `pendingBilled`/`pendingPayments`)*
3. `CANCELLED`: adds to `cancelledTotalInr` (`cancelledCount++`), excluded from balance math.
4. `REFUNDED`: adds to `refundedTotalInr` (`refundedCount++`).

And currently computes:
```text
rawNetDue = pendingBilled + pendingPayments + refunded - completedPaid - completedAdjustments
balanceDueInr = max(0, rawNetDue)
advanceInr    = max(0, -rawNetDue)
```

### 1.3 Audit of Existing Code vs `SF-REP-04` & Business Requirements
Phase 0 uncovered **three critical discrepancies** between existing `finance-summary.util.ts`, `stitch_patient_expense_report_template/code.html` (`SF-REP-04`), and Phase 1 requirements:
1. **Float Pre-Conversion Risk:** `toPaise()` currently calls `Math.round(Number(rawAmount) * 100)`. We MUST replace this with **exact decimal-string / `BigInt` paise parsing** (`parseDecimalToPaise("1234.56") === 123456n`) — **zero floating-point arithmetic anywhere**.
2. **`COMPLETED BILL` and `COMPLETED EXPENSE` in Balance Formula:**
   - In existing `finance-summary.util.ts`, a `COMPLETED` `BILL` or `COMPLETED` `EXPENSE` does **not** add to `rawNetDue`, whereas `SF-REP-04` explicitly prints `Balance = Opening + Received − Expenses`.
   - Why? In BSF's Step 42B ledger, admins sometimes mark a bill `COMPLETED` meaning "settled/paid", OR mark an expense/charge `COMPLETED` meaning "incurred/finalized"! **This is an institutional accounting rule we CANNOT guess.**
3. **Creation Type Guard:** `createFinanceTransactionSchema` currently rejects `EXPENSE`, `ADVANCE`, `ADJUSTMENT` on `POST /api/v1/admin/finance` even though the admin UI (`PatientFinancePage.tsx`) and `schema.prisma` have all 6 enum values!

---

## 2. Proposed Deterministic Statement Calculation Model (For User Confirmation)

All monetary math executes server-side / inside the PostgreSQL worker using integer **paise (`BigInt`)** and converts to `Decimal(12,2)` at persistence and `Intl.NumberFormat('en-IN')` for display.

### 2.1 Billing Period Boundaries (`Asia/Kolkata` / `IST`, UTC+05:30)
- **Monthly Statement (`MONTHLY`):** Previous calendar month in `Asia/Kolkata`:
  - Example: Cron runs on `2027-02-01` IST -> `periodStart = 2027-01-01T00:00:00+05:30` (`2026-12-31T18:30:00Z`), `periodEnd = 2027-01-31T23:59:59.999+05:30` (`2027-01-31T18:29:59.999Z`).
- **Custom Range (`CUSTOM`):** Inclusive `[fromDate 00:00:00 IST .. toDate 23:59:59.999 IST]`.
- **Overall (`OVERALL`):** From earliest transaction / admission date through current timestamp.
- **Discharge Settlement (`DISCHARGE_FINAL`):** From either `admissionDate` (or last issued unsettled cutoff) through `dischargeDate 23:59:59.999 IST`.

### 2.2 Locked Statement Metrics (Option A — Unified Wallet Model Matching `SF-REP-04`)

For a given patient and `Asia/Kolkata` (`IST`) period `[T_start, T_end]`:
- **Opening Balance (`openingBalanceInr`):** Net balance of the patient's ledger computed identically over all non-cancelled transactions strictly prior to `T_start` (or carried from the preceding settled statement snapshot). Positive (`>= 0`) = remaining advance/credit; Negative (`< 0`) = prior outstanding due.
- **Inflows (`Received` in `SF-REP-04` Section 2):**
  - `Payments Received`: `PAYMENT` where `status = COMPLETED`
  - `Advances`: `ADVANCE` where `status = COMPLETED`
  - `Adjustments / Credits`: `ADJUSTMENT` where `status = COMPLETED`
  - `Total Payments (Received)`: `paymentsReceived + advances + adjustments`
- **Charges / Outflows (`Expenses` in `SF-REP-04` Section 3):**
  - `Bills & Charges`: Non-cancelled `BILL` (`status IN ('PENDING', 'COMPLETED')`)
  - `Expenses`: Non-cancelled `EXPENSE` (`status IN ('PENDING', 'COMPLETED')`)
  - `Refunds`: `REFUND` (`status IN ('COMPLETED', 'REFUNDED')`)
  - `Total Charges`: `bills + expenses + refunds`
  - `Excluded`: `CANCELLED` rows (never affect totals).
- **Closing Balance (`closingBalanceInr`):**
  - `Closing = Opening + TotalPayments(Received) − TotalCharges(Expenses/Bills/Refunds)`
  - If `Closing >= 0` -> Remaining Credit / Advance (`advanceInr = Closing`, `outstandingAmountInr = 0`).
  - If `Closing < 0` -> Outstanding Balance Due (`outstandingAmountInr = abs(Closing)`, `advanceInr = 0`).
- **Pending Amounts (`pendingAmountInr`):** Sum of `PENDING` non-cancelled rows tracked separately for operational visibility.

### 2.3 Implemented Type Creation, Timezone & `Outstanding Dues` Continuity (`2026-12-22`)
1. `createFinanceTransactionSchema` currently permits `[BILL, PAYMENT, ADVANCE, ADJUSTMENT, REFUND]` (while historical `EXPENSE` rows remain supported by `FinanceTransactionType` enum and calculators cleanly).
2. All `transaction_date` period filters resolve strictly in **`Asia/Kolkata` (`UTC+05:30`)**.
3. **Planned `Outstanding Dues` & Profile Decoupling (`Phases B–C, J`):** Both consolidated **`Outstanding Dues` (`due > 0`)** reporting and **Phase J post-discharge eligibility** MUST reuse `computeFinanceSummary` / `BigInt` paise arithmetic verbatim (zero parallel formulas, zero double-counting of pending/cancelled/refunded rows) and survive active admission archival via `PatientFinanceProfile`.

---

## 3. Discharge & Final Settlement Rules

1. When an admin initiates **Discharge & Final Settlement** (`POST /api/v1/admin/admissions/:patientName/discharge-settlement`):
   - Runs inside a serializable/locked PostgreSQL transaction.
   - Verifies patient status is `Discharged` (or transitions with `dischargeDate` cutoff), checks `last_settled_cutoff_at` and unique key `STMT:DISCHARGE:{patientId}:{dischargeDate}`. If already generated and no new unsettled/post-cutoff transactions exist, returns the existing settlement statement (**100% idempotent**).
   - Generates final settlement statement covering transactions up to `dischargeDate 23:59:59.999 IST`, preserving `PatientStatementVersion` (`isFinalSettlement = true`) and setting `last_settled_cutoff_at`.
2. **Post-Discharge Monthly Cron Rule:**
   - Regular scheduled monthly batch excludes `Discharged` patients **UNLESS** they have `outstandingAmountInr > 0` OR new non-cancelled transactions with `transactionDate > last_settled_cutoff_at`!
   - Discharged patients with `0` balance and no new transactions after discharge **never** receive duplicate monthly statements.

---

## 4. Historical Immutability & Versioning Rules

- Once a `PatientStatementVersion` reaches `READY`, its financial snapshot fields and S3 object key are **strictly read-only**.
- Subsequent edits/additions/cancellations in `patient_financial_transactions` **never** overwrite `version_number = 1`.
- Authorised admins (`finance:statements:regenerate`) must invoke explicit regeneration with a mandatory `regenerationReason`, creating `version_number = N + 1` while keeping all earlier PDF versions accessible in statement history and audit logs.
