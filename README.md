# Bolpur Shanti Foundation Digital Platform

A decoupled full-stack web platform for **Bolpur Shanti Foundation** — a de-addiction and rehabilitation centre established in 2018 in **Bolpur, Birbhum, West Bengal, India**.

The platform provides a calm, accessible, SEO-ready public website alongside an independently managed administrative portal and REST API backend for content publishing, enquiry management, media governance, and role-based operations.

---

## 1. Project Overview & Objectives

Bolpur Shanti Foundation supports individuals affected by substance addiction in rebuilding their lives through structured rehabilitation, counselling, guidance, and recovery-oriented support, while educating families on addiction and long-term recovery.

### Core Objectives
- **Trusted Institutional Identity:** Present authentic, dignified information about the foundation's mission, history since 2018, services, facilities, staff, and activities.
- **Public Education & Guidance:** Offer clear, non-stigmatising resources on addiction, recovery, the rehabilitation journey, and frequently asked questions.
- **Streamlined Confidential Enquiries:** Enable individuals, families, volunteers, and supporters to submit enquiries safely with verified backend persistence and follow-up tracking.
- **Code-Free Content Governance:** Empower authorised personnel to manage pages, services, staff profiles, announcements, awareness articles, FAQs, and media without developer intervention.
- **Modular Growth:** Maintain clean architectural boundaries so future capabilities (such as multilingual support and verified financial/patient workflows) can be added without reworking the core system.

### Target Users
- **Public Visitors:** Individuals seeking rehabilitation, family members and guardians, general visitors, and donors or institutional supporters.
- **Internal Personnel:** Administrative staff, content managers, enquiry coordinators, and super administrators governing the platform.

---

## 2. Ethical, Privacy & Domain Guardrails

Operating in the de-addiction and rehabilitation sector places strict ethical and privacy responsibilities at the heart of the software design:

- **Zero Fabrication:** Institutional history, registration credentials, staff qualifications, certifications, and recovery outcomes are never fabricated; unverified items remain clearly structured as placeholders or hidden until verified.
- **Minimal Public Data Collection:** Public enquiry forms never collect sensitive clinical histories, medical diagnoses, or government identification numbers.
- **Informed Consent Gates:** Identifiable gallery items, testimonials, and recovery-related stories cannot be published without documented consent verification enforced at the backend and database layers.
- **Medical Review Safeguards:** Educational articles on medical topics and clinical service descriptions require explicit review flags before publication, and rehabilitation process information carries clear medical-assessment disclaimers.
- **Strict Confidentiality:** Enquiry records are never exposed publicly and are governed by server-enforced access control, transport encryption, PII redaction in operational logs, retention policies, and alignment with applicable Indian data protection principles (such as the Digital Personal Data Protection Act).

---

## 3. Software Design & System Architecture

### 3.1 Decoupled Two-Application Model

The repository is structured as an **independent-workspace monorepo** containing two completely separate applications with zero shared runtime code, independent dependency trees, separate build pipelines, and independent deployments:

1. **Public Frontend Website (`apps/frontend`):** Responsive, server-rendered and incrementally cached Next.js web application serving public visitors.
2. **Backend Management Application (`apps/backend`):** NestJS REST API service paired with a co-hosted React/Vite Administrative Single Page Application (`/admin`), exclusively owning data persistence, authentication, authorization, media processing, and operational workflows.

```mermaid
flowchart LR
    Public["Public Visitors"] -->|HTTPS| Frontend["Public Frontend App (Next.js)"]
    Admins["Administrative Personnel"] -->|HTTPS Authenticated Session| AdminUI["Backend Admin Portal (/admin)"]

    Frontend -->|"Versioned REST API (/api/v1)"| API["Backend API & Guards (NestJS)"]
    AdminUI -->|"Authenticated API + CSRF"| API
    API -->|"On-Demand Cache Revalidation & Signed Preview"| Frontend

    API --> DB["Supabase Production Project — eu-west-3 (Paris)"]
    API --> MediaS3["Supabase Storage (eu-west-3; bsf-prod-media)"]
    API --> InvoiceS3["Private Supabase Storage (eu-west-3; bsf-prod-invoices)"]
    API --> Mail["Resend HTTPS Email API (eu-west-1 send / US storage; <= 90/day) / Local Mailpit"]
    API -->|"workflow_dispatch (No PAT in UI)"| GHWorkers["GitHub Actions Off-VPS Workers & Backups"]
    GHWorkers -->|"SF-REP-04 PDFs (CONCURRENCY=1)"| InvoiceS3
    GHWorkers -->|"Encrypted AES-256-GCM pg_dump (5+1)"| B2["Private Backblaze B2 EU Central (eu-central-003)"]
    GHWorkers -->|"Admission Archives & Settled Ledgers"| B2Archive["Private B2 Archives EU Central (eu-central-003)"]
    GHWorkers -->|"Monthly Email Campaigns & Storage Alerts"| Mail
```

