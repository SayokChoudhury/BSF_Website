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

> **Implemented State (`Milestone 4–9` + `1.70` + `Phases D–E`):** Offline bundled `Inter` WOFF2 (`U+20B9` `₹`), top-left institutional **Favicon** badge with `BSF` alt fallback, conditional **Admission Patient Photograph** fetched via private `patient-photos/` storage (`#5`), Invoice Signatory (Authority) name and signature configured under `/admin/settings` → **Identity & Logo**, and designation rendered on its own line directly below the name above `Authorised by`; `Previous Outstanding (₹)` (`Opening Balance` tile removed), `Current Total Expenses (₹)` label, separate `REFUNDED (₹)` reconciliation tile, clean footer without redundant `Breakdown` column, off-VPS **`qpdf` non-rasterised PDF optimisation & structural validation (`Phase D`)**, and **patient-scoped S3 storage + post-verify pruning (`Phase E`)** are **IMPLEMENTED** in `statement-template.util.ts`, `playwright-pdf-renderer.service.ts`, and `invoice-s3.util.ts`.

The settings section is titled **Invoice Signatory (Authority)** and provides **Name of Authority**, **Designation**, and **Signature of the Authority** inputs. The invoice displays the designation on one line immediately below the authority name.

Implemented rendering & lifecycle pipeline:
1. **Strict Offline/Hermetic HTML Compilation (`IMPLEMENTED`):** Local bundled `Inter` WOFF2 `@font-face` rules with `page.route('**/*', abort)` SSRF isolation.
2. **Patient Photo Hydration (`IMPLEMENTED` — Private Boundary `#5` Active):** Fetches `patient_photo_key` from private `STORAGE_INVOICE_BUCKET` (`patient-photos/` prefix, falling back cleanly for unmigrated keys) with `4s` timeout in Node and embeds as `data:` URI.
3. **Extended Account Info & Totals (`IMPLEMENTED`):** Statement Number, Generation Date (IST), Version, Previous Outstanding, Current Total Expenses, Payments Received, Advances (`> 0`), Refunds (`REFUNDED (₹)`), Closing Balance / Outstanding.
4. **Multi-Page Pagination, Headers/Footers & Page Numbers (`IMPLEMENTED`):** Dynamic multi-page layout (`@page`, `thead { display: table-header-group; }`, `tr { break-inside: avoid; }`, `Page X of Y` footer).
5. **Indian Formatting & XSS Escaping (`IMPLEMENTED`):** `en-IN` grouping, `Asia/Kolkata` dates, strict HTML entity escaping.
6. **Non-Rasterised PDF Optimisation & Validation (`IMPLEMENTED` — `Phase D`):** `PlaywrightPdfRendererService` runs `qpdf` non-rasterised compression + structural `%PDF-` / trailer / min-bytes check **before** computing final SHA-256 and uploading to S3 (preserving readable vector text, fonts, tables, logos, signatures, and page breaks).

---

## 4. Sequential Execution Pipeline on GitHub Actions (`CONCURRENCY=1`)

