# PROJECT CONTEXT — BOLPUR SHANTI FOUNDATION DIGITAL PLATFORM

> **Living Document:** This file captures the complete business, architectural, functional, ethical, and technical context of the Bolpur Shanti Foundation project derived from [problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt). Update this file continuously as decisions are confirmed, phases advance, schemas/APIs solidify, and verified institutional data is supplied.

---

## 1. PROJECT SNAPSHOT & STATUS

| Attribute | Value / Current State |
| :--- | :--- |
| **Project Name** | Bolpur Shanti Foundation Digital Platform |
| **Organisation** | Bolpur Shanti Foundation (De-addiction & Rehabilitation Centre) |
| **Established** | 2018 |
| **Primary Location** | Bolpur, Birbhum, West Bengal, India |
| **Project Type** | Full-Stack Web Application (Decoupled Frontend + Backend) |
| **Development Environment** | Cursor IDE / Antigravity Workspace (`d:\BSF Website`) |
| **Current Phase** | Pre-Production Active on Vercel + Railway (`Steps 0–57`, `Step 42B`, `Steps 62–64 Milestones 1–10`, and **`Phases B–J` Implemented & Backend/Frontend Unit+E2E Verified**); `Phase K` Pre-Prod Dry-Run & `Phase L` VPS Prod Rollout Remaining |
| **Context Version** | 1.75 |
| **Last Updated** | 2026-12-24 |
| **Primary Source Spec** | [docs/problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt) |

---

## 2. ORGANISATIONAL & DOMAIN CONTEXT

### 2.1 Identity & Mission

- **Bolpur Shanti Foundation** is a de-addiction and rehabilitation centre established in 2018.
- **Core Purpose:** Support individuals affected by substance addiction in rebuilding their lives through structured rehabilitation, counselling, guidance, and recovery-oriented support, while educating families on addiction and long-term recovery.
- **Digital Goal:** Build a trustworthy institutional presence, educate the public responsibly, simplify admission/support enquiries, and give authorised staff a secure CMS and enquiry management backend.

### 2.2 Non-Negotiable Ethical, Medical & Privacy Guardrails

Because the foundation operates in the de-addiction and rehabilitation sector, the following rules apply to every design, copy, database, and code decision:

1. **No Fabrication:** Never fabricate organisational history, registration numbers, staff credentials, medical qualifications, certifications, patient testimonials, or rehabilitation outcomes. Always use clearly marked placeholders until verified data is provided.
2. **Scope Boundary (Non-EHR):** Initial release is strictly an **institutional information, awareness, and enquiry platform**—not a clinical electronic health record (EHR) or patient-record management system.
3. **Minimal Data Collection:** Never collect sensitive medical histories, clinical diagnoses, or government ID numbers on public enquiry forms.
4. **Informed Consent:** Never publish identifiable patient photos, personal recovery stories, or testimonials without documented informed consent and authorisation.
5. **Medical Accuracy:** Medical/clinical claims or educational articles must be accurate, free of sensationalism or stigma, and reviewed by qualified professionals before publication. Any rehabilitation process page must clearly state it is **not** a substitute for an individual medical assessment.
6. **Confidentiality & Compliance:** Enquiry records must never be exposed publicly; enforce strict RBAC, encrypted transport, data retention/deletion rules, and alignment with applicable Indian data protection requirements (e.g. DPDP Act principles).

---

## 3. PROBLEMS ADDRESSED & CORE OBJECTIVES

### 3.1 Key Problems Identified

1. **Limited Digital Visibility:** Difficulty discovering the foundation via search engines and local searches.
2. **Fragmented Information:** Need for centralised presentation of background, history (since 2018), mission/vision, services, facilities, staff, activities, and contacts.
3. **Pre-Admission Guidance Gap:** Individuals and families need reliable, compassionate information on addiction, admission procedures, and family involvement before reaching out.
4. **Inefficient Enquiry Handling:** Need for a centralised workflow to receive and track enquiries from patients, families, volunteers, donors, social workers, and partners.
5. **Code-Dependent Updates:** Staff must be able to update pages, news, FAQs, staff, and media without developer intervention.
6. **Limited Digital Channels:** Need integrated web forms, phone links, WhatsApp, and official email channels.
7. **Institutional Transparency:** Need authentic, dignified digital presentation to build public trust.

### 3.2 Core Objectives

- Establish a professional, calm, dignified online identity.
- Improve search and local SEO discoverability in Bolpur / Birbhum / West Bengal.
- Provide structured, responsible educational and service information.
- Streamline admission, general, and donation enquiries with verified backend persistence.
- Deliver an independent, RBAC-secured administrative CMS and enquiry management system.
- Maintain modular architecture ready for future expansion.

---

## 4. TARGET USERS & ACCESS CONTROL

### 4.1 Public Users

- **Individuals Seeking Rehabilitation:** Need service clarity, admission process overview, contact options, and confidential enquiry submission.
- **Family Members & Guardians:** Need guidance on understanding addiction, family involvement, counselling support, and enquiry options.
- **General Visitors:** Need organisational overview, mission, announcements, and activity updates.
- **Donors & Supporters:** Need foundation impact context, authorised donation/support info (post-verification), and donation enquiry channels.

### 4.2 Administrative Users & RBAC Roles

Permissions must be enforced strictly on the backend server (never merely hidden in UI):

- **`SUPER ADMIN`:** Full system access; user account management; role & permission management; system & website configuration; full content/enquiry/media/staff access; audit log viewing & security monitoring.
- **`ADMIN`:** Website content management, enquiry management & follow-ups, media management, staff management, announcement & FAQ management, website settings management.
- **`CONTENT MANAGER`:** Page content, blog articles (draft/publish), gallery, announcements, FAQs, and media uploads/tagging.
- **`ENQUIRY MANAGER`:** View enquiries, update enquiry status, add follow-up notes, and permission-gated enquiry exports.

---

## 5. SYSTEM ARCHITECTURE & BOUNDARIES

### 5.1 Decoupled Two-Application Model

1. **Public Frontend Website:** Public-facing responsive web application. Communicates exclusively with the Backend REST API (`/api/v1/*`) via environment-configured base URLs. Has **zero** direct database or object storage access.
2. **Secure Backend Management Application:** Independent administrative interface + REST API service handling authentication, RBAC, CMS, enquiry workflows, media management, settings, and audit logs.

### 5.2 Application Independence Rules

- Separate source directories (`apps/frontend`, `apps/backend`) or separate repositories.
- Independent package management, build pipelines, environment variables (`.env.example`), and production deployments.
- Versioned REST API contracts (`/api/v1/*`) with strict CORS allowlisting.
- Frontend changes must not require backend rebuilds (unless API contracts change), and vice versa.

### 5.3 High-Level Architecture

```text
PUBLIC USERS
      |
      v
FRONTEND APPLICATION (Next.js / Public Website)
      |
      | HTTPS / Versioned REST API (/api/v1/*)
      v
BACKEND APPLICATION (Admin Panel + REST API)
      |
      +-----------------------+
      |                       |
      v                       v
POSTGRESQL DATABASE      OBJECT STORAGE
(Enquiries, Content,     (Approved Images
 RBAC, Audit Logs)        & Media Assets)

ADMINISTRATORS
      |
      | HTTPS (Authenticated Admin Session)
      v
BACKEND ADMIN PANEL -> BACKEND APIs & RBAC GUARD -> DATABASE & STORAGE
```

---

## 6. FUNCTIONAL SCOPE

### 6.1 Public Frontend Modules

| Module | Key Capabilities & Guardrails |
| :--- | :--- |
| **Homepage** | Navbar, Hero, Intro, Mission/Vision, Services overview, Why Choose Us, Awareness info, Facilities, Activities, Consent-verified Testimonials, Latest Announcements, Contact info, CTA, Footer |
| **About Us** | Intro, history since 2018, vision, mission, core values, objectives, management & institutional background |
| **Rehabilitation Services** | Dedicated pages for verified services only (de-addiction, individual/group/family counselling, behavioural support, lifestyle, awareness, aftercare) |
| **Rehabilitation Process** | 8-step informational journey (Enquiry -> Discussion -> Assessment -> Admission -> Planning -> Counselling -> Family engagement -> Follow-up) + medical assessment disclaimer |
| **Admission Enquiry** | Structured form (Name, Relationship, Phone, Email [opt], Contact Method, Category, Message, Consent checkbox); no sensitive medical history; spam protection; backend-confirmed receipt |
| **Our Team** | Authorised personnel (Name, Designation, Photo, Bio, verified Qualifications) managed via CMS |
| **Gallery** | Approved photos/videos of activities, events, infrastructure; strict patient privacy & consent enforcement |
| **News & Announcements** | Backend-managed institutional updates, events, awareness programmes, notices |
| **Donation & Support** | Support info & donation enquiry form; online payment gateway deferred until legal/financial verification |
| **Blog & Awareness** | Educational articles (addiction, recovery, family support, relapse prevention); professional review required for medical topics |
| **Contact Us** | Verified name, address, phone, email, Google Maps embed, contact form, WhatsApp link, office hours |
| **FAQs** | Categorised, backend-editable FAQ module |

### 6.2 Backend Management Modules