**Production domain & geography:** Domain **`bolpurshantifoundation.in`** is registered at Hostinger alongside the Hostinger KVM 1 VPS (**Paris, France** — Mumbai/Asia regions unavailable in hPanel). Complete the 7-day `.in` contact verification, account 2FA, renewal, and DNS checks in `docs/deploymentPlan.md` §5.1 before cutover. Authoritative DNS delegates to **Cloudflare Free (`Option A2`)**: public website (`bolpurshantifoundation.in` & `www`) is **Proxied (Orange-cloud)** with Origin CA SSL and uncached HTML; **`admin.bolpurshantifoundation.in`** stays **DNS-only (Grey-cloud)** with Let's Encrypt SSL so zero patient/enquiry data touches Cloudflare and `Error 524` timeouts never apply. Production **Supabase PostgreSQL + Storage** reside in **`eu-west-3` (Paris)**, and a **new dedicated Backblaze B2 account in EU Central (`eu-central-003`, Amsterdam)** isolates Production backups/archives from Pre-Production's US East (`us-east-005`) account. Resend verifies root apex `bolpurshantifoundation.in` (`eu-west-1` send; customer data stored in the US) with `MAIL_REPLY_TO` set to a monitored inbox (no mailbox on `@bolpurshantifoundation.in`). See [Production Region Topology](docs/production-region-topology.md) for latency checks, Free Tier limits, storage-object backup gate, and privacy/DPDP review.

### 3.2 Strict Application Boundaries

| Architectural Concern | Public Frontend (`apps/frontend`) | Backend Management App (`apps/backend`) |
| :--- | :--- | :--- |
| **Database Ownership** | Zero direct database access or credentials | Exclusive owner of PostgreSQL schema, migrations, and transactions |
| **Object Storage** | Consumes public media URLs returned by API only | Exclusive owner of bucket credentials, validation, image processing, and deletion |
| **Content Visibility** | Renders published, approved content with ISR caching | Serves only published, non-deleted, consent/review-compliant records publicly |
| **Enquiry Lifecycle** | Renders validated forms and displays confirmation references | Validates, rate-limits, filters spam, persists records, sends alerts, and tracks follow-ups |
| **Administration & Auth** | Contains zero administrative routes or management bundles | Exclusive owner of login, session lifecycle, RBAC enforcement, CMS, and audit trails |

### 3.3 Core Architectural Mechanisms

- **Deterministic Request Pipeline:** Backend API traffic passes through layered security headers, strict origin allowlisting (CORS), sliding-window rate limiting, session verification, CSRF validation for state changes, server-side RBAC permission guards, strict schema validation, transactional business logic, immutable audit logging, and uniform response/error envelopes.
- **Content Publishing & On-Demand Revalidation:** All CMS entities follow a controlled `Draft` / `Published` / `Unpublished` lifecycle. Publishing or updating content triggers an authenticated revalidation webhook to refresh cached public pages within seconds.
- **Signed Draft Preview:** Authorised editors can preview unpublished page updates directly on the public website via short-lived, cryptographically signed preview tokens without exposing drafts to general visitors.
- **Decoupled Media Pipeline:** Uploaded images are validated via binary signature inspection, stripped of EXIF/location metadata, converted to optimised web formats, and stored externally in S3-compatible object storage with mandatory accessibility `alt` text and deletion protection when referenced by published content.
- **Append-Only Audit Governance:** Authentication events, administrative mutations, sensitive reads, enquiry status updates, and role changes are recorded in an immutable audit log with automatic redaction of credentials and personal contact details.

