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

    API --> DB["PostgreSQL Database"]
    API --> Storage["S3-Compatible Object Storage"]
    API --> Mail["Resend HTTPS Email API (or Local Mailpit SMTP)"]
```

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
| **Deployment & Local Infra** | Vercel + Railway (Pre-Prod), GoDaddy VPS (Prod Apps), Separate Free Asia Managed PostgreSQL (Supabase / Prisma Postgres, No Card), Backblaze B2 (Encrypted Backups), R2/Supabase Storage (Media), Docker Compose | Two-phase rollout (Pre-Production sign-off before Production VPS) with separate off-VPS Asia PostgreSQL & zero-cost GitHub Actions backups |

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
- **Media Library & Global Settings:** Centralised asset library with consent tagging and global configuration for foundation identity, Bolpur contact details, social channels, SEO defaults, donation disclosure state, and site-wide announcement banners.
- **Governance:** Admin user lifecycle management, role/permission assignment, and searchable audit log inspection.

### 5.3 Role-Based Access Control (RBAC)
Access is enforced strictly on the backend server via granular permissions mapped to roles:
- **`SUPER_ADMIN`:** Complete system administration, user/role governance, audit log visibility, settings, content, media, and enquiries.
- **`ADMIN`:** Full operational management across website content, enquiries, media, staff, and site settings.
- **`CONTENT_MANAGER`:** Authoring, drafting, media uploads, and publishing across CMS modules.
- **`ENQUIRY_MANAGER`:** Viewing enquiries, updating follow-up statuses, and recording internal notes (with configurable export control).
- **Planned Expansion (`STAFF` & Custom Roles):** Extensible RBAC matrix supporting `STAFF` and custom super-admin-assigned permissions for upcoming internal operational modules.

### 5.4 Logical Data Domains
The PostgreSQL data model is organised into four cohesive domains:
1. **Identity, Sessions & Access Control:** Admin users, roles, granular permissions, assignments, revocable server-side sessions, and single-use password reset tokens.
2. **Enquiries & Follow-Up Tracking:** Public enquiry submissions (with consent timestamps and retention tracking) and internal staff follow-up timelines.
3. **CMS & Public Information:** Website pages and structured sections, services, staff members, gallery items, testimonials, announcements, blog articles, and FAQ categories/entries.
4. **Media, Settings & Governance:** Object-storage media asset records, global website configuration entries, and append-only audit logs.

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
│   └── backend/           # Independent NestJS REST API, Prisma schema & co-hosted Admin SPA
│       └── admin-ui/      # React/Vite Administrative Portal UI
├── docs/                  # Living requirements, context, architecture & implementation plans
├── .github/workflows/     # Path-filtered CI/CD pipelines (frontend-ci.yml, backend-ci.yml)
└── docker-compose.dev.yml # Local PostgreSQL, S3-compatible object storage, and test SMTP stack
```

---

## 8. Development Roadmap & Project Status

The platform follows a staged, phase-gated engineering roadmap:

- **Completed (Stages 0–7):**
  - **Architecture & Local Infrastructure:** Architectural decisions, project skeletons, strict environment validation, and local containerised backing services.
  - **Database & Security Foundation:** Full PostgreSQL/Prisma schema, constraints, idempotent seed data, security middleware, response/error standards, audit logging, email/revalidation adapters, session authentication, and RBAC guards.
  - **Backend APIs & Admin Portal:** Full REST API coverage across all public and administrative modules, plus the responsive React/Vite Admin SPA.
  - **Public Website & SEO:** Complete public Next.js website covering all institutional, awareness, enquiry, preview, revalidation, and SEO routes.
- **Upcoming Core Verification & Launch (Stages 8–9):**
  - Automated end-to-end, accessibility, security, and performance verification suites, CI/CD workflow enforcement, **Phase 1 Pre-Production deployment** (Vercel + Railway) with stakeholder sign-off, **Phase 2 Production deployment** (GoDaddy VPS) with backup drills, and replacement of approved placeholders with verified foundation data.
- **Independent Extension Track (Step 42B — Scheduled Separately / Handle Later):**
  - **Internal Admin Portal Only (Non-Blocking):** Admission Details (`patient_admissions` 6-section intake, `PATIENT_NAME` PK lookup dashboard, and Simple Text `.txt` / Word `.docx` / CSV export) and Patient Account / Finance Management (`patient_financial_transactions` INR ledger linked to `PATIENT_NAME`, pending/completed check-uncheck & cancelled/refunded toggles, dashboard edits, and Excel-compatible CSV export), governed by `SUPER_ADMIN` & `ADMIN` RBAC permissions. Designed to roll out independently at any time via additive backend migration and `/admin` rebuild with zero impact on the public website or core launch timeline.
- **Future Expansion Hooks (Phase 2+):**
  - Designed to cleanly accommodate bilingual (Bengali/English) CMS content, WhatsApp Business API notifications, volunteer/appointment workflows, and verified donation payment integration.

---

## 9. Project Documentation

Detailed specifications and planning records are maintained in the `docs/` directory:

- [Problem Statement](docs/problemStatement.txt) — Domain background, objectives, user roles, functional/non-functional requirements, and ethical guardrails.
- [Project Context](docs/context.md) — Living record of confirmed architectural decisions (`DEC-01`–`DEC-05`), placeholder rules (`INF-01`–`INF-05`), and progress log.
- [Architecture Plan](docs/architecturePlan.md) — Detailed system design, database architecture, API conventions, security matrix, and testing/operations blueprint.
- [Implementation Plan](docs/implementationPlan.md) — Staged, step-by-step build tracker across all 10 stages (including Step 42B).
- [Deployment Plan](docs/deploymentPlan.md) — Isolated, living two-phase deployment guide (Phase 1 Pre-Production on Vercel + Railway → Sign-Off → Phase 2 Production on GoDaddy VPS).
- [Project To-Do List](docs/todoList.txt) — Admin portal expansion requirements (`PART 0`) and QA, CI/CD, deployment, and handover checklist.
