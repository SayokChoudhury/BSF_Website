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

## 3. Enhancements to `SF-REP-04` for Multi-Page Production Compliance

Because official statements can span 10–150+ transactions cleanly without row clipping:
1. **Strict Offline/Hermetic HTML Compilation:** Remove `<link href="https://fonts.googleapis.com/...">` dependency inside Playwright worker renders; instead inline local bundled `Inter` WOFF2/TTF `@font-face` rules so rendering is 100% deterministic with zero external font network flakiness and native `₹` (`U+20B9`) support.
2. **Replace External Placeholder Image:** Read `patient_photo_key` from S3 (or inline fallback BSF monogram SVG if null/unreachable), normalize safely if needed (`sharp`), and embed as a `data:image/jpeg;base64,...` or `data:image/webp;base64,...` URI into `.centre-media-box` (`Patient Photo` / `Centre Image` per confirmed field spec).
3. **Extended Account Info & Totals:** Extend Section 1 & Totals cleanly within `SF-REP-04` aesthetic to include:
   - **Statement Number** (`BSF-STMT-...`), **Generation Date (IST)**, **Document Version** (`v1`), **Admission Status** / Discharge tag.
   - **Opening Balance**, **Previous Outstanding**, **Payments Received**, **Advances** (explicitly highlighted when `> 0`), **Bills & Charges**, **Other Expenses**, **Adjustments**, **Pending Amounts**, **Closing Balance / Outstanding**.
4. **Multi-Page Pagination, Headers/Footers & Page Numbers:**
   - Remove rigid `min-height: 1123px` page squeeze in `.page` when multi-page; use Playwright `page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: true, margin: { top: '18mm', bottom: '18mm', left: '10mm', right: '10mm' }, headerTemplate, footerTemplate })`.
   - Use CSS `thead { display: table-header-group; }`, `tr { break-inside: avoid; page-break-inside: avoid; }`, and `tfoot` / section `break-inside: avoid` for Totals & Authorised signature blocks so **zero table rows ever clip across page breaks**.
   - `footerTemplate` displays institutional confidentiality line, `Form code: SF-REP-04 | {statementNumber}`, and `Page <span class="pageNumber"></span> of <span class="totalPages"></span>`.
5. **Indian Formatting:**
   - Currency: `en-IN` grouping (`1,23,450.00`) prefixed with `₹` (`₹ 19,150.00`).
   - Dates: `DD MMM YYYY` (`01 Jan 2027 – 31 Jan 2027`) / `DD/MM/YYYY` in `Asia/Kolkata`.
6. **XSS / HTML Injection Hardening:** Every patient field, receipt reference, and transaction description MUST be HTML-escaped before template interpolation — **never** interpolate raw DB strings into HTML!

---

## 4. Sequential Execution Pipeline on GitHub Actions (`CONCURRENCY=1`)

For each claimed `InvoiceJob` (max 1 concurrent Chromium page at a time):
1. Short PostgreSQL read of `PatientAdmission`, transactions in scope, and frozen `snapshotPayloadJson`.
2. Download patient photo bytes from private/media S3 (timeout 4s; graceful fallback on failure) and sanitize into data URI.
3. Compile hermetic `SF-REP-04` HTML in memory (HTML-escaped).
4. Write `.pdf` via Playwright `page.pdf()` to a unique `/tmp/bsf-stmt-{uuid}.pdf` file (`setContent` -> `waitUntil: 'load'`).
5. Compute **SHA-256 checksum** and byte size of `/tmp/bsf-stmt-{uuid}.pdf`.
6. Stream upload `.pdf` directly from worker to private Supabase S3 (`invoices/{env}/{year}/{month}/{statementId}/version-{n}.pdf`) with `ContentType: application/pdf`.
7. Execute `HeadObjectCommand` (verifying existence & byte length / SHA-256 metadata matching).
8. Execute short PostgreSQL transaction updating `patient_statement_versions` (`artifact_status = 'READY'`, S3 metadata, `sha256_checksum`), `patient_statements.latest_ready_version_id`, and `invoice_jobs.status = 'COMPLETED'`.
9. In a `finally` block, unconditionally delete `/tmp/bsf-stmt-{uuid}.pdf` and close Playwright page/context.