---

## 4. High-Level Technology Stack

| Layer | Selected Technology | Role in Architecture |
| :--- | :--- | :--- |
| **Public Frontend** | Next.js (App Router), React, TypeScript | SSR/ISR rendering, dynamic SEO & structured data, accessible UI |
| **Frontend Styling & Forms** | Tailwind CSS, shadcn/ui (Radix), React Hook Form, Zod | Responsive design system, accessible primitives, schema-backed forms |
| **Backend API** | Node.js, TypeScript, NestJS, OpenAPI / Swagger | Modular API services, guards, interceptors, throttler, API docs |
| **Admin Portal UI** | React, TypeScript, Vite, Tailwind CSS | Isolated management SPA co-hosted under the backend service |
| **Database & ORM** | PostgreSQL 16, Prisma ORM | Relational data integrity, partial indexes, constraints, versioned migrations |
| **Media & Email** | Sharp, file-type, AWS S3 SDK, Resend SDK, Nodemailer (optional SMTP) | Image sanitisation/optimisation, object storage adapter, HTTPS & SMTP transactional email |
| **Security & Logging** | Argon2id, Helmet, Pino | Password hashing, DB-backed sessions, CSRF guards, PII-redacting JSON logs |
| **Testing & QA** | Vitest, Supertest, Playwright, Axe | Unit, API/RBAC integration, end-to-end journeys, WCAG accessibility checks |
| **Deployment & Local Infra** | Vercel + Railway (Pre-Prod), Hostinger KVM 1 VPS (Paris, France; 1 vCPU / 4 GB RAM / 50 GB NVMe) + `bolpurshantifoundation.in` (Hostinger registrar, Cloudflare Free Option A2 DNS/CDN on public site only), Supabase Production PostgreSQL + Storage (`eu-west-3` Paris), new Backblaze B2 EU Central (`eu-central-003`) account for Prod backups/archives (Pre-Prod stays on US East `us-east-005`), GitHub Actions (CI, Keepalive, Off-VPS Playwright PDF & Email Workers), Docker Compose | Two-phase rollout (Pre-Production sign-off before Production Hostinger Paris VPS) with co-located `eu-west-3` Supabase, isolated `eu-central-003` B2 account, and off-VPS GitHub Actions workers/backups |

---

## 5. Functional Scope & Domain Model

### 5.1 Public Website Modules
- **Core Institutional Pages:** Homepage, About Us (history since 2018, vision, mission, values), Team profiles, and legal/policy pages (Privacy Policy, Terms).
- **Programmes & Guidance:** Dedicated Rehabilitation Services catalogue, 8-step Rehabilitation Process journey with medical disclaimer, Educational Blog & Awareness articles, and Categorised FAQs.
- **Engagement & Transparency:** Consent-verified Photo/Video Gallery, Announcements & Notices, Consent-documented Testimonials, Donation & Support enquiry page (online payment gateway deferred pending verification), Contact Us (address, office hours, WhatsApp, map), and Structured Admission/Support Enquiry Form.
- **Discoverability:** Dynamic metadata, Open Graph tags, canonical URLs, XML sitemap, and search engine directives.