- **Authentication:** Login, secure logout, Argon2id/bcrypt password hashing, session management, secure password reset tokens, brute-force rate limiting, `HttpOnly`/`SameSite`/`Secure` cookies or hardened token strategy + CSRF protection.
- **Dashboard:** Real database metrics only (total/new/pending enquiries, counts by category, recent activities, published vs. draft content counts, recent admin actions). Never fabricate stats.
- **Enquiry Management:** Paginated listing, search, category/status/date filters, internal follow-up notes, permission-gated export, status lifecycle (`New` -> `Contacted` -> `Follow-up Required` -> `In Progress` -> `Resolved` -> `Closed`).
- **CMS:** Full CRUD + `Draft` / `Published` / `Unpublished` lifecycle + preview for pages, services, team, gallery, announcements, blog, FAQs, testimonials, and global settings.
- **Media Library:** Object-storage backed upload/replace/delete/preview, strict MIME & size validation, image optimisation, required `alt` text, categorisation, and consent flag.
- **Staff Management:** Profile CRUD, ordering, and publish toggles.
- **Website Settings:** Global name, logo, address, map coordinates, phones, emails, WhatsApp, social links, office hours, SEO defaults, footer, global banner.
- **Audit Logs:** Immutable activity trail covering auth events, content CRUD/publish, enquiry views/updates/exports, role/user changes, and settings updates.
- **Patient Admission Details Portal (`Step 42B` Admin-Only Module — `CURRENTLY IMPLEMENTED` with Planned Expansion):** Implemented in `/admin/admissions` for `SUPER_ADMIN` and `ADMIN`. Captures structured intake/clinical/discharge sections (`Patient Personal Information` including S3 WebP `Patient Photograph` currently uploaded to public `STORAGE_BUCKET` — privacy move to private `STORAGE_INVOICE_BUCKET` `patient-photos/` locked per Decision `#5`, `patient_mobile_number`, `guardian_phone_number` [per locked Decision `#11`, retaining current Pre-Prod columns with `emergency_contact_number` retired], `Guardian Email Address`, `Admission Information` with mandatory `Admission Status` [`Admitted`/`Active`/`Follow-Up`/`Discharged`], `Addiction History`, `Medical & Psychological History`, `Treatment & Counselling Records`, and `Discharge Information`) keyed by `PATIENT_NAME` (`patient_admissions` PK), with DB autocomplete search, dashboard counts (`Current` split by `Admitted`/`Active`/`Follow-Up` + `Discharged`), and `.txt`/`.docx`/`.csv` export. **Locked Expansion (`Phases H–I`):** Automatic client-side AES-256-GCM Backblaze B2 archiving (`bsf-patient-admission-archive-*`, `.sql.zst.enc` + encrypted JSON sidecar) on discharge, read-only `Admission Archive` viewer without active DB re-insertion, verified archive restore, and historical/discharged intake rules (`#7`).
- **Patient Account & Finance Management Portal (`Step 42B` + `Step 64` Admin-Only Module — `CURRENTLY IMPLEMENTED`, `Outstanding Dues` `PARTIALLY IMPLEMENTED`, Lifecycle Expansion `LOCKED`):** Implemented in `/admin/finance/*` for `SUPER_ADMIN` and `ADMIN`. Tracks patient financial entries strictly in **INR (`₹`)** linked via Foreign Key (`ON DELETE RESTRICT`) to `PATIENT_NAME` (`patient_admissions`), supporting `BILL`, `PAYMENT`, `ADVANCE`, `ADJUSTMENT`, and `REFUND` transactions (plus legacy `EXPENSE`), live autocomplete search, `.xlsx` workbook export, unstored `SF-REP-04` HTML print previews, versioned off-VPS Playwright PDF statements in private `bsf-*-invoices` S3 (`60–300s` presigned URLs), 1st-of-month IST schedulers (`10:30 AM` & `12:00 PM IST`), Resend (`<= 90/day` UTC) email campaigns, and **Patient Finance Overview (`/admin/finance/overview`)** (`PARTIALLY IMPLEMENTED` — `Phase C` tightens strict `due > 0` filtering and duplicate-send cooldown while permitting `SUPER_ADMIN` & `ADMIN` / assignable permission trigger per Decision `#10`). **Locked Lifecycle Expansion (`Phases B, D, E, F, G, H, J`):** `qpdf`/`Ghostscript` PDF optimisation, `3-calendar-month` invoice S3 expiry + `PURGED` DB state + sibling `monthly-statement.pdf` / `discharge-settlement.pdf` (`#1`), independent `Patient Finance Profile` decoupling, B2-backed encrypted finance archival before 3-month post-discharge PostgreSQL cleanup (`#6`), daily Supabase DB/storage monitoring (`37 2 * * *` / `08:07 AM IST`, `500 MB` / `1000 MB` configurable `#9`), and 5 daily + 1 monthly (`6` max) database backup retention (`#8`).

---

## 7. TECHNICAL, DATA & API CONTEXT

### 7.1 Confirmed Technology Stack

- **Repository Layout (`DEC-01`):** Independent app workspaces (`apps/frontend`, `apps/backend`) inside one repo with separate dependencies, builds, `.env`, and deployments
- **Frontend:** Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui
- **Backend (`DEC-02`):** Node.js, TypeScript, NestJS REST API + co-hosted React/Vite Admin SPA (`/admin`), OpenAPI/Swagger
- **Authentication (`DEC-03`):** Argon2id password hashing + DB-backed `HttpOnly` Secure session cookies + CSRF protection
- **Database & ORM:** PostgreSQL 16 + Prisma ORM (versioned migrations + seed scripts)
- **Validation:** Zod / DTO validation schemas
- **Object Storage (`DEC-08` Confirmed):** Supabase Storage S3-compatible interface for public website media (`bsf-preprod-media` / `bsf-prod-media` retained; VPS media migration explicitly **DEFERRED**) and isolated private invoice PDFs (`bsf-preprod-invoices` / `bsf-prod-invoices`); dedicated Backblaze B2 (`bsf-db-backups-preprod` / `bsf-db-backups-prod`, plus proposed `bsf-patient-admission-archive-*`) for encrypted backups & proposed patient archives. Local dev uses RustFS.
- **Testing & QA:** Vitest (unit/integration), Supertest (API/RBAC), Playwright + `@axe-core/playwright` (E2E/accessibility)
- **Hosting (`DEC-04`):** Phase 1 Pre-Production: Public Frontend on Vercel (`https://bsf-website-woad.vercel.app/`), Backend + Admin UI on Railway (`https://bsf-api-preprod.up.railway.app/`), Managed PostgreSQL on Supabase (`ap-northeast-1`); Phase 2 Production: Hostinger KVM 1 `1 vCPU / 4 GB RAM / 50 GB NVMe` Ubuntu VPS (4 TB bandwidth; India location if available; optional 1–2 GB emergency swap; single-vCPU sequential workload limits) (`apps/frontend` + `apps/backend` + `/admin` via PM2 & Nginx SSL), separate Free Asia Managed PostgreSQL (`bsf-prod`), Supabase Storage (`bsf-prod-media` / `bsf-prod-invoices`), Backblaze B2, Resend HTTPS Email, and GitHub Actions off-VPS workers.
- **Production target amendment (2026-12-24):** GoDaddy production hosting was not provisioned. The approved Phase 2 target is now **Hostinger KVM 1 (1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth)**; select India location if available. Preserve external managed PostgreSQL, Supabase Storage, Backblaze B2, Resend, and GitHub Actions workers.

### 7.2 Logical Database Entities (PostgreSQL)

1. `admin_users`
2. `roles`
3. `permissions`
4. `role_permissions` & `user_role_assignments`
5. `auth_sessions` & `password_reset_tokens`
6. `website_pages` / `page_sections`
7. `services`
8. `enquiries`
9. `enquiry_follow_ups`
10. `staff_members`
11. `gallery_items`
12. `testimonials` (consent-verified)
13. `announcements`
14. `blog_articles`
15. `faq_categories` & `faqs`
16. `media_assets`
17. `website_settings`
18. `audit_logs`
19. `patient_admissions` *(Admin-only Step 42B table keyed by `PATIENT_NAME` storing Patient Personal, Admission, Addiction History, Medical/Psychological, Treatment/Counselling, and Discharge fields)*
20. `patient_financial_transactions` *(Admin-only Step 42B table linked via `PATIENT_NAME` FK storing INR transactions, pending/settled check states, and cancelled/refunded flags)*
21. `patient_admissions` *(extended for verified guardian emails, opt-out & discharge cutoff)*, `invoice_batches`, `patient_statements`, `patient_statement_versions`, `invoice_jobs`, `email_campaigns`, and `email_delivery_jobs` *(Step 64 / Milestones 1–12 Admin-only durable queue, immutable PDF statement versions & guardian email tracking; see `docs/financial-automation/database-design.md`)*

*Standards:* Consistent PKs (UUID/identity), FKs with explicit referential actions, indexes on lookup/filter fields, unique constraints (emails, slugs, role names), `created_at`/`updated_at`/`deleted_at` timestamps, and defined retention policies.

### 7.3 REST API Resource Groups (`/api/v1/*`)

- `/api/v1/health` — Health & DB connectivity
- `/api/v1/auth` — Auth, sessions, password reset
- `/api/v1/pages` — Public/CMS pages
- `/api/v1/services` — Services
- `/api/v1/enquiries` — Public `POST` & admin management
- `/api/v1/staff` — Team profiles
- `/api/v1/gallery` — Consent-approved media items
- `/api/v1/announcements` — News & notices
- `/api/v1/blog` — Awareness articles
- `/api/v1/faqs` — FAQ categories & items
- `/api/v1/media` — Media upload & asset library
- `/api/v1/settings` — Global site settings
- `/api/v1/admin` — Dashboard stats, RBAC user/role management, audit logs, Step 42B `admin/admissions` & `admin/finance` CRUD/query/export endpoints, and Step 64 financial statements, batches, discharge settlement, Admin guardian verification, and Resend email campaigns (`/api/v1/admin/finance/*`, `/api/v1/webhooks/email/resend`)

### 7.4 Quality, UI/UX & Non-Functional Standards

- **Design Tone:** Calm, warm, clean, dignified, trustworthy, human-centred; avoid hospital/commercial or sensationalist aesthetics.
- **Accessibility:** WCAG 2.2 AA (semantic HTML, keyboard navigation, focus states, colour contrast, form labels, `alt` text, `prefers-reduced-motion`).
- **Performance:** Optimised images/fonts, code splitting, lazy loading, caching, strong Core Web Vitals (LCP, INP, CLS).
- **Security:** HTTPS, CSP & security headers, strict CORS allowlist, rate limiting, CSRF protection (if cookie-based), OWASP Top 10 mitigations, zero committed secrets.
- **SEO:** Dynamic metadata, canonical URLs, `sitemap.xml`, `robots.txt`, Open Graph, JSON-LD structured data (where verified), local Bolpur/Birbhum SEO.

---

## 8. EXECUTION RULES & DEVELOPMENT ROADMAP

### 8.1 Mandatory Pre-Code Rule

Per Section 18 of `problemStatement.txt`:
- **Do not** immediately generate full application code.
- First read and analyse requirements, identify missing information, and produce a **Technical Planning Report** (architecture, confirmed stack, app boundaries, DB schema, API contracts, folder structures, roadmap, and assumptions for approval).
- Proceed phase by phase only after plan approval.

### 8.2 Phase Tracker

- [ ] **Phase 1: Requirement Analysis** — Collect verified inputs, finalise modules, align stakeholders & roles
- [ ] **Phase 2: System Architecture** — Finalise stack, repo layout, API contracts, auth/CORS strategy, DB schema
- [ ] **Phase 3: UI/UX Development** — Design system, tokens, responsive wireframes, accessible component specs
- [ ] **Phase 4: Frontend Development** — Public pages, navigation, API integration, validated enquiry forms
- [ ] **Phase 5: Backend Development** — Auth, RBAC, dashboard, CMS, enquiry, media, staff, FAQ, audit logs
- [ ] **Phase 6: Database Integration** — Schema, migrations, seed scripts, referential integrity verification
- [ ] **Phase 7: Integration** — Cross-environment frontend-backend wiring, CORS/auth & end-to-end journey verification
- [ ] **Phase 8: Quality Assurance** — Functional, API, responsive, WCAG 2.2 AA, security, performance, regression testing
- [ ] **Phase 9: Deployment** — Independent frontend/backend deploys, managed DB & storage, SSL, domains, env vars
- [ ] **Phase 10: Production Verification** — Live page/SEO check, `/api/v1/health`, live enquiry & RBAC tests, backups & monitoring

---

## 9. OPEN DECISIONS, ASSUMPTIONS & VERIFICATION TRACKER

Update this table as stakeholders confirm facts and architectural choices are locked in:

| ID | Category | Item / Question | Status | Resolution / Notes |
| :--- | :--- | :--- | :--- | :--- |
| `DEC-01` | Architecture | Repository layout: Monorepo (`apps/frontend`, `apps/backend`) vs. two separate Git repos | Approved | Two independent folders inside this workspace (`apps/frontend`, `apps/backend`) with separate deps, envs, and deploys |
| `DEC-02` | Architecture | Backend choice: NestJS + separate Admin UI vs. Next.js backend+admin app | Approved | Option A: NestJS REST API + co-hosted React/Vite Admin SPA (`/admin`) |
| `DEC-03` | Auth | Session cookie strategy vs. JWT/refresh-token across separate frontend/backend origins | Approved | `HttpOnly` Secure session cookies (`auth_sessions` in PostgreSQL) + CSRF protection (custom domain + `admin.` subdomain) |
| `DEC-04` | Infra | Target hosting providers & two-phase rollout strategy | Approved | **Phase 1 (Pre-Production):** Vercel (Frontend) + Railway (Backend + Admin UI) + Separate Free Asia Managed PostgreSQL (Supabase `ap-south-1`/`ap-southeast-1` or Prisma Postgres `ap-southeast-1`, No Card) + Storage; **Phase 2 (Production, post-sign-off):** Hostinger KVM 1 VPS (1 vCPU / 4 GB RAM / 50 GB NVMe; Ubuntu + Nginx/SSL + PM2 for apps only) + Separate Production Free Asia Managed PostgreSQL (`bsf-prod`, No Card) + Object Storage (`docs/deploymentPlan.md`) |
| `INF-01` | Institutional | Official registered name, legal/trust registration info, verified history, vision/mission | Use Placeholder | Approved `[PLACEHOLDER]` mode (keep Bolpur Shanti Foundation, Estd. 2018; populate verified text later in CMS) |
| `INF-02` | Contact | Verified Bolpur address, office hours, phone(s), email(s), WhatsApp number, map link | Use Placeholder | Approved `[PLACEHOLDER]` mode (keep Bolpur, Birbhum, West Bengal; placeholder phone/WhatsApp/email/map until verified) |
| `INF-03` | Services | Verified list of offered rehabilitation/counselling services & clinical availability | Use Placeholder | Approved `[PLACEHOLDER]` non-clinical draft services from `problemStatement.txt` until verified |
| `INF-04` | Team & Media | Verified staff profiles/qualifications, brand logo, consent-approved photos/testimonials | Use Placeholder | Approved `[PLACEHOLDER]` mode; keep unverified qualifications and unconsented testimonials hidden |
| `INF-05` | Legal/Donations | Whether donation details/bank info are authorised for Phase 1 + privacy policy text | Use Placeholder | Show donation enquiry form only (`bankDetailsAuthorized: false`) + standard draft privacy/disclaimer text |
| `DEC-05` | UI/UX & Mocks | Alignment of Stitch UI mocks (`docs/ui-mocks`) with backend contracts, palette, and non-EHR guardrails | Approved | Option A across all 5 checks: (1) strip EHR/MFA/HIPAA/PDF/newsletter widgets; (2) use `#F8FAF9` warm off-white + `#FFFFFF` cards + `#1E5F5B` teal palette (`DESIGN.md` prose / §6.3) and fix header/table/logo UI defects; (3) align Media (`5 MB`), 6-section `/admin/settings`, `/admin/users`, and read-only `/admin/audit-logs` strictly to backend APIs; (4) build missing Admin/Public screens directly in code matching the approved design system; (5) keep `[PLACEHOLDER]` copy & separate `/donate` + `/faq` routes, populating verified foundation content via Admin CMS later |
| `DEC-06` | Operations & Resilience | Zero-cost, no-credit-card PostgreSQL inactivity keepalive polling & encrypted database backup/restore architecture | Approved | **Keepalive Polling:** Free GitHub Actions scheduled workflow (`.github/workflows/db-keepalive.yml`, every 12h, or free `cron-job.org` / UptimeRobot HTTP probe) calling `GET /api/v1/health` (`SELECT 1`, `Cache-Control: no-store`) to prevent free-tier DB inactivity pause without burning compute hours. **Backup & Restore (No Credit Card Required):** Streaming AES-256-GCM encrypted `pg_dump --format=custom` backups uploaded to a **private Backblaze B2 bucket** (`10 GB` always-free, **no credit card required** for private buckets, S3-compatible — with private Supabase Storage `1 GB` free or GitHub Actions artifacts `500 MB` free as zero-card alternatives) via `apps/backend` backup/restore scripts + GitHub Actions daily schedule + monthly automated restore-drill into ephemeral CI PostgreSQL (`docs/architecturePlan.md` §9.3, `docs/implementationPlan.md` Steps 62–63). |
| `DEC-07` | Finance PDF & Monthly Email | Off-VPS Playwright `SF-REP-04` HTML-to-PDF, Private Supabase S3 Storage, PostgreSQL `SKIP LOCKED` Queue & Verified Guardian Email Automation (Step 64 / Milestones 1–12) | Approved (Phase 0 Locked 2026-12-15) | Complete specification in `docs/financial-automation/`. **Locked Decisions:** (1) Option A Wallet model (`Closing = Opening + Completed Payments/Advances/Adjustments − All Non-Cancelled Bills/Expenses/Refunds`, all 6 transaction types enabled [later DTO adjusted to exclude `EXPENSE` on create in commit `f0f0861`], `BigInt` paise in `Asia/Kolkata`); (2) Resend-only (`RESEND_DAILY_SEND_LIMIT=90` daily rollover, zero Brevo); (3) Hybrid storage (monthly cron & final settlements archived in private Supabase S3 `bsf-preprod-invoices` [`ap-northeast-1`] / `bsf-prod-invoices` with `60–300s` presigned Admin downloads; ad-hoc Custom/Overall Finance views unstored via instant `SF-REP-04` HTML preview/print); (4) Admin manual guardian verification only (`admission:guardian:verify`, auto-reset on email change, zero public token endpoints); (5) Direct `< 5 MB` PDF attachments via Resend; (6) Public GitHub repo (`unlimited` runner min) approved for non-APAC transient Playwright execution (`CONCURRENCY=1`) with strict zero-PII workflow logs; (7) Verified custom domain `MAIL_FROM` + `ap-northeast-1` Pre-Prod buckets (`Milestone 11`). |
| `DEC-08` | Public Media Storage | Retain Supabase Storage for all public website media vs migrating public media (~12–24h basic / ~24–40h full) onto Hostinger KVM 1 50 GB NVMe VPS | Confirmed (`2026-12-22`) | **DECISION: Retain Supabase Storage for public media. VPS media migration deferred for future consideration.** All CMS media, gallery, announcements, services, staff portraits, and branding remain on Supabase `bsf-preprod-media` / `bsf-prod-media`. Patient photographs currently also upload to `STORAGE_BUCKET` (`admissions/patients/`) — migrating patient photos to a private bucket is tracked separately as Unresolved Decision `#5`. |
| `DEC-09` | Expansion Roadmap (`Phases A–L`) | Phone schema (`#11`), `Outstanding Dues` report & email, PDF/image optimisation, 3-mo invoice retention + `PURGED`, sibling monthly/discharge PDFs, Patient Finance decoupling, B2 admission archive (`.sql.zst.enc` + JSON sidecar), read-only viewer & restore, B2-backed 3-mo finance cleanup, daily DB/S3 monitor (`37 2 * * *`), `5 daily + 1 monthly` backups | **Locked (`2026-12-22`)** | All 11 expansion decisions (`#1–#11`) explicitly approved by owner; documented in **§9.1** & **§9.2** below. Ready for controlled Phase B–L implementation when authorised. |

### 9.1 Architectural Decision Register (Current Status vs Target Position)

| Decision Area | Target Position | Implementation State | Notes & Cross-Reference |
| :--- | :--- | :--- | :--- |
| Public media storage (`bsf-*-media`) | **CONFIRMED:** Continue Supabase Storage | `CURRENTLY IMPLEMENTED` | Zero migration work in `Phases B–L` |
| VPS public media migration | **DEFERRED** (12–24h / 24–40h saved for future) | Deferred | Excluded from active estimates (`DEC-08`) |
| Patient photographs storage boundary | Move `admissions/patients/*` into private `STORAGE_INVOICE_BUCKET` (`patient-photos/` prefix) + signed/proxied UI access (`#5`) | `CURRENTLY IMPLEMENTED` (`Phase D`) | RBAC proxy `GET /api/v1/admin/admissions/:patientName/photo` + `npm run migrate:patient-photos` CLI |
| Patient & Guardian phone columns (`#11`) | **LOCKED:** Keep current Pre-Prod `patientMobileNumber` + `guardianPhoneNumber`; Emergency Contact remains removed | `CURRENTLY IMPLEMENTED` | Verified across `PatientFinanceProfile`, `PatientArchiveIndex`, exports & `Outstanding Dues` |
| Outstanding dues report & email (`#10`) | **LOCKED:** Strict `due > 0` active/discharged view; `SUPER_ADMIN` & `ADMIN` (via `finance:read` / assignable permission) can email `SUPER_ADMIN` | `CURRENTLY IMPLEMENTED` (`Phase C`) | Strict `> 0` filter, `PatientFinanceProfile` decoupling & 5-min duplicate-send cooldown |
| PDF optimisation (`qpdf` / Ghostscript) | **REQUIRED** off-VPS before final SHA-256 & S3 upload | `CURRENTLY IMPLEMENTED` (`Phase D`) | `PlaywrightPdfRendererService` runs `qpdf` + `%PDF-` / trailer / bytes validation before SHA-256 |
| Announcement Banner UI bug | **REQUIRED:** Compact strip with visible right-aligned `object-cover` thumbnail | `CURRENTLY IMPLEMENTED` (`Phase D`) | `AnnouncementBanner.tsx` responsive strip with right-aligned thumbnail & graceful fallback |
| Invoice retention & sibling PDFs (`#1`) | **LOCKED:** `3 calendar months` (`generatedAt`, IST); keep `monthly-statement.pdf` & `discharge-settlement.pdf` sibling files; mark superseded/expired `PURGED` | `CURRENTLY IMPLEMENTED` (`Phase E`) | `invoice-retention-purge.yml` (`15 21 2 * *`, `DRY_RUN=true` default) + post-verify pruning |
| Patient finance & admission decoupling | **REQUIRED:** Stable `PatientIdentity`, `PatientFinanceProfile`, `AdmissionEpisode`, `PatientArchiveIndex` | `CURRENTLY IMPLEMENTED` (`Phase B`) | Migration `20261223000000_phase_b_finance_profile_and_archive_schema` + DB sync trigger |
| Admission archive (`#2`, `#3`) | **LOCKED:** Private B2 (`bsf-patient-admission-archive-*`), Approach A patient SQL + `zstd` encrypted via AES-256-GCM + dedicated `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (key-ID header) | `CURRENTLY IMPLEMENTED` (`Phase H`) | Deletes active DB row strictly after B2 + checksum verification; reconcile workflow `0 22 * * 6` |
| Archived patient viewer & restore (`#4`) | **LOCKED:** Paired encrypted JSON sidecar decrypted in backend memory for read-only viewing + verified B2-cleanup Restore | `CURRENTLY IMPLEMENTED` (`Phase I`) | `/admin/admissions/archives` + `admission:archive:read`/`restore` RBAC permissions |
| Historical / inconsistent dates (`#7`) | **LOCKED:** Block new invalid/missing dates; flag legacy anomalies `NEEDS_REVIEW` without auto-guessing | `CURRENTLY IMPLEMENTED` (`Phase H`) | Admission validation + legacy anomaly safeguards |
| Finance retention & cleanup (`#6`) | **LOCKED:** Export & encrypt settled patient ledger to private B2 first, then delete settled PostgreSQL rows `>= 3 cal. months` post-discharge (preserving `audit_logs`) | `CURRENTLY IMPLEMENTED` (`Phase J`) | `finance-retention-cleanup.yml` (`45 21 2 * *`, `DRY_RUN=true` default) |
| Daily Supabase DB & S3 monitor (`#9`) | **LOCKED:** Daily `37 2 * * *` (`08:07 AM IST`); configurable `500 MB` (`70/80/90%`) & `1000 MB` (`60/70/80%`) defaults verified against live Usage pre-alert | `CURRENTLY IMPLEMENTED` (`Phase F`) | `storage-usage-monitor.yml` + PostgreSQL-persisted `system_storage_alert_states` cooldown/recovery |
| Backup retention & normal restore (`#8`) | **LOCKED:** Retain **5 latest daily + 1 monthly snapshot (6 objects max)** (`BACKUP_RETENTION_DAYS=5, WEEKS=0, MONTHS=1`), paired `.meta.json` prune, `--latest` manifest verify | `CURRENTLY IMPLEMENTED` (`Phase G`) | Enforced in `db-backup.yml` & `backup.service.ts` + verified unit suite |

