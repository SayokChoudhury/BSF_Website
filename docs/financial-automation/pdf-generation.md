# PDF Generation Design — `SF-REP-04` Off-VPS Pipeline

## 1. Template Inspection (`SF-REP-04` / `code.html`)

- **Verified Location:** `docs/ui-mocks/admin/stitch_patient_expense_report_template/code.html`
- **Confirmed Form Identifier:** Line 463 explicitly states `Form code: SF-REP-04` (`Patient Expense Report — Shanti Foundation`).
- **Existing Design Details:**
  - `A4 Portrait` (`794px` width, `min-height: 1123px`), `Inter` typography (400–800), tabular numerals (`font-variant-numeric: tabular-nums`).
  - Top 4-color gradient bar (`#0f766e -> #0d9488 -> #2563eb -> #d97706`).
  - Header banner (`#f0fdfa` -> `#eff6ff` with `#99f6e4` border): Circular `BSF` badge + `BOLPUR SHANTI FOUNDATION | De-addiction & Rehabilitation Centre | Estd. 2018 | Bolpur, Birbhum, West Bengal, India`, and dashed `#0d9488` top-right box (`centre-media-box`).
  - Title + amber pill (`Monthly / Fixed Period`).
  - Section 1 (Teal): Patient / Account Information grid (`Report period`, `Patient name`, `Patient ID`, `Opening balance (₹)`).
  - Section 2 (Emerald): Received Transaction Entries (`Date`, `Payment mode`, `Details / receipt no.`, `Amount (₹)`).
  - Section 3 (Blue): Expense Report Entries (`Date`, `Expense head`, `Details / bill no.`, `Amount (₹)`).
  - Section 4 (Amber): Totals & Reconciliation (`Total received (₹)`, `Total period expenses (₹)`, `Balance (₹)`).
  - Footer: `Authorised by` (`Bolpur Shanti Foundation, Bolpur, Birbhum - 731204, West Bengal`) + Confidentiality notice.

---

## 2. Technology Evaluation (Per Phase 2 Instructions)

| Option | Fidelity to `SF-REP-04` HTML | Memory Footprint | Execution Location | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Playwright + Chromium (`HTML-to-PDF`)** | **100% Native** — directly renders `SF-REP-04` HTML/CSS (`@page`, flexbox, borders, gradients, Hindi/Bengali/`₹` glyphs via bundled font) | `~250–500 MB` | **Off-VPS (`GitHub Actions` `ubuntu-latest`, `2 vCPU / ~7–8 GB RAM`)** (`CONCURRENCY=1`) | **PRIMARY RECOMMENDED ENGINE** for all worker-generated monthly, manual & discharge PDFs |
| **Puppeteer + Chromium** | 100% Native | `~250–500 MB` | Off-VPS | Viable, but repo **already standardizes on Playwright** (`apps/frontend` uses `@playwright/test`) — no extra browser stack needed |
| **`pdfkit` programmatic drawing** | Requires manually rewriting `code.html` CSS into X/Y draw coordinates | `~15–30 MB` | VPS or Worker | **Rejected (`DEC-07`):** Rebuilding `SF-REP-04` HTML in X/Y drawing code violates Phase 2 guidance. Ad-hoc Finance previews use unstored in-browser **HTML Preview + Print/Save PDF**, while official Monthly & Discharge PDFs render via **Playwright off-VPS**. |

---

## 3. Enhancements Implemented & Planned in `SF-REP-04` (`Milestones 4–9` vs `Phases D–E`)

> **Implemented State (`Milestone 4–9` + `1.70`):** Offline bundled `Inter` WOFF2 (`U+20B9` `₹`), top-left institutional **Favicon** badge with `BSF` alt fallback, conditional **Admission Patient Photograph** (omitted completely when absent), **Chairman Name & Signature** uploaded via `/admin/settings` rendered above `Authorised by`, `Previous Outstanding (₹)` (`Opening Balance` tile removed), `Current Total Expenses (₹)` label, separate `REFUNDED (₹)` reconciliation tile, and clean footer without redundant `Breakdown` column are **ALREADY IMPLEMENTED** in `statement-template.util.ts` & `playwright-pdf-renderer.service.ts`.