### 5.2 Backend Management Modules (`/admin`)
- **Operations Dashboard:** Live database-derived metrics for enquiries, content status summaries, and recent administrative activity scoped to the caller's permissions.
- **Enquiry Management:** Searchable, filterable enquiry inbox, assignment workflow, status lifecycle tracking, chronological internal follow-up notes, and permission-gated CSV export.
- **Content Management System (CMS):** Full authoring and publishing workflows for Website Pages/Sections, Services, Staff Profiles, Gallery Items, Testimonials, Announcements, Blog Articles, and FAQs.
- **Media & Global Settings:** Centralised asset library (`bsf-*-media` retained on Supabase Storage per `DEC-08`; VPS media migration deferred) with consent tagging, private `patient-photos/` separation (`#5`), per-image focal position and zoom controls, and global configuration for foundation identity (including Logo, Favicon, and Invoice Signatory (Authority) name, designation, and signature), Bolpur contact details, social channels, SEO defaults, donation disclosure state, and image-backed site-wide announcement banners with adjustable image opacity (`Phase D`).
- **Internal Admissions, Archives & Patient Finance (`/admin/admissions`, `/admin/admissions/archives`, `/admin/finance`):** Role-gated (`SUPER_ADMIN`, `ADMIN`) 6-section patient admission dossier (`PATIENT_NAME` PK, private `patient-photos/` WebP portrait proxy, `.txt`/`.docx`/`.csv` export, guardian email verification & opt-out, Discharged confirmation modal -> B2 encrypted archive `.sql.zst.enc`, read-only sidecar viewer & verified Restore) paired with `PatientFinanceProfile`-decoupled INR ledger (`BILL`, `PAYMENT`, `ADVANCE`, `ADJUSTMENT`, `REFUND` + legacy `EXPENSE` history), strict `/admin/finance/overview` **Outstanding Dues (`> 0`)** report + `SUPER_ADMIN` email dispatch (`#10`), and `.xlsx` export.
- **Automated Monthly Statements & Email Campaigns (`/admin/finance/statements`, `/batches`, `/campaigns`, `/deliveries`):** Unstored ad-hoc `SF-REP-04` HTML print previews, immutable versioned S3 PDF generation (`CONCURRENCY=1` off-VPS Playwright + `qpdf` optimisation, patient-scoped `<PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf` & sibling `discharge-settlement.pdf`, `60–300s` presigned downloads, `3-calendar-month` IST purge -> `PURGED` DB status), Invoice Signatory (Authority) name, designation, and signature branding (designation appears on its own line directly below the name), queue/batch deletion & inspection modals, Resend `90/day` email campaigns (`reissue_existing` + `Send Again` resends), and Svix-verified Resend delivery webhook logs. Also includes daily automated Supabase DB (`500 MB`) & Storage (`1000 MB`) monitoring (`37 2 * * *` / `08:07 AM IST`), `5 daily + 1 monthly` DB backup retention (`Phase G`), and B2-backed 3-month post-discharge settled finance cleanup (`Phase J`).
- **Governance:** Admin user lifecycle management (with password visibility toggles across login/users/reset screens), role/permission assignment, and searchable audit log inspection.

### 5.3 Role-Based Access Control (RBAC)
Access is enforced strictly on the backend server via granular permissions mapped to roles:
- **`SUPER_ADMIN`:** Complete system administration, user/role governance, audit log visibility, settings, content, media, and enquiries.
- **`ADMIN`:** Full operational management across website content, enquiries, media, staff, and site settings.
- **`CONTENT_MANAGER`:** Authoring, drafting, media uploads, and publishing across CMS modules.
- **`ENQUIRY_MANAGER`:** Viewing enquiries, updating follow-up statuses, and recording internal notes (with configurable export control).
- **Planned Expansion (`STAFF` & Custom Roles):** Extensible RBAC matrix supporting `STAFF` and custom super-admin-assigned permissions for upcoming internal operational modules.

### 5.4 Logical Data Domains
The PostgreSQL data model is organised into five cohesive domains (`apps/backend/prisma/schema.prisma`, baseline `20261222000000_init_schema` + `20261223000000_phase_b_finance_profile_and_archive_schema`):
1. **Identity, Sessions & Access Control:** Admin users, roles, granular permissions (including Step 42B & Step 64 permissions), assignments, revocable server-side sessions, and single-use password reset tokens.
2. **Enquiries & Follow-Up Tracking:** Public enquiry submissions (with consent timestamps and retention tracking) and internal staff follow-up timelines.
3. **CMS & Public Information:** Website pages and structured sections (with `publishedSnapshotJson` snapshots), services, staff members, gallery items, testimonials, announcements, blog articles, and FAQ categories/entries.
4. **Media, Settings & Governance:** Object-storage media asset records, global website configuration entries, and append-only audit logs.
5. **Admissions, Archives, Patient Finance & Statement Automation:** Patient admission dossiers (`patient_admissions` w/ guardian verification & exclusion state), decoupled `patient_finance_profiles`, `admission_episodes`, and `patient_archive_index`, 6-type INR financial ledger (`patient_financial_transactions`), idempotent statement batches (`invoice_batches`), versioned `SF-REP-04` statement metadata (`patient_statements`, `patient_statement_versions` w/ `PURGED` lifecycle), `FOR UPDATE SKIP LOCKED` job queues (`invoice_jobs`), audited email delivery campaigns (`email_campaigns`, `email_delivery_jobs`), and `system_storage_alert_states`.