### 9.2 Locked Decisions Register (`#1–#11` — Owner Approved `2026-12-22`)

All 11 architecture/policy questions have been answered individually by **Sayok** (full trade-offs in [`architecturePlan.md` §13.3](file:///d:/BSF%20Website/docs/architecturePlan.md#L734)):

1. **`#1` Statement Coexistence:** **Approved** — Keep `monthly-statement.pdf` and `discharge-settlement.pdf` as separate sibling files inside `<PATIENT_NAME>_<PATIENT_ID>/` so monthly runs never delete discharge settlements.
2. **`#2` Archive Format:** **Approved** — **Approach A**: deterministic patient-scoped plain SQL with schema-version header compressed via Zstandard (`.sql.zst`) inside `.sql.zst.enc`.
3. **`#3` Archive Encryption & Keys:** **Approved** — Client-side AES-256-GCM using dedicated `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (separate from `BACKUP_ENCRYPTION_KEY`) with key-ID header for rotation.
4. **`#4` Read-Only Archive Viewer:** **Approved** — Store paired AES-256-GCM encrypted JSON sidecar alongside `.sql.zst.enc` and decrypt transiently in backend memory (`<10 MB`) for fast read-only viewing.
5. **`#5` Patient Photo Privacy:** **Approved** — Migrate `admissions/patients/*` out of public `STORAGE_BUCKET` into private `STORAGE_INVOICE_BUCKET` (`patient-photos/` prefix) and serve Admin UI previews via authenticated backend proxy or `[60–300s]` signed URLs.
6. **`#6` 3-Month Finance Cleanup Policy:** **Approved** — Export & encrypt eligible settled patient finance ledgers to private Backblaze B2 **first**, then delete the PostgreSQL finance rows at `>= 3 calendar months` post-discharge (preserving immutable `audit_logs`).
7. **`#7` Historical Date Anomalies:** **Approved** — Enforce valid dates on all new saves (requiring `dischargeDate` for `Discharged` and blocking `dischargeDate < admissionDate`) and flag legacy anomalies `NEEDS_REVIEW` without guessing dates.
8. **`#8` Backup Retention Policy:** **Approved** — Retain **5 latest verified daily backups + 1 monthly snapshot (`6` objects max)** (`BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1`) for >5-day recovery protection.
9. **`#9` Supabase Quotas:** **Approved** — Use configurable `500 MB` DB (`70/80/90%`) and `1000 MB` S3 (`60/70/80%`) defaults in `Phase F`, verifying/adjusting against live Supabase Usage before enabling Production alerts.
10. **`#10` `Outstanding Dues` Email Authorisation:** **Approved** — Allow both `SUPER_ADMIN` and `ADMIN` (via `finance:read` or assignable permission) to trigger the `SUPER_ADMIN` summary email, while adding `> 0` filtering and duplicate-send cooldown in `Phase C`.
11. **`#11` Patient & Guardian Phone Schema:** **Approved** — Keep existing Pre-Prod columns (`patientMobileNumber` / `patient_mobile_number` and `guardianPhoneNumber` / `guardian_phone_number`), keeping Emergency Contact removed per prior direction and avoiding any redundant column rename migration.

---

## 10. CONTEXT EVOLUTION LOG

> **Author Attribution Rule:** All project changelog Author/actor entries use **`Sayok`** (never `"Antigravity"`).

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-01` | Sayok | Initial living `context.md` synthesised from `docs/problemStatement.txt`. |
| `1.1` | `2026-12-01` | Sayok | Completed Step 01: Locked `DEC-01`–`DEC-04` architectural, backend, auth, and hosting decisions. |
| `1.2` | `2026-12-01` | Sayok | Completed Step 02: Confirmed `[PLACEHOLDER]` strategy for `INF-01`–`INF-05` until verified data is supplied. |
| `1.3` | `2026-12-01` | Sayok | Completed Stage 0 (Step 03): Verified Node.js (`v26.14.0`), npm (`11.21.3`), Git (`2.56.1.windows.1`), and Docker (`29.10.1`). |
| `1.4` | `2026-12-01` | Sayok | Completed Step 04: Created `apps/frontend`, `apps/backend`, `.github/workflows`, `.gitignore`, and initialised Git repository. |
| `1.5` | `2026-12-01` | Sayok | Completed Step 05: Created `docker-compose.dev.yml` (`postgres:16-alpine`, `rustfs/rustfs:latest` replacing removed `minio/minio`, `axllent/mailpit`) and verified running containers & Mailpit (`200 OK`). |
| `1.6` | `2026-12-01` | Sayok | Completed Step 06: Initialised `apps/frontend` (Next.js 16.4.6, React 19, TypeScript, Tailwind CSS v4, shadcn/ui Radix, `lucide-react`, `zod`, `react-hook-form`, `@hookform/resolvers`), verified zero DB dependencies and `http://localhost:3000` (`200 OK`). |
| `1.7` | `2026-12-01` | Sayok | Completed Step 07: Initialised `apps/backend` (NestJS 12, TypeScript ESM, Vitest, Swagger, Helmet, Throttler, Argon2, Pino, Sharp, S3 SDK, Nodemailer), set default port `4000`, verified build/lint/test and `http://localhost:4000` (`200 OK`). |
| `1.8` | `2026-12-01` | Sayok | Completed Stage 1 (Step 08): Created `.env.example` and local `.env`/`.env.local` files for both apps with Zod startup validation; verified fail-fast on missing `DATABASE_URL` and clean startup when valid. |
| `1.9` | `2026-12-01` | Sayok | Completed Step 09: Installed Prisma `7.10.1` (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg`), configured `prisma.config.ts`, defined all 7 PostgreSQL enums in `prisma/schema.prisma`, and verified `prisma validate`. |
| `1.10` | `2026-12-01` | Sayok | Completed Step 10: Added Auth & RBAC models (`AdminUser`, `Role`, `Permission`, `RolePermission`, `UserRoleAssignment`, `AuthSession`, `PasswordResetToken`) to `prisma/schema.prisma` and verified `prisma validate`. |
| `1.11` | `2026-12-01` | Sayok | Completed Step 11: Added `Enquiry` and `EnquiryFollowUp` models to `prisma/schema.prisma` with consent, retention, assignee relations, and indexes; verified `prisma validate`, format check, build, and lint. |
| `1.12` | `2026-12-01` | Sayok | Completed Steps 13 & 12: Added Media/Settings/Audit models (`MediaAsset`, `WebsiteSetting`, `AuditLog`) first, then CMS/Content models (`WebsitePage`, `PageSection`, `Service`, `StaffMember`, `GalleryItem`, `Testimonial`, `Announcement`, `BlogArticle`, `FaqCategory`, `Faq`) with all relations resolved; verified `prisma validate` and formatting. |
| `1.13` | `2026-12-01` | Sayok | Completed Step 14: Created and applied migration `20261201104055_init_schema` with 5 ethical `CHECK` constraints and 5 partial indexes; generated Prisma Client (`7.10.1`) and verified all tables, constraints, indexes, build, and lint. |
| `1.14` | `2026-12-01` | Sayok | Completed Stage 2 (Step 15): Built idempotent `prisma/seed.ts` (4 roles, 15 permissions, Argon2id Super Admin, 6 settings, 7 pages, 10 sections, 2 FAQ categories, 6 draft placeholder FAQs); verified double-run idempotency in PostgreSQL. |
| `1.15` | `2026-12-01` | Sayok | Completed Step 16: Configured Helmet security headers, strict `FRONTEND_ORIGIN` CORS allowlist, `cookie-parser`, `nestjs-pino` PII-redacting logger, and global `@nestjs/throttler` rate limiting (`60 req/min`); verified build, lint, unit/e2e tests, and live HTTP headers. |
| `1.16` | `2026-12-01` | Sayok | Completed Step 17: Created `ResponseEnvelopeInterceptor`, `GlobalExceptionFilter` (HTTP, malformed JSON, Prisma `P2002`/`P2025`/`P2003`/`P2004`, safe 500 fallback), and `ZodValidationPipe` (`422` field details); registered globally in `AppModule` and verified all unit, E2E, and live HTTP checks. |
| `1.17` | `2026-12-01` | Sayok | Completed Step 18: Created global `PrismaModule`/`PrismaService` (`@prisma/adapter-pg`), `HealthController` (`GET /api/v1/health` running `SELECT 1`), and Swagger UI (`/api/docs` when `NODE_ENV !== 'production'`); verified unit/E2E tests and live endpoints. |
| `1.18` | `2026-12-01` | Sayok | Completed Step 19: Built append-only `AuditLogsModule`/`AuditLogsService` (with recursive password/token/PII metadata redaction and no update/delete methods), `@AuditAction(...)` decorator, and global `AuditLogInterceptor`; verified unit and PostgreSQL integration tests. |
| `1.19` | `2026-12-01` | Sayok | Completed Stage 3 (Step 20): Built global `MailerModule`/`MailerService` (password reset & PII-free enquiry alert emails via SMTP/Mailpit) and `RevalidationModule`/`RevalidationService` (graceful ISR webhook client); verified all unit/E2E tests and live Mailpit delivery. |
| `1.20` | `2026-12-01` | Sayok | Completed Step 21: Built `AuthModule` (`/api/v1/auth/login`, `/logout`, `/me`) with Argon2id verification, 5-attempt/min rate limit, 15-min lockout after 5 failures, SHA-256 `auth_sessions`, `HttpOnly` + `SameSite=Lax` cookies, CSRF cookie, and audit logging; verified unit and PostgreSQL E2E tests. |
| `1.21` | `2026-12-01` | Sayok | Completed Step 22: Added `/api/v1/auth/forgot-password`, `/reset-password`, and `/refresh` session rotation with 20-minute single-use SHA-256 reset tokens, Mailpit/SMTP email delivery, session revocation on reset, and audit logging; verified unit and PostgreSQL/Mailpit E2E tests. |
| `1.22` | `2026-12-01` | Sayok | Completed Step 23: Added `@RequirePermissions(...)`, `@CurrentUser()`, `AuthGuard`, `CsrfGuard` (Origin/Referer allowlist + constant-time `bsf_csrf` / `X-CSRF-Token` double-submit), and `RbacPermissionsGuard`; made `AuthModule` global and verified unit + PostgreSQL RBAC/CSRF E2E tests. |
| `1.23` | `2026-12-01` | Sayok | Completed Stage 4 (Step 24): Built `UsersRbacModule` (`GET/POST/PATCH/DELETE /api/v1/admin/users`, `PATCH /:id/roles`, `GET /api/v1/admin/roles`) with Argon2id hashing, self-deactivation/self-role-lock protection, session revocation on deactivate, and audit logging, plus `GET /api/v1/admin/audit-logs` with pagination and filters (`actorId`, `action`, `resourceType`, `from`, `to`); verified unit and PostgreSQL E2E tests. |
| `1.24` | `2026-12-01` | Sayok | Completed Step 25: Built global `StorageModule`/`ObjectStorageService` (`@aws-sdk/client-s3` for RustFS/R2/Supabase) and `MediaModule` (`/api/v1/admin/media` GET, POST, PATCH, DELETE) enforcing 5 MB limit, `file-type` magic bytes (`jpeg`/`png`/`webp`), `sharp` auto-orient/EXIF strip/1920px WebP conversion, published-reference delete protection, and audit logging; verified unit and live RustFS/PostgreSQL E2E tests. |
| `1.25` | `2026-12-01` | Sayok | Completed Step 26: Built `SettingsModule` (`GET /api/v1/settings/public`, `GET /api/v1/admin/settings`, `PATCH /api/v1/admin/settings/:key`) with per-key Section 4.3D Zod validation, `bankDetailsAuthorized` guard (`INF-05`), referenced `MediaAsset` validation/URL resolution, `WEBSITE_SETTING_UPDATED` audit logging, and `RevalidationService.revalidateTags(['settings'])`; verified unit and PostgreSQL E2E tests. |
| `1.26` | `2026-12-01` | Sayok | Completed Step 27: Built public `POST /api/v1/enquiries` endpoint (`EnquiriesModule`) with strict Zod consent/phone/email validation, `website` honeypot spam rejection (`400 SPAM_DETECTED`), `5 req / 10m / IP` throttle, transactional `BSF-YYYY-NNNNNN` reference code allocation, `consentAt` + 365-day `retentionExpiresAt` persistence, and PII-free Mailpit/SMTP staff alert; verified unit and PostgreSQL/Mailpit E2E tests. |
| `1.27` | `2026-12-01` | Sayok | Completed Step 28: Built `/api/v1/admin/enquiries` (`GET` list/search/filter, `GET /export` formula-safe CSV stream, `GET /:id` detail + timeline, `PATCH /:id` status/assignee, `POST /:id/follow-ups` transactional note + optional status transition) protected by `enquiry:read`/`enquiry:update`/`enquiry:export` RBAC permissions and audit logging; verified unit and PostgreSQL E2E tests. |
| `1.28` | `2026-12-02` | Sayok | Completed Step 30: Built `ServicesModule` (`GET /api/v1/services`, `GET /api/v1/services/:slug`, and `/api/v1/admin/services` CRUD + `publish`/`unpublish`/`DELETE`) enforcing clinical review confirmation (`isClinical && !clinicalReviewed` blocked with `400 BadRequest`), `content:*` RBAC permissions, audit logging, and `RevalidationService.revalidateTags(['services', 'home'])`; verified unit and PostgreSQL E2E tests. |
| `1.29` | `2026-12-02` | Sayok | Completed Step 29: Built `PagesModule` (`GET /api/v1/pages/:slug`, `GET /api/v1/pages/:slug/preview`, `GET/PATCH /api/v1/admin/pages/:slug`, `PATCH .../sections/:sectionKey`, `POST .../publish`/`unpublish`, and `POST /api/v1/admin/preview-token`) with 5-minute HMAC-SHA256 draft preview tokens (`PREVIEW_SECRET`), `content:*` RBAC enforcement, audit logging, and `RevalidationService.revalidateTags(['pages', 'page:<slug>'])`; verified unit and PostgreSQL E2E tests. |
| `1.30` | `2026-12-02` | Sayok | Completed Step 31: Built `StaffModule` (`GET /api/v1/staff` and `/api/v1/admin/staff` CRUD, `PATCH /reorder`, `publish`/`unpublish`, `DELETE`) with public qualification-verification gating (`qualifications: null` unless `qualificationsVerified === true`), `@RequirePermissions('staff:manage')` RBAC, shared `media-ref.util.ts`, audit logging, and `RevalidationService.revalidateTags(['staff', 'about'])`; verified unit and PostgreSQL E2E tests. |
| `1.31` | `2026-12-02` | Sayok | Completed Step 32: Built consent-gated `GalleryModule` (`GET /api/v1/gallery`, `/api/v1/admin/gallery` CRUD + `publish`/`unpublish`/`DELETE`, enforcing `consentVerified = true` and `IMAGE`/`VIDEO_EMBED` constraints) and `TestimonialsModule` (`GET /api/v1/testimonials`, `/api/v1/admin/testimonials` CRUD + `publish`/`unpublish`/`DELETE`, enforcing `consentDocumented = true` and omitting `consentReference` publicly), both with `content:*` RBAC, audit logging, and `RevalidationService`; verified unit and PostgreSQL E2E tests. |
| `1.32` | `2026-12-02` | Sayok | Completed Step 33: Built `html-sanitizer.util.ts` (XSS script/iframe/event/javascript-URL stripping), `AnnouncementsModule` (`GET /api/v1/announcements` & `/:slug` ordered pinned-first, plus `/api/v1/admin/announcements`), and `BlogModule` (`GET /api/v1/blog` & `/:slug` with `topic`/`search` filters, plus `/api/v1/admin/blog` enforcing `medicallyReviewed = true` when `isMedicalTopic = true`), with `content:*` RBAC, audit logging, and `RevalidationService`; verified unit and PostgreSQL E2E tests. |
| `1.33` | `2026-12-02` | Sayok | Completed Step 34: Built `FaqsModule` (`GET /api/v1/faqs` returning ordered categories nested with ordered published FAQs, plus `/api/v1/admin/faq-categories` and `/api/v1/admin/faqs` CRUD/publish/unpublish/delete with `content:*` RBAC, rich-text HTML sanitization on `answer`, `409` delete protection for non-empty categories, audit logging, and `RevalidationService.revalidateTags(['faqs'])`); verified with unit and PostgreSQL E2E tests. |
| `1.34` | `2026-12-02` | Sayok | Completed Step 35 (completing Stage 5 Backend APIs): Built `DashboardModule` (`GET /api/v1/admin/dashboard` guarded by `dashboard:read`) computing real PostgreSQL enquiry counts (`totalEnquiries`, `newEnquiries`, `pendingEnquiries`, `countsByCategory`), CMS `publishedVsDraftCounts` (`pages`, `services`, `announcements`, `blog`, `faqs`, `staff`, `gallery`, `testimonials`), and latest 10 `recentAdminActions`, strictly scoped to caller RBAC permissions (`enquiry:read`, `content:read_draft`, `audit:read`); verified with unit and PostgreSQL E2E tests. |
| `1.35` | `2026-12-02` | Sayok | Cross-verified `docs/ui-mocks/admin` and `docs/ui-mocks/public` against all specification documents and recorded `DEC-05` (Option A approved across all 5 UI/scope/theme/content alignment decisions) prior to Stage 6. |
| `1.36` | `2026-12-02` | Sayok | Completed Step 36: Initialised React 19 + TypeScript + Vite + Tailwind v4 Admin SPA inside `apps/backend/admin-ui` (`#F8FAF9` / `#FFFFFF` / `#1E5F5B` design system per `DEC-05`), typed cookie/CSRF `apiFetch` client with automatic single-flight refresh, `AuthProvider` (`/api/v1/auth/me`), `/admin/login`, `/admin/forgot-password`, `/admin/reset-password`, and responsive RBAC-filtered `AdminLayout` sidebar/drawer; wired NestJS `/admin` static + SPA fallback hosting (`admin-ui-static.ts`) and Helmet CSP; verified combined build, lint, unit, and E2E tests. |
| `1.37` | `2026-12-02` | Sayok | Completed Step 37: Built `DashboardPage.tsx` (`apps/backend/admin-ui/src/pages/DashboardPage.tsx`) powered by `GET /api/v1/admin/dashboard` with permission-gated enquiry KPI cards (`New`, `Pending`, `Admission`, `Donation`, `Total`), category breakdown bars, CMS published/draft table, quick actions, and latest 10 `Recent Admin Actions` audit table (`audit:read`); verified combined build, `oxlint`, unit, and E2E tests. |
| `1.38` | `2026-12-02` | Sayok | Completed Step 38: Added `GET /api/v1/admin/enquiries/assignees` (`enquiry:read` scoped) and built `EnquiriesListPage.tsx` (search by name/phone/reference, status/category/assignee/date filters, responsive table + mobile cards, pagination, `enquiry:export`-gated CSV download) and `EnquiryDetailPage.tsx` (non-EHR enquirer contact view, status/assignee updates, atomic follow-up note form with optional status transition & date, chronological timeline); verified combined build, `oxlint`, unit, and E2E tests. |
| `1.39` | `2026-12-02` | Sayok | Completed Step 39: Built the Admin Media Library screen and reusable picker (`types/media.ts`, `api-client.ts`, `UploadMediaModal.tsx`, `EditMediaModal.tsx`, `MediaPickerModal.tsx`, `MediaLibraryPage.tsx`, and `/media/*` route in `App.tsx`) featuring drag-and-drop uploads with `5 MB` / `JPEG|PNG|WebP` validation, mandatory `altText` + `category` gate, informed-consent verification checkbox, category/consent/search grid filtering, copy-URL and lightbox preview, metadata editing, `media:delete`-gated deletion with `409` reference-conflict feedback, and pagination; verified combined build, `oxlint`, unit, and E2E tests. |
| `1.40` | `2026-12-02` | Sayok | Completed Step 40: Added `previewUrl` on `POST /api/v1/admin/preview-token` (`pages.schemas.ts`, `pages.service.ts`), shared CMS types/badges (`types/cms.ts`, `ContentStatusBadge.tsx`), Pages/Services/Staff API client helpers (`api-client.ts`), and built `PagesEditorPage.tsx` (page metadata/SEO + structured & raw-JSON section editor with **Save Draft**, **Preview** new-tab + draft payload inspector, **Publish**/**Unpublish**, and `MediaPickerModal`), `ServicesAdminPage.tsx` (CRUD table/cards, `MediaPickerModal` cover image picker, and explicit `isClinical` without `clinicalReviewed` publish block/warning), and `StaffAdminPage.tsx` (CRUD table/cards, `MediaPickerModal` portrait picker, `qualificationsVerified` privacy gate toggle, and inline `PATCH /reorder`); wired `/pages/*`, `/services/*`, `/staff/*` in `App.tsx`; verified combined build (`tsc --noEmit && vite build`), `oxlint`, unit, and E2E tests. |
| `1.41` | `2026-12-02` | Sayok | Completed Step 41: Extended `types/cms.ts` and `api-client.ts` for Gallery, Testimonials, Announcements, Blog, and FAQs/Categories, and built `GalleryAdminPage.tsx` (`IMAGE`/`VIDEO_EMBED`, `MediaPickerModal`, publish disabled with explanation unless `consentVerified`), `TestimonialsAdminPage.tsx` (consent reference + publish disabled with explanation unless `consentDocumented`), `AnnouncementsAdminPage.tsx` (pin/unpin toggle, `eventStartAt`, `MediaPickerModal`, draft preview, publish/unpublish/delete), `BlogAdminPage.tsx` (`MediaPickerModal`, draft preview, publish disabled with explanation when `isMedicalTopic` lacks `medicallyReviewed`), and `FaqsAdminPage.tsx` (category CRUD, `409`-safe deletion, category & FAQ Move Up/Down ordering controls, publish/unpublish/delete); wired `/gallery/*`, `/testimonials/*`, `/announcements/*`, `/blog/*`, `/faqs/*` in `App.tsx`; verified combined build, `oxlint`, unit, and E2E tests. |
| `1.42` | `2026-12-03` | Sayok | Completed Step 42 (Stage 6) & Steps 43–53 (Stage 7 public Next.js website), documented **Step 42B** Admin Portal expansion in `implementationPlan.md` & `todoList.txt`, added root `README.md`, and created living two-phase `docs/deploymentPlan.md` (Phase 1 Pre-Production on Vercel + Railway → Sign-Off → Phase 2 Production on GoDaddy VPS). |
| `1.43` | `2026-12-03` | Sayok | Decoupled **Step 42B** into an independent, non-blocking Extension Track (`implementationPlan.md`, `todoList.txt`, `deploymentPlan.md`, `README.md`) so Stage 6 is complete, Stages 8–9 and Phases 1–2 deployment proceed unimpeded, and Step 42B can be implemented and rolled out independently later via additive backend migration + rebuild. |
| `1.44` | `2026-12-03` | Sayok | Completed Step 54: Provisioned isolated `bsf_test_db` (migrated & seeded), wired `test/integration/setup-env.ts` in `vitest.config.e2e.ts`, added `test/unit/env-config.spec.ts`, Argon2id roundtrip test, `test/integration/rbac-matrix.e2e-spec.ts` (58 matrix tests across all `/api/v1/admin/*` modules), and auth lockout/rate-limit + public enquiry rate-limit/non-exposure E2E tests; verified `oxlint` (0 errors), 20 unit files (102 tests), and 18 integration files (91 tests). |
| `1.45` | `2026-12-03` | Sayok | Completed Step 55: Configured Vitest + Testing Library (`vitest.config.mts`, `tests/unit/setup.ts`) and Playwright Chromium (`playwright.config.ts`, `start-test-backend.mjs` wired to `bsf_test_db`) in `apps/frontend`; created and passed 4 frontend unit test files (12 tests) and 6 Playwright E2E test suites (10 browser tests across 1440px & 375px viewports covering navigation, disclaimers, donation guardrails, `/enquire` -> `/admin/enquiries` triage, CMS publish ISR revalidation, signed draft preview/exit, and responsive drawer navigation). |
| `1.46` | `2026-12-03` | Sayok | Completed Step 56 (Stage 8 Complete): Installed `@axe-core/playwright`, fixed WCAG 1.3.1 `<dl>` nesting on `/contact`, and created `tests/e2e/accessibility.spec.ts` passing all 27/27 Playwright + Axe checks (0 critical/serious violations across all 14 public routes, skip link, FAQ accordion & Gallery keyboard controls, and `prefers-reduced-motion`). Ran Lighthouse CLI against production build (`/` & `/enquire`: Accessibility 100, Best Practices 100, SEO 100, CLS 0) and `npm audit --omit=dev` (frontend: 0 issues; backend: noted transitive `effect <=3.22.0` advisory in `prisma` CLI). |
| `1.47` | `2026-12-03` | Sayok | Completed Step 57: Created independent, path-filtered GitHub Actions workflows (`.github/workflows/frontend-ci.yml` and `.github/workflows/backend-ci.yml`) aligned with `master`/`main` branches, React Admin UI dependencies, and `postgres:16-alpine` + `mailpit` + `rustfs` integration test services; verified all backend (`tsc -p tsconfig.build.json --noEmit`, `admin-ui` typecheck) and frontend check commands locally. |
| `1.48` | `2026-12-08` | Sayok | Updated **Step 42B** requirements across `implementationPlan.md`, `todoList.txt`, `deploymentPlan.md`, `edgeCases.md`, and `README.md` to omit 5-page document generation from project scope while retaining Admission Details, CSV Export, and Patient Account / Finance Management. |
| `1.49` | `2026-12-09` | Sayok | Documented full **Step 42B — Admission Details Portal (Patient Details)** specification across `problemStatement.txt`, `context.md`, `architecturePlan.md`, `implementationPlan.md`, `deploymentPlan.md`, `edgeCases.md`, and `todoList.txt`: `SUPER_ADMIN` & `ADMIN` access, 6 structured input sections (61 total fields), `PATIENT_NAME` primary key in `patient_admissions`, dashboard query/display, and Simple Text (`.txt`) / Word (`.docx`) export (awaiting final Patient Account / Finance inputs before implementation). |
| `1.50` | `2026-12-09` | Sayok | Documented **Step 42B — Patient Account & Finance Management Portal** requirements across all `docs/` files: INR (`₹`) currency transactions linked to `PATIENT_NAME` FK (`patient_admissions`), full transaction schema, pending/completed check-uncheck & cancelled/refunded tracking, Admin dashboard view/update UI, and Excel-compatible CSV financial history export. |
| `1.51` | `2026-12-09` | Sayok | Added **Patient Name (`PATIENT_NAME`) prefilled/auto-complete DB search suggestions** requirement to both Step 42B Admin UI dashboards (**Admission Details** & **Patient Account / Finance Management**) across `docs/` specifications. |
| `1.52` | `2026-12-09` | Sayok | Implemented and verified **Step 42B** end-to-end inside `apps/backend` + `/admin`: added Prisma models/migration `20261208185202_add_step_42b_admissions_finance`, seeded `admission:*` & `finance:*` RBAC permissions for `SUPER_ADMIN` & `ADMIN`, built `AdmissionsModule` (61-field 6-section intake, `PATIENT_NAME` PK, `/suggestions` autocomplete, `.txt`/`.docx`/`.csv` exporters) and `FinanceModule` (INR `₹` ledger linked via `PATIENT_NAME` FK, pending/settled check toggles, cancel/refund transitions, Excel-compatible CSV export), built `/admin/admissions` & `/admin/finance` UIs, and passed `oxlint` (`0` warnings/errors), `nest build` + `admin-ui` Vite build, `21` unit files (`110` tests), `19` PostgreSQL E2E files (`95` tests), and live Playwright Chromium UI checks. |
| `1.53` | `2026-12-09` | Sayok | Migrated backend transactional email architecture to support **Resend HTTPS API** (`MAIL_PROVIDER=resend` via official `resend` SDK) alongside optional **Nodemailer SMTP** (`MAIL_PROVIDER=smtp` for local Mailpit / optional SMTP hosts) in `apps/backend/src/infrastructure/mailer/` (`MailConfigService`, `ResendMailProvider`, `SmtpMailProvider`, `MailerService`), added conditional Zod env validation (`RESEND_API_KEY`, `MAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL`, optional `MAIL_REPLY_TO`), documented Railway Free/Hobby SMTP port blocking and `onboarding@resend.dev` testing recipient restrictions in `deploymentPlan.md` and `docs/`, and verified mocked Resend SDK unit tests & CI Mailpit E2E delivery. |
| `1.54` | `2026-12-15` | Sayok | Recorded `DEC-06` and documented the free-of-cost, **no-credit-card** **Database Keepalive Polling** (preventing free-tier Postgres inactivity pauses via scheduled `GET /api/v1/health` polling) and **Encrypted Backup & Restore Architecture** (streaming AES-256-GCM encrypted `pg_dump` snapshots to a private **Backblaze B2** bucket [`10 GB` free, no card required; S3-compatible] with GFS retention, CLI restore safety guards, and free monthly GitHub Actions restore-verification drills) across all `docs/` specifications (design & plan phase prior to code implementation). |
| `1.55` | `2026-12-15` | Sayok | Implemented **Step 62** (independent of Object Storage Service): added `Cache-Control: no-store, no-cache, must-revalidate` on `GET /api/v1/health` (`health.controller.ts`), optional `DB_KEEPALIVE_INTERVAL_MINUTES` env config (`env.schema.ts`, `.env.example`), `DbKeepaliveService` (`db-keepalive.service.ts`, `prisma.module.ts`), scheduled `.github/workflows/db-keepalive.yml`, and `test/unit/db-keepalive.spec.ts`; verified `oxlint` (`0` errors/warnings), `tsc --noEmit`, unit tests (`12/12`), and `nest build`. |
| `1.56` | `2026-12-15` | Sayok | Standardized **Phase 1 & Phase 2** database hosting on a **separate, free, no-credit-card managed PostgreSQL service in Asia** (Supabase Free Tier Mumbai/Singapore or Prisma Postgres Singapore — never on Railway Postgres or the Hostinger KVM 1 VPS), updated `prisma.config.ts` / `env.schema.ts` / `prisma.service.ts` for optional `DIRECT_URL` and `10s` remote TLS connect timeout, and updated `docs/` with GitHub Actions production backup requirements (IPv4 Session Pooler `:5432` for Supabase / Direct URL for Prisma Postgres + `postgresql-client-17`). |
| `1.59` | `2026-12-15` | Sayok | Locked all 7 Phase 0 Decision Gates with user sign-off (`DEC-07` Approved across `docs/financial-automation/` & core docs): Option A Wallet math + 6 types, Resend-only `90/day` rollover, Hybrid S3 archival + unstored HTML preview, Admin-only guardian verification, direct `< 5 MB` PDF email attachments, Public GitHub Actions non-APAC transient worker approved with strict zero-PII logs, verified custom `MAIL_FROM`, and `ap-northeast-1` Pre-Prod Supabase region. Ready for Milestone 3. |
| `1.60` | `2026-12-15` | Sayok | Implemented **Step 63** (Encrypted Database Backup & Restore Service): added `backup-env.ts`, streaming AES-256-GCM crypto (`backup-crypto.util.ts`), GFS retention (`backup-retention.util.ts`), private `BackupStorageService`, `BackupService`, CLI scripts (`db:backup`, `db:restore`, `db:backups:list`), unit test suite (`backup-crypto-retention.spec.ts`, not run per no-test directive), and `.github/workflows/db-backup.yml` + `db-restore-drill.yml`; verified `oxlint` (`0` warnings/errors), `tsc --noEmit`, and `nest build`. |
| `1.61` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 4** (Decimal-Safe Statement Engine & Off-VPS `SF-REP-04` Playwright PDF Renderer): installed `playwright` + `@fontsource/inter`, bundled offline Inter WOFF2 subsets (`U+20B9` `₹`) in `apps/backend/assets/fonts/`, implemented `statement-period.util.ts` (IST boundaries), `financial-statement-calculator.util.ts` (`Option A` Wallet math + `BigInt` paise), upgraded `finance-summary.util.ts` to exact decimal-string parsing, implemented `statement-template.util.ts` (escaped `SF-REP-04` HTML + multi-page header/footer), `playwright-pdf-renderer.service.ts` (`CONCURRENCY=1`, SSRF lockdown, SHA-256), and `financial-statement-pdf.spec.ts` (not run per no-test directive); verified `oxlint` (`0` warnings/errors across 201 files), `tsc --noEmit`, and `nest build`. |
| `1.62` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 3** (Prisma 7 Schema, Additive Migration, RBAC Seed & DTO/Audit Prep): added `Statement*`/`JobQueueStatus`/`Email*`/`TriggerSource` enums, `PatientAdmission` guardian verification/opt-out/cutoff columns, and `InvoiceBatch`, `PatientStatement`, `PatientStatementVersion`, `InvoiceJob`, `EmailCampaign`, `EmailDeliveryJob` models to `schema.prisma`, authored migration `20261215192000_add_financial_automation_pipeline/migration.sql` (including partial unique indexes & `CHECK` constraints), seeded 10 RBAC permissions in `seed.ts`, enabled all 6 `FinanceTransactionType` values in `createFinanceTransactionSchema`, wired atomic `guardianEmailVerified` reset in `AdmissionsService`, extended PII redaction (`AuditLogsService` & `app.module.ts`), and added `milestone3-schema-finance-dto.spec.ts` (tests not run per no-test directive); verified `prisma validate`, `prisma generate` (`7.10.1`), `oxlint` (`0` warnings/errors across 208 files), `tsc --noEmit`, and full `npm run build` (`nest build` + Admin UI `vite build`). |
| `1.63` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 5** (Standalone NestJS Worker CLI & PostgreSQL `FOR UPDATE SKIP LOCKED` Queue): added `worker-env.ts`, `WorkerPrismaService` (`@prisma/adapter-pg`, `PG_POOL_MAX=3`), `queue-backoff.util.ts` (2–60m backoff + PII/URI error redaction), `statement-artifact-storage.interface.ts` (`DeferredStatementArtifactStorage` S3 bridge), `statement-snapshot-json.util.ts` (`BigInt` paise round-trip), `InvoiceBatchProcessor` (idempotent `MONTHLY:YYYY-MM`, individual & `DISCHARGE_SETTLEMENT` queuing), `ReconciliationProcessor` (expired lock reclamation + batch status rollup), `StatementJobProcessor` (`CONCURRENCY=1` `FOR UPDATE SKIP LOCKED`, `UPLOADING` `HeadObject` recovery, temp file cleanup, zero-PII logging), `WorkerModule` + `worker-main.ts` (`worker:statements`, `worker:monthly-reconcile`, `worker:reconcile` in `package.json`), and added `worker-queue-processor.spec.ts` + `financial-worker-queue.e2e-spec.ts` (tests not run per no-test constraint); verified `oxlint` (`0` warnings/errors across 220 files), `tsc --noEmit`, `nest build`, and `admin-ui` Vite build. |
| `1.64` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 6** (Private Supabase S3 Invoice Bucket Adapter, `HeadObject` Verification & `[60, 300]s` Presigned Download URLs): installed `@aws-sdk/s3-request-presigner`, extended `env.schema.ts` & `worker-env.ts` (`STORAGE_INVOICE_BUCKET` / `BSF_SUPABASE_INVOICE_BUCKET` w/ public-media isolation guard & `STORAGE_INVOICE_PRESIGN_TTL_SECONDS=180`), added shared `invoice-s3.util.ts` (`assertPrivateInvoiceBucket`, `clampInvoicePresignTtl`, streaming `PutObject` + read-after-write `HeadObject` SHA-256 verification, `createPrivateInvoicePresignedUrl`, `fetchMediaObjectAsDataUri`), extended `ObjectStorageService`, bound live `SupabaseStatementArtifactStorage` into `WorkerModule`, and added `invoice-storage-adapter.spec.ts` + `invoice-storage.e2e-spec.ts` (tests not run per no-test constraint); verified `oxlint` (`0` warnings/errors across 224 files), `tsc --noEmit`, `nest build`, and `admin-ui` Vite build. |
| `1.65` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 7** (Guardian Email Verification, `EmailCampaign`/`EmailDeliveryJob` Workers, Direct `< 5 MB` PDF Attachments, Quota Rollover & Verified Resend Webhooks): extended `MailerModule` (`MailAttachment`, `sendGuardianStatementEmail` neutral privacy-safe body, `RESEND_DAILY_SEND_LIMIT=90`, `RESEND_WEBHOOK_SECRET`), added `POST /api/v1/admin/admissions/:patientName/guardian-email/verify` & `PATCH .../preferences` (`admission:guardian:verify`, auto-cancelling stale queued jobs on email edits/revocations/exclusions), added shared `email-eligibility.util.ts`, `EmailCampaignProcessor` & `EmailDeliveryProcessor` (`email-worker` in `worker-main.ts`, `SKIP LOCKED`, next-UTC-midnight quota deferral, strict `ACCEPTED` tracking), added `FinanceEmailController` + `ResendWebhookController` (`rawBody: true`, Svix HMAC-SHA256 `email.delivered`/`bounced`), and added `guardian-email-delivery.spec.ts` + `email-delivery-pipeline.e2e-spec.ts` (tests not run per no-test constraint); verified `oxlint` (`0` warnings/errors across 234 files), `tsc --noEmit`, `nest build`, and `admin-ui` Vite build. |
| `1.66` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 8** (GitHub Actions IST Schedulers, Off-VPS Workers & Server-Side Dispatch Endpoints): created `.github/workflows/financial-statement-scheduler.yml` (updated to `10:30 AM IST` on 1st of month), `financial-statement-worker.yml` (cached Chromium, `CONCURRENCY=1`), `financial-email-scheduler.yml` (updated to `11:00 AM IST` on 1st of month), and `financial-email-worker.yml` (strictly zero-PII stdout, `preprod`/`production` environment isolation), added `email-reconcile` subcommand (`worker:email-reconcile`) and shared `statement-queue.util.ts`, added `GithubActionsDispatchService` (`env.schema.ts` optional PAT config, allowlisted workflows, never exposed to browser), added `FinanceStatementsController` (`GET/POST statements`, `ad-hoc-preview`, `regenerate`, `preview`, `download-url`, `batches`, `batches/monthly`, `retry-failed`), wired `POST .../campaigns/:campaignId/send` and `POST /api/v1/admin/admissions/:patientName/discharge-settlement`, and added `github-actions-dispatch.spec.ts` + `financial-statements-dispatch.e2e-spec.ts` (tests not run per no-test constraint); verified `oxlint` (`0` warnings/errors across 241 files), `tsc --noEmit`, `nest build`, and `admin-ui` Vite build. |
| `1.67` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 9** (`apps/backend/admin-ui` Finance & Guardian Automation UI): added `FinanceSubNav` & `StatementHtmlPreviewModal` (print / Save as PDF via `srcDoc` iframe), extended `step42b.ts` types & `api-client.ts`, upgraded `PatientFinancePage` with all 6 `FinanceTransactionType` values + instant unstored custom/overall/monthly Statement PDF preview, created `FinanceStatementsPage` (monthly batch trigger, single-patient generator, presigned download links, immutable version history & audited regeneration), `InvoiceBatchesPage`, `EmailCampaignsPage` (eligibility preview, idempotent campaign creation, send & retry), `EmailDeliveryLogsPage` (status filters & mandatory-reason manual resend), `StatementSettingsPage`, added Guardian Verify / Exclude / Final Discharge Settlement controls in `AdmissionsPage`, wired RBAC routes in `App.tsx` & `navigation.ts`, and verified `oxlint` (`0` warnings/errors across 241 files), backend `tsc --noEmit`, `nest build`, and `admin-ui` `tsc --noEmit && vite build`. |
| `1.68` | `2026-12-15` | Sayok | Implemented **Step 64 Milestone 10** (Comprehensive Financial Automation Test Suite & 12-Scenario Synthetic E2E Matrix): added `test/unit/milestone10-edge-cases.spec.ts` (multi-month opening/closing balance continuity across all 6 transaction types + zero-eligible campaign completion) and `test/integration/financial-automation-12-scenarios.e2e-spec.ts` (executing Scenarios 1–12 against synthetic cohort, PostgreSQL `SKIP LOCKED`, RustFS S3 private presigned downloads/`UPLOADING` recovery, mocked email retries, post-discharge settlement/skip rules, and granular RBAC `401`/`403` blocks), updated `docs/financial-automation/testing-report.md` (deferred execution per no-test directive), and verified `oxlint` (`0` warnings/errors across 243 files), `tsc --noEmit`, `nest build`, and `admin-ui` Vite build. |
| `1.69` | `2026-12-15` | Sayok | Enforced `Discharged`-only `discharge_final` statement guard (Admin UI polite prompt + backend `BadRequestException`), added `DELETE /api/v1/admin/finance/campaigns/:campaignId` + **Remove** action on queued (`PENDING`) campaigns in `/admin/finance/campaigns`, and updated `financial-statement-scheduler.yml` (`0 5 1 * *` = `10:30 AM IST` on 1st of month) & `financial-email-scheduler.yml` (`30 5 1 * *` = `11:00 AM IST` on 1st of month) plus project docs. |
| `1.70` | `2026-12-17` | Sayok | Completed Pre-Prod infrastructure hardening, `Step 64` invoice/email enhancements, and cross-platform/UI polish: isolated Backblaze B2 `bsf-db-backups-preprod` vs `bsf-db-backups-prod`; fixed GitHub Actions workflows (working-dir, `pg_dump` `uselibpqcompat` strip, CI `DATABASE_URL` placeholder, PostgreSQL `supabase_vault` restore drill ignore, `@nestjs/common` import & `WorkerModule` DI, JSON stdout parsing); added the initial invoice signatory name and signature inputs under `/admin/settings` Identity & Logo for `SF-REP-04` footer branding (later renamed to Invoice Signatory (Authority) and extended with a designation line below the name; footer cleanup removed `Breakdown` & `Opening Balance`); switched S3 archive keys to `<PATIENT_NAME>_<PATIENT_ID>_<YYYY-MM>_v<VERSION>.pdf`; addressed invoice emails to **Guardian Name** + added cross-UI `Guardian Email Unverified` indicators; added `/admin/finance/batches` delete action for non-`COMPLETED` batches + 5-latest window + Batch Details modal and unambiguous batch/campaign dropdown `Latest` labels; moved email dispatcher schedule to **12:00 PM IST** (`30 6 1 * *`) and added `reissue_existing` + `Send Again` always-resend support via migration `20261217160000_allow_reissued_monthly_batches`; polished `SiteHeader`, `/donate`, `EnquiryForm`, `AnnouncementBanner`, and `PasswordInput` eye toggles; normalized Git LF via `.gitattributes`/`.editorconfig`; and synchronized all project docs (`architecturePlan.md`, `deploymentPlan.md`, `implementationPlan.md`, `context.md`, `README.md`) to reflect Vercel + Railway (Pre-Prod) vs GoDaddy VPS (Prod Frontend + Backend). |
| `1.71` | `2026-12-22` | Sayok | Completed repository-wide architecture review and documentation synchronisation: verified live implementation baseline (including commit `f0f0861` squashed `20261222000000_init_schema`, `/admin/finance/overview` partial implementation, public-bucket patient photos, `SiteHeader`/`EnquiryForm`/`AnnouncementBanner` state); locked `DEC-08` (retain Supabase Storage for public media, defer VPS media migration); recorded `DEC-09` expansion architecture (`Phases A–L`); and established the Architectural Decision Register (`§9.1`) and 11-item Unresolved Decisions log (`§9.2` `#1–#11`, flagging the `f0f0861` phone-field schema conflict). |
| `1.72` | `2026-12-22` | Sayok | Locked all 11 decisions (`#1–#11`) with owner **Sayok**: keep Pre-Prod `patientMobileNumber` + `guardianPhoneNumber` (`#11`, Emergency Contact stays removed); keep sibling `monthly-statement.pdf` & `discharge-settlement.pdf` (`#1`); Approach A Zstd `.sql.zst` (`#2`) w/ dedicated `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (`#3`) & paired encrypted JSON sidecar (`#4`); move patient photos to private `STORAGE_INVOICE_BUCKET` `patient-photos/` (`#5`); export & encrypt settled finance ledgers to B2 before 3-month DB cleanup (`#6`); validate new dates & flag legacy anomalies `NEEDS_REVIEW` (`#7`); retain **5 daily + 1 monthly backup** (`5/0/1`, max 6 objects) (`#8`); use configurable `500 MB` / `1000 MB` alert defaults (`#9`); and allow both `SUPER_ADMIN` & `ADMIN` (`finance:read` / assignable permission) to email the `Outstanding Dues` report to `SUPER_ADMIN` (`#10`). |
| `1.73` | `2026-12-22` | Sayok | Implemented **Phases B–J** end-to-end across Prisma (`20261223000000_phase_b_finance_profile_and_archive_schema`), NestJS backend, Admin Portal (`/admin/admissions/archives`, `/admin/finance/overview`), Next.js `AnnouncementBanner`, off-VPS workers (`storage-usage-monitor.yml`, `invoice-retention-purge.yml`, `admission-archive-reconcile.yml`, `finance-retention-cleanup.yml`, `db-backup.yml` `5/0/1`), and `Phase K` test suites (`36/36` backend unit files / `196` tests, `26/26` backend E2E files / `111` tests, `7/7` frontend unit files / `24` tests, `oxlint`, `tsc`, and builds green); synchronised all documentation across `docs/` and `README.md`. |
| `1.74` | `2026-12-23` | Sayok | Documented owner-approved **Archive Lifecycle, Finance Restoration & Admin Portal Audit** requirements (`docs/architecturePlan.md`, `docs/edgeCases.md`, `docs/implementationPlan.md`): per-episode independent archive index, explicit restore mode selection (no default), manual IST readmission date with chronological validation, whitespace + case-insensitive unique patient names, SQL ↔ sidecar cross-validation, idempotent B2 finance archive + live PostgreSQL transaction merge on restore, 5-attempt retry schedule (`0/1m/5m/15m/30m`), dedicated **Archive & Restore Operation History** (`admission_archive_operations`), last active `SUPER_ADMIN` protection, and Audit Logs resource type filters. |
| `1.75` | `2026-12-24` | Sayok | Updated the approved Phase 2 production hosting decision from GoDaddy 1 vCPU / 2 GB to Hostinger KVM 1 (1 vCPU / 4 GB / 50 GB NVMe); retained external database, object storage, and GitHub Actions worker architecture. |
| `1.77` | `2026-12-26` | Sayok | Completed **full episode deletion cascade** (storage-first Supabase S3 PDF removal, B2 `finance-ledger.json.enc` prune/rewrite + `archives/<env>/` rebuild, legacy NULL tx/stmt cleanup, batch/campaign prune/recalc, `last_settled_cutoff_at` recompute; patient photo & immutable `audit_logs` retained), added **`patient_statements.episode_id`** & **`ep{N}` S3 paths**, fixed same-month readmission & Final Discharge Settlement (incl. regeneration) to exclude all prior-episode entries (pending + completed) while carrying forward net completed prior advance (`> 0`) in ONE **`Previous Advance`** summary row of `SF-REP-04`, and added **automatic multi-episode splitting** for custom/overall statement ranges with tabbed previews in `StatementHtmlPreviewModal`. |
| `1.78` | `2026-12-26` | Sayok | Completed **lifecycle hardening audit fixes**: (1) **Strict cleanup completion + durable retry** — HTTP `202` (`completed: false, cleanupPending: true`) on pending B2/S3 cleanup in episode delete, archive restore, and `deleteStatement`; `finance-retention-cleanup` tracks `cleanupPendingCount` separately and retries prior `pendingPdfDeletes`; `deletePatientPhoto`/`uploadPatientPhoto` fail loud on S3 delete failure; `archivePatientByName` cleans up/records `orphanedB2Keys` if DB commit fails after B2 upload. (2) **DB-commit-first** order for episode & statement deletes. (3) **Zero hanging transactions** — `ON DELETE RESTRICT` FK + `BEFORE INSERT OR UPDATE` trigger blocking new `NULL` `episode_id`, strict `patientAccountId` check & legacy re-link on edit, and strict episode matching on Archive Restore. (4) **Global advisory lock coverage** — required (non-`@Optional`) DI on `AdmissionsService`, `AdmissionArchiveService`, `AdmissionEpisodesService`, and `PatientDeletionService`; unconditional locking on `createPatientEpisode`, `updateEpisodeById`, `syncPatientEpisodes`/`syncAllEpisodes`, `updateAdmissionByName`, photo upload/delete, `runFinanceRetentionCleanup`, and `runInvoiceRetentionPurge`; `abortSignal`/`assertOwned()` propagation; targeted `ARCHIVING`/`RESTORE_PENDING` DB guard on daily finance/statement mutations & `permanent-delete`. (5) **Single-episode delete == Permanent Delete Patient Details** — `SUPER_ADMIN` (`admission:delete`) only, `PermanentDeletePatientModal` with exact-name confirmation (disabled with tooltip for non-`SUPER_ADMIN`), full parity for Active/Discharged/Archived patients. |
| `1.79` | `2026-12-26` | Sayok | Completed **multi-episode invoice & regression safety fixes** and **squashed all 3 uncommitted migrations** into `20261231100000_episode_lifecycle_and_patient_id_hardening` (3 total migrations): distinct `overall-{start}_{end}.pdf` S3 leaf + kind-tagged download filenames, strict `periodType`+exact-period+`episodeId` pruning in `finalizeReadyJob` + `pendingPdfDeletes` persistence on failed superseded deletes, separate `:EP1`/`:EP2` monthly batch statements for same-month readmissions, fixed split-range `alreadyPending` dispatch + multi-statement audit logging, unified `admission_episodes`-based `generateSingleStatement` pre-check & all-episodes pending-due discharge guard across `updateAdmissionByName` and `triggerDischargeSettlement`, `ArchiveOperationBusyModal` on Edit Dossier save/photo actions, diff-scoped `previousTreatmentPeriods` removal guard, `cleanupPending` warning in `FinanceStatementsPage`, `deletePendingBatch` active-archive guard, and updated legacy 3-arg `AdmissionArchiveService` test mocks. |
| `1.80` | `2026-12-26` | Sayok | Enforced **only latest episode active (all others `Discharged`)** across DB (`uq_admission_episodes_one_open_per_patient`, `chk_admission_episodes_discharged_requires_date`, `bsf_enforce_latest_active_episode()` inside squashed `20261231100000`), backend (`createPatientEpisode`/`updateEpisodeById`), and UI (`EpisodeEditorModal`); scoped **`Overall Admission History` (`overall`)** strictly to the **current/latest episode** (+ `Previous Advance` summary row) in both `createSinglePatientStatementJobInDb` and `buildAdHocPreview` (only `custom` splits); hardened `isUniqueConstraintError` for PostgreSQL `ERRCODE '23505'` auto-ID retry; and added read-only [pre-deploy-audit.sql](file:///d:/BSF%20Website/apps/backend/prisma/pre-deploy-audit.sql). |
| `1.81` | `2026-12-26` | Sayok | Closed 3 defense-in-depth `patientId` loopholes across episodes/archives: added `BEFORE INSERT` trigger `bsf_enforce_episode_patient_id_match()` inside squashed `20261231100000` (blocking mismatched `admission_episodes.patient_id` vs `patient_finance_profiles.patient_id`), added `'patientId'` to `SNAPSHOT_EXCLUDED_KEYS` in `admission-episodes.util.ts`, and asserted `profile.patientId` matches `indexRow.patientId` inside `restoreArchiveByIdUnlocked`. |


---

## Technical Decision Register — Production Hardening Decisions (2026-12-25)

- **`DEC-ARCH-LOCK-01` (Concurrency = 1 shared global slot):** Archival, restoration, snapshot rebuild, reconciliation repairs, B2 cleanup retries, and finance archive purge share one PostgreSQL advisory lock `(20261224, 1)` to protect the Hostinger KVM 1 (`1 vCPU / 4 GB RAM`) target without introducing Redis or BullMQ.
- **`DEC-ARCH-LOCK-02` (Per-patient scope, never batch):** Locks are acquired and released independently per individual patient mutation with a `150 ms` yield between automated items so manual actions can execute between batch items.
- **`DEC-ARCH-LOCK-03` (No manual queue):** Busy manual requests return HTTP `409` (`ARCHIVE_OPERATION_BUSY`, `Retry-After: 30`) without registering/queueing the request; administrators explicitly retry after a 30s countdown.
- **`DEC-ARCH-LOCK-04` (Fresh session per retry & deferral):** Automated retries wait strictly outside the lock (`0 / 30s / 60s / 120s` ±15% jitter) and open a fresh dedicated `pg.Client` per attempt; exhaustion records `DEFERRED_LOCK_BUSY` without marking candidates `FAILED`.
- **`DEC-FIN-RET-01` (Historical PDF restoration scope):** Retained existing documented behavior: 3-month retention archives transaction ledger + statement metadata + `emailDeliveriesCount` to B2 and deletes statement PDFs from Supabase. Restoration surfaces `statementsCount`, `emailDeliveriesCount`, and `historicalPdfsAvailable: false` without making unsupported PDF recovery claims.
- **`DEC-SEC-CFG-01` (Strict Production storage isolation):** Production archive and finance-retention operations require explicit `BSF_ACTIVE_TARGET_ENVIRONMENT=production` and dedicated `ADMISSION_ARCHIVE_*` credentials with zero fallback to `BACKUP_*` or `STORAGE_*`. Token-boundary regexes replace loose substring `-prod` checks.