Remaining multi-page & optimisation enhancements:
1. **Strict Offline/Hermetic HTML Compilation (`IMPLEMENTED`):** Local bundled `Inter` WOFF2 `@font-face` rules with `page.route('**/*', abort)` SSRF isolation.
2. **Patient Photo Hydration (`IMPLEMENTED` — Privacy Separation `#5` Pending):** Fetches `patient_photo_key` from S3 with `4s` timeout in Node and embeds as `data:` URI; `Phase D`/`#5` moves patient photos out of public `bsf-*-media` into private storage.
3. **Extended Account Info & Totals (`IMPLEMENTED`):** Statement Number, Generation Date (IST), Version, Previous Outstanding, Current Total Expenses, Payments Received, Advances (`> 0`), Refunds (`REFUNDED (₹)`), Closing Balance / Outstanding.
4. **Multi-Page Pagination, Headers/Footers & Page Numbers (`IMPLEMENTED`):** Dynamic multi-page layout (`@page`, `thead { display: table-header-group; }`, `tr { break-inside: avoid; }`, `Page X of Y` footer).
5. **Indian Formatting & XSS Escaping (`IMPLEMENTED`):** `en-IN` grouping, `Asia/Kolkata` dates, strict HTML entity escaping.
6. **Non-Rasterised PDF Optimisation & Validation (`NOT IMPLEMENTED` — `PROPOSED Phase D`):** Target pipeline inserts `qpdf` / `Ghostscript` optimisation + structural PDF verification (`%PDF-`, pages > 0) **before** computing final SHA-256 and uploading to S3 (preserving readable vector text, fonts, tables, logos, signatures, and page breaks — never rasterising!).

---

## 4. Sequential Execution Pipeline on GitHub Actions (`CONCURRENCY=1`)

For each claimed `InvoiceJob` (max 1 concurrent Chromium page at a time):
1. Short PostgreSQL read of admission/finance profile, transactions in scope, and frozen `snapshotPayloadJson`.
2. Download patient photo bytes from S3 (`4s` timeout) and sanitize into data URI (omitting photo box if missing).
3. Compile hermetic `SF-REP-04` HTML in memory (HTML-escaped).
4. Write raw temp `.pdf` via Playwright `page.pdf()` to `/tmp/bsf-stmt-{uuid}.raw.pdf` (`javaScriptEnabled: false`).
5. ***(Planned Phase D)*** Run non-rasterised PDF optimisation (`qpdf` / `Ghostscript`) -> `/tmp/bsf-stmt-{uuid}.pdf` and validate PDF structure cleanly (preserving text/fonts/tables).
6. Compute **final SHA-256 checksum** and byte size of the **optimised** PDF (`/tmp/bsf-stmt-{uuid}.pdf`).
7. Stream upload `.pdf` directly from worker to private Supabase S3:
   - *Current (`Milestone 8` + `1.70`):* `invoices/{env}/{YYYY}/{MM}/{statementId}/{PATIENT_NAME}_{PATIENT_ID}_{YYYY}-{MM}_v{N}.pdf`
   - *Target (`Phase E`):* `invoices/{env}/{YYYY}/{MM}/<PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf` *(with sibling `discharge-settlement.pdf` pending Decision `#1`)*
8. Execute `HeadObjectCommand` verifying existence, size, and SHA-256 metadata.
9. Execute short PostgreSQL transaction updating `patient_statement_versions` (`artifact_status = 'READY'`), `patient_statements.latest_ready_version_id`, and `invoice_jobs.status = 'COMPLETED'`, **then (`Phase E`) prune prior physical monthly PDF versions by marking them `PURGED` and deleting old S3 objects only after replacement verification** *(retaining all DB financial & audit records)*.
10. In a `finally` block, unconditionally delete `/tmp/bsf-stmt-{uuid}*` and close Playwright page/context.

### 4.1 3-Calendar-Month Invoice Retention Lifecycle (`PROPOSED — Phase E`)
- Scheduled monthly purge workflow computes exact `Asia/Kolkata` `3-calendar-month` cutoff against `generatedAt` (`NOT` raw 90 days), runs `DRY_RUN=true` first, skips active `GENERATING`/`UPLOADING` and `PENDING`/`RETRY` `EmailDeliveryJob` references, deletes via Supabase Storage API (never direct `storage.objects` SQL), marks DB row `PURGED`, and keeps financial snapshots/checksums intact while disabling download links with an expired-document notice.