---

## 6. Quality, Security & Accessibility Standards

- **Design Tone & UX:** Calm, warm, dignified, human-centred visual aesthetic engineered for readability and mobile responsiveness without clinical or commercial clutter.
- **Accessibility:** Designed against **WCAG 2.2 AA** standards (semantic landmarks, keyboard-navigable controls, focus management, accessible form error announcements, mandatory image alternative text, and reduced-motion support).
- **Security Posture:** Server-side validation, parameterised database access, rich-text XSS sanitisation, account lockout on repeated auth failures, spam honeypot & rate throttling, CSV formula-injection neutralisation, and strict environment separation.
- **Performance:** Server-first rendering, optimised responsive images, minimal public client JavaScript footprint, and tag-based caching aimed at strong Core Web Vitals.

---

## 7. Repository Structure

```text
BSF Website/
├── apps/
│   ├── frontend/          # Independent Next.js public website
│   └── backend/           # Independent NestJS REST API, Prisma schema, workers & Admin SPA
│       ├── admin-ui/      # React/Vite Administrative Portal UI (/admin)
│       └── src/workers/   # Standalone off-VPS financial PDF & email worker CLI
├── docs/                  # Living architecture, implementation, deployment, context & financial specs
│   └── financial-automation/ # 12-document Step 64 financial automation architecture pack
├── .github/workflows/     # CI (frontend/backend), DB keepalive/backup(5+1)/restore-drill, financial schedulers & workers, storage monitor, retention & archive workflows
├── .gitattributes         # Cross-platform LF normalization (Windows/Linux/macOS consistent Git diffs)
├── .editorconfig          # Consistent editor indentation & LF defaults
├── ecosystem.config.cjs   # Hostinger KVM 1 VPS PM2 process definitions (bsf-frontend + bsf-backend)
└── docker-compose.dev.yml # Local PostgreSQL, S3-compatible object storage (RustFS), and Mailpit SMTP stack
```

---

## 8. Development Roadmap & Project Status

The platform follows a staged, phase-gated engineering roadmap:

- **Completed (`Stages 0–8`, `Step 57`, `Step 42B`, `Step 62`, `Step 63`, `Step 64 Milestones 1–10`, and `Phases B–J` Implementation):**
  - **Architecture & Local Infrastructure:** Architectural decisions, project skeletons, strict environment validation, cross-platform LF `.gitattributes`/`.editorconfig`, and local containerised backing services.
  - **Database & Security Foundation:** Full PostgreSQL/Prisma schema (`20261222000000_init_schema` + `20261223000000_phase_b_finance_profile_and_archive_schema`), `PatientFinanceProfile` decoupling trigger, `33` RBAC permissions, idempotent seed data, security middleware, audit logging, Resend HTTPS email + Svix webhook verification, session authentication, and RBAC guards.
  - **Backend APIs & Admin Portal:** Complete REST API coverage across all public and administrative modules, plus the responsive React/Vite Admin SPA (`/admin`, `/admin/admissions/archives`, `/admin/finance/overview`).
  - **Public Website & SEO:** Complete public Next.js website covering all institutional, awareness, donation, enquiry, preview, revalidation, and SEO routes, with an image-backed `AnnouncementBanner` that supports saved image focus and adjustable opacity.
  - **Admissions, Archives, Finance & Automated Statement Pipeline (`Step 42B` + `Step 64` + `Phases B–J`):** Internal 6-section admission dossier, private `patient-photos/` storage boundary (`#5`), B2 encrypted admission archiving (`bsf-patient-admission-archive-*`) with read-only sidecar viewer & verified Restore, 6-type INR finance ledger, strict `Outstanding Dues > 0` overview + `SUPER_ADMIN` email, off-VPS Playwright `SF-REP-04` + `qpdf` PDF worker (`CONCURRENCY=1`), patient-scoped private Supabase S3 archive storage (`monthly-statement.pdf` / `discharge-settlement.pdf`) + 3-month `PURGED` lifecycle, monthly IST schedulers (`10:30 AM` statement batcher & `12:00 PM` email dispatcher), daily Supabase DB/S3 storage monitor (`08:07 AM IST`), and 3-month post-discharge B2-backed finance cleanup (`#6`).
  - **Ops Resilience & Local QA Suites (`Steps 54–57`, `62–63`, `Phase K` Local):** Automated unit (`36/36` backend, `7/7` frontend), integration E2E (`26/26` backend, `111` tests), Playwright/Axe accessibility baseline, seeded frontend Playwright E2E coverage in `frontend-ci.yml`, path-filtered CI pipelines, DB keepalive workflow, and AES-256-GCM Backblaze B2 encrypted backup (`5 daily + 1 monthly` retention) & ephemeral restore drill workflows (`bsf-db-backups-preprod` / `bsf-db-backups-prod`).