For each claimed `InvoiceJob` (max 1 concurrent Chromium page at a time):
1. Short PostgreSQL read of `PatientFinanceProfile` / admission metadata, transactions in scope, and frozen `snapshotPayloadJson`.
2. Download patient photo bytes from private `STORAGE_INVOICE_BUCKET` (`4s` timeout) and sanitize into data URI (omitting photo box if missing).
3. Compile hermetic `SF-REP-04` HTML in memory (HTML-escaped).
4. Write raw temp `.pdf` via Playwright `page.pdf()` to `/tmp/bsf-stmt-{uuid}.raw.pdf` (`javaScriptEnabled: false`).
5. **(`Phase D` Active)** Run `qpdf` non-rasterised PDF optimisation -> `/tmp/bsf-stmt-{uuid}.pdf` and validate PDF structure cleanly (preserving text/fonts/tables).
6. Compute **final SHA-256 checksum** and byte size of the **optimised** PDF (`/tmp/bsf-stmt-{uuid}.pdf`).
7. Stream upload `.pdf` directly from worker to private Supabase S3 under patient- & episode-scoped paths (`Phase E`, `#1`, & `2026-12-26`):
   - `invoices/{env}/{YYYY}/{MM}/<PATIENT_NAME>_<PATIENT_ID>/ep<N>/monthly-statement.pdf` *(monthly statements)*
   - `invoices/{env}/{YYYY}/{MM}/<PATIENT_NAME>_<PATIENT_ID>/ep<N>/discharge-settlement.pdf` *(sibling final settlement PDF, never overwritten by monthly runs or other episodes)*
   - `invoices/{env}/{YYYY}/{MM}/<PATIENT_NAME>_<PATIENT_ID>/ep<N>/custom-<START>_<END>.pdf` *(custom-range per-episode statements)*
   - *(Only `production` or `preprod` is ever written under `invoices/`; any manual `invoices/prod/` directory is legacy/external and outside automated retention scans. Legacy non-`ep<N>` S3 keys remain readable via DB `storageKey` until superseded or purged. Superseded version pruning scopes strictly by `episodeId` so sibling episodes in the same month are never pruned.)*
8. Execute `HeadObjectCommand` verifying existence, size, and SHA-256 metadata.
9. Execute short PostgreSQL transaction updating `patient_statement_versions` (`artifact_status = 'READY'`), `patient_statements.latest_ready_version_id`, and `invoice_jobs.status = 'COMPLETED'`, **then (`Phase E`) prune prior physical PDF versions of the same statement type (matching `billingYearMonth`, or exact `periodStart`/`periodEnd` when `billingYearMonth` is null) by marking them `PURGED` and deleting superseded S3 objects with retry (3 attempts) only after replacement verification** *(retaining all DB financial & audit records)*.
10. In a `finally` block, unconditionally delete `/tmp/bsf-stmt-{uuid}*` and close Playwright page/context.

### 4.1 Final Discharge Settlement Guards (Re-Admitted Patients)
- Final Discharge Settlement PDF generation requires at least 1 financial transaction in PostgreSQL. For re-admitted patients (`previousTreatmentPeriods` non-empty), both the existence check and statement transaction snapshot are scoped strictly to the current treatment period (`transactionDate >= admissionDate`), and `admissionStatus = 'Discharged'` is updated only after validation and queueing succeed.

### 4.1 3-Calendar-Month Invoice Retention Lifecycle (`CURRENTLY IMPLEMENTED` — `Phase E`)
- Scheduled monthly purge workflow computes exact `Asia/Kolkata` `3-calendar-month` cutoff against `generatedAt` (`NOT` raw 90 days), runs `DRY_RUN=true` first, skips active `GENERATING`/`UPLOADING` and `PENDING`/`RETRY` `EmailDeliveryJob` references, deletes via Supabase Storage API (never direct `storage.objects` SQL), marks DB row `PURGED`, and keeps financial snapshots/checksums intact while disabling download links with an expired-document notice.

## 5. Optional per-page document watermark

The optional watermark is configured independently from site logo and Invoice Signatory media at `/admin/settings` > **Identity & Logo**. `site_identity.documentWatermarkMediaId` selects the Media Library image; `site_identity.documentWatermarkOpacity` stores a 0–30% opacity value and defaults to 8%. Missing, deleted, or zero-opacity media is omitted.

`loadStatementBrandingData` resolves the watermark for previews and statement jobs. `compileStatementHtml` emits a centered contain-fit fixed image behind report content. Chromium repeats fixed-position elements for multi-page PDF output. This shared template covers browser print previews, queued and archived downloads, manual batches, and scheduled/GitHub Actions jobs. Admission `.docx` exports use the same settings, convert media to PNG, and reference it from the default Word header with behind-text positioning, so it repeats on every page.

The watermark does not change snapshot amounts, statement versioning, file names, storage keys, retention, or invoice authority fields. As the setting lives in the existing JSON settings record, this addition requires no Prisma migration. See [Content Carousels and Document Watermarks](../content-carousels-and-document-watermarks.md) for the complete UI and test scope.