- **Next / Launch & Rollout Track (`Steps 58–61`, `Step 64 Milestones 11–12`, `Phases K–L`):**
  - **Phase 1 Pre-Production Verification (`Phase K` Active):** `apps/frontend` (`https://bsf-website-woad.vercel.app/`) + `apps/backend` (`https://bsf-api-preprod.up.railway.app/`) + Pre-Prod Supabase Postgres (`ap-northeast-1`) + Backblaze B2 (`bsf-db-backups-preprod` & `bsf-patient-admission-archive-preprod`) + GitHub `preprod` environment workflows (apply `20261223000000` migration, run `migrate:patient-photos`, execute `DRY_RUN=true` checks, and run `apps/frontend` Playwright checks).
  - **Phase 2 Production Go-Live (`Phase L`, Sign-Off Gated):** Provision & harden the Hostinger KVM 1 VPS (`apps/frontend` + `apps/backend` via PM2 & Nginx SSL), switch to Production Supabase Postgres & `bsf-*-prod` buckets, verify live Supabase usage thresholds (`#9`), replace `[PLACEHOLDER]` copy with verified foundation records, and run production launch checks (`Milestone 12`).
- **Future Expansion Hooks (Phase 2+):**
  - Designed to cleanly accommodate bilingual (Bengali/English) CMS content, WhatsApp Business API notifications, volunteer/appointment workflows, and verified donation payment integration.

---

## 9. Project Documentation

Detailed specifications and planning records are maintained in the `docs/` directory:

- [Problem Statement](docs/problemStatement.txt) — Domain background, objectives, user roles, functional/non-functional requirements, and ethical guardrails.
- [Project Context](docs/context.md) — Living record of confirmed architectural decisions (`DEC-01`–`DEC-09`), locked expansion decisions (`#1–#11`), placeholder rules (`INF-01`–`INF-05`), and progress log (`v1.73`).
- [Architecture Plan](docs/architecturePlan.md) — Detailed system design, database architecture, API conventions, security matrix, and testing/operations blueprint.
- [Implementation Plan](docs/implementationPlan.md) — Staged, step-by-step build tracker across all 10 stages (including Step 42B).
- [Deployment Plan](docs/deploymentPlan.md) — Sequential two-phase deployment guide (v2.0: Phase 1 Pre-Production on Vercel + Railway → Sign-Off → Phase 2 Production on Hostinger Paris VPS + Cloudflare Free Option A2 + Supabase `eu-west-3` + Backblaze B2 EU Central `eu-central-003` + `bolpurshantifoundation.in`). [Production Region Topology](docs/production-region-topology.md) documents latency verification, data residency, Free Tier limits, and go-live gates.
- [Financial Automation Specification Pack](docs/financial-automation/discovery-report.md) — 12-document architecture, DB schema, calculation rules (`Option A`), PDF rendering, worker queue, GitHub Actions, Resend email, security, testing, and runbook pack (`Step 64`).
- [Content Carousels and Document Watermarks](docs/content-carousels-and-document-watermarks.md) — Public carousel scope, announcement image treatment, Admin watermark settings, document generation coverage, and verification commands.
- [Edge Cases & Fixes Log](docs/edgeCases.md) — Catalogued edge-case hardening and UI/API resolution history.
- [Project To-Do List](docs/todoList.txt) — Admin portal expansion requirements (`PART 0`) and QA, CI/CD, deployment, and handover checklist.
