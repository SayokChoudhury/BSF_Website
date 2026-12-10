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
| **Development Environment** | Google Antigravity IDE |
| **Current Phase** | Phase 1 — Requirement Analysis (Pre-Planning) |
| **Context Version** | 1.0 |
| **Last Updated** | 2026-12-01 |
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
- **Patient Admission Details Portal (Step 42B Admin-Only Expansion):** Restricted exclusively to `SUPER_ADMIN` and `ADMIN` inside `/admin`. Captures all 6 intake/clinical/discharge sections (`Patient Personal Information` [11 fields], `Admission Information` [10 fields], `Addiction History` [10 fields], `Medical and Psychological History` [11 fields], `Treatment and Counselling Records` [10 fields], and `Discharge Information` [9 fields]) keyed by `PATIENT_NAME`, with **Patient Name prefilled/auto-complete search suggestions backed by PostgreSQL entries**, lookup dashboard display, and Simple Text (`.txt`) / Word (`.docx`) document export.
- **Patient Account & Finance Management Portal (Step 42B Admin-Only Expansion):** Restricted exclusively to `SUPER_ADMIN` and `ADMIN` inside `/admin`. Tracks all patient financial entries strictly in **INR (`₹`)** linked via Foreign Key to the patient account (`PATIENT_NAME` PK in `patient_admissions`), capturing `transaction_type`, `category`, `transaction_date`, `transaction_amount_inr`, `transaction_reason`, `payment_method`, `reference_no`, and completion status (`PENDING` / `COMPLETED` check-uncheck toggle, plus `CANCELLED` / `REFUNDED` tracking). Provides a live Admin UI dashboard with **Patient Name prefilled/auto-complete search suggestions from DB entries** to view/update transactions and compute INR totals, plus an Excel-compatible **CSV export** of each patient's full financial history.

---

## 7. TECHNICAL, DATA & API CONTEXT

### 7.1 Confirmed Technology Stack

- **Repository Layout (`DEC-01`):** Independent app workspaces (`apps/frontend`, `apps/backend`) inside one repo with separate dependencies, builds, `.env`, and deployments
- **Frontend:** Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui
- **Backend (`DEC-02`):** Node.js, TypeScript, NestJS REST API + co-hosted React/Vite Admin SPA (`/admin`), OpenAPI/Swagger
- **Authentication (`DEC-03`):** Argon2id password hashing + DB-backed `HttpOnly` Secure session cookies + CSRF protection
- **Database & ORM:** PostgreSQL 16 + Prisma ORM (versioned migrations + seed scripts)
- **Validation:** Zod / DTO validation schemas
- **Object Storage:** Supabase Storage or Cloudflare R2 (S3-compatible)
- **Testing:** Vitest (unit/integration), Supertest (API/RBAC), Playwright + `@axe-core/playwright` (E2E/accessibility)
- **Hosting (`DEC-04`):** Frontend on Vercel; Backend on Render/Railway; Managed PostgreSQL (Supabase/Neon); Object Storage on Cloudflare R2 / Supabase Storage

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
- `/api/v1/admin` — Dashboard stats, RBAC user/role management, audit logs, and Step 42B `admin/admissions` & `admin/finance` CRUD/query/export endpoints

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
| `DEC-04` | Infra | Target hosting providers & two-phase rollout strategy | Approved | **Phase 1 (Pre-Production):** Vercel (Frontend) + Railway (Backend + Admin UI + Postgres); **Phase 2 (Production, post-sign-off):** GoDaddy VPS (Ubuntu + Nginx/SSL + PM2) + Cloudflare R2/Supabase Storage (`docs/deploymentPlan.md`) |
| `INF-01` | Institutional | Official registered name, legal/trust registration info, verified history, vision/mission | Use Placeholder | Approved `[PLACEHOLDER]` mode (keep Bolpur Shanti Foundation, Estd. 2018; populate verified text later in CMS) |
| `INF-02` | Contact | Verified Bolpur address, office hours, phone(s), email(s), WhatsApp number, map link | Use Placeholder | Approved `[PLACEHOLDER]` mode (keep Bolpur, Birbhum, West Bengal; placeholder phone/WhatsApp/email/map until verified) |
| `INF-03` | Services | Verified list of offered rehabilitation/counselling services & clinical availability | Use Placeholder | Approved `[PLACEHOLDER]` non-clinical draft services from `problemStatement.txt` until verified |
| `INF-04` | Team & Media | Verified staff profiles/qualifications, brand logo, consent-approved photos/testimonials | Use Placeholder | Approved `[PLACEHOLDER]` mode; keep unverified qualifications and unconsented testimonials hidden |
| `INF-05` | Legal/Donations | Whether donation details/bank info are authorised for Phase 1 + privacy policy text | Use Placeholder | Show donation enquiry form only (`bankDetailsAuthorized: false`) + standard draft privacy/disclaimer text |
| `DEC-05` | UI/UX & Mocks | Alignment of Stitch UI mocks (`docs/ui-mocks`) with backend contracts, palette, and non-EHR guardrails | Approved | Option A across all 5 checks: (1) strip EHR/MFA/HIPAA/PDF/newsletter widgets; (2) use `#F8FAF9` warm off-white + `#FFFFFF` cards + `#1E5F5B` teal palette (`DESIGN.md` prose / §6.3) and fix header/table/logo UI defects; (3) align Media (`5 MB`), 6-section `/admin/settings`, `/admin/users`, and read-only `/admin/audit-logs` strictly to backend APIs; (4) build missing Admin/Public screens directly in code matching the approved design system; (5) keep `[PLACEHOLDER]` copy & separate `/donate` + `/faq` routes, populating verified foundation content via Admin CMS later |

---

## 10. CONTEXT EVOLUTION LOG

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-01` | Antigravity | Initial living `context.md` synthesised from `docs/problemStatement.txt`. |
| `1.1` | `2026-12-01` | Antigravity | Completed Step 01: Locked `DEC-01`–`DEC-04` architectural, backend, auth, and hosting decisions. |
| `1.2` | `2026-12-01` | Antigravity | Completed Step 02: Confirmed `[PLACEHOLDER]` strategy for `INF-01`–`INF-05` until verified data is supplied. |
| `1.3` | `2026-12-01` | Antigravity | Completed Stage 0 (Step 03): Verified Node.js (`v26.14.0`), npm (`11.21.3`), Git (`2.56.1.windows.1`), and Docker (`29.10.1`). |
| `1.4` | `2026-12-01` | Antigravity | Completed Step 04: Created `apps/frontend`, `apps/backend`, `.github/workflows`, `.gitignore`, and initialised Git repository. |
| `1.5` | `2026-12-01` | Antigravity | Completed Step 05: Created `docker-compose.dev.yml` (`postgres:16-alpine`, `rustfs/rustfs:latest` replacing removed `minio/minio`, `axllent/mailpit`) and verified running containers & Mailpit (`200 OK`). |
| `1.6` | `2026-12-01` | Antigravity | Completed Step 06: Initialised `apps/frontend` (Next.js 16.4.6, React 19, TypeScript, Tailwind CSS v4, shadcn/ui Radix, `lucide-react`, `zod`, `react-hook-form`, `@hookform/resolvers`), verified zero DB dependencies and `http://localhost:3000` (`200 OK`). |
| `1.7` | `2026-12-01` | Antigravity | Completed Step 07: Initialised `apps/backend` (NestJS 12, TypeScript ESM, Vitest, Swagger, Helmet, Throttler, Argon2, Pino, Sharp, S3 SDK, Nodemailer), set default port `4000`, verified build/lint/test and `http://localhost:4000` (`200 OK`). |
| `1.8` | `2026-12-01` | Antigravity | Completed Stage 1 (Step 08): Created `.env.example` and local `.env`/`.env.local` files for both apps with Zod startup validation; verified fail-fast on missing `DATABASE_URL` and clean startup when valid. |
| `1.9` | `2026-12-01` | Antigravity | Completed Step 09: Installed Prisma `7.10.1` (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg`), configured `prisma.config.ts`, defined all 7 PostgreSQL enums in `prisma/schema.prisma`, and verified `prisma validate`. |
| `1.10` | `2026-12-01` | Antigravity | Completed Step 10: Added Auth & RBAC models (`AdminUser`, `Role`, `Permission`, `RolePermission`, `UserRoleAssignment`, `AuthSession`, `PasswordResetToken`) to `prisma/schema.prisma` and verified `prisma validate`. |
| `1.11` | `2026-12-01` | Antigravity | Completed Step 11: Added `Enquiry` and `EnquiryFollowUp` models to `prisma/schema.prisma` with consent, retention, assignee relations, and indexes; verified `prisma validate`, format check, build, and lint. |
| `1.12` | `2026-12-01` | Antigravity | Completed Steps 13 & 12: Added Media/Settings/Audit models (`MediaAsset`, `WebsiteSetting`, `AuditLog`) first, then CMS/Content models (`WebsitePage`, `PageSection`, `Service`, `StaffMember`, `GalleryItem`, `Testimonial`, `Announcement`, `BlogArticle`, `FaqCategory`, `Faq`) with all relations resolved; verified `prisma validate` and formatting. |
| `1.13` | `2026-12-01` | Antigravity | Completed Step 14: Created and applied migration `20261201104055_init_schema` with 5 ethical `CHECK` constraints and 5 partial indexes; generated Prisma Client (`7.10.1`) and verified all tables, constraints, indexes, build, and lint. |
| `1.14` | `2026-12-01` | Antigravity | Completed Stage 2 (Step 15): Built idempotent `prisma/seed.ts` (4 roles, 15 permissions, Argon2id Super Admin, 6 settings, 7 pages, 10 sections, 2 FAQ categories, 6 draft placeholder FAQs); verified double-run idempotency in PostgreSQL. |
| `1.15` | `2026-12-01` | Antigravity | Completed Step 16: Configured Helmet security headers, strict `FRONTEND_ORIGIN` CORS allowlist, `cookie-parser`, `nestjs-pino` PII-redacting logger, and global `@nestjs/throttler` rate limiting (`60 req/min`); verified build, lint, unit/e2e tests, and live HTTP headers. |
| `1.16` | `2026-12-01` | Antigravity | Completed Step 17: Created `ResponseEnvelopeInterceptor`, `GlobalExceptionFilter` (HTTP, malformed JSON, Prisma `P2002`/`P2025`/`P2003`/`P2004`, safe 500 fallback), and `ZodValidationPipe` (`422` field details); registered globally in `AppModule` and verified all unit, E2E, and live HTTP checks. |
| `1.17` | `2026-12-01` | Antigravity | Completed Step 18: Created global `PrismaModule`/`PrismaService` (`@prisma/adapter-pg`), `HealthController` (`GET /api/v1/health` running `SELECT 1`), and Swagger UI (`/api/docs` when `NODE_ENV !== 'production'`); verified unit/E2E tests and live endpoints. |
| `1.18` | `2026-12-01` | Antigravity | Completed Step 19: Built append-only `AuditLogsModule`/`AuditLogsService` (with recursive password/token/PII metadata redaction and no update/delete methods), `@AuditAction(...)` decorator, and global `AuditLogInterceptor`; verified unit and PostgreSQL integration tests. |
| `1.19` | `2026-12-01` | Antigravity | Completed Stage 3 (Step 20): Built global `MailerModule`/`MailerService` (password reset & PII-free enquiry alert emails via SMTP/Mailpit) and `RevalidationModule`/`RevalidationService` (graceful ISR webhook client); verified all unit/E2E tests and live Mailpit delivery. |
| `1.20` | `2026-12-01` | Antigravity | Completed Step 21: Built `AuthModule` (`/api/v1/auth/login`, `/logout`, `/me`) with Argon2id verification, 5-attempt/min rate limit, 15-min lockout after 5 failures, SHA-256 `auth_sessions`, `HttpOnly` + `SameSite=Lax` cookies, CSRF cookie, and audit logging; verified unit and PostgreSQL E2E tests. |
| `1.21` | `2026-12-01` | Antigravity | Completed Step 22: Added `/api/v1/auth/forgot-password`, `/reset-password`, and `/refresh` session rotation with 20-minute single-use SHA-256 reset tokens, Mailpit/SMTP email delivery, session revocation on reset, and audit logging; verified unit and PostgreSQL/Mailpit E2E tests. |
| `1.22` | `2026-12-01` | Antigravity | Completed Step 23: Added `@RequirePermissions(...)`, `@CurrentUser()`, `AuthGuard`, `CsrfGuard` (Origin/Referer allowlist + constant-time `bsf_csrf` / `X-CSRF-Token` double-submit), and `RbacPermissionsGuard`; made `AuthModule` global and verified unit + PostgreSQL RBAC/CSRF E2E tests. |
| `1.23` | `2026-12-01` | Antigravity | Completed Stage 4 (Step 24): Built `UsersRbacModule` (`GET/POST/PATCH/DELETE /api/v1/admin/users`, `PATCH /:id/roles`, `GET /api/v1/admin/roles`) with Argon2id hashing, self-deactivation/self-role-lock protection, session revocation on deactivate, and audit logging, plus `GET /api/v1/admin/audit-logs` with pagination and filters (`actorId`, `action`, `resourceType`, `from`, `to`); verified unit and PostgreSQL E2E tests. |
| `1.24` | `2026-12-01` | Antigravity | Completed Step 25: Built global `StorageModule`/`ObjectStorageService` (`@aws-sdk/client-s3` for RustFS/R2/Supabase) and `MediaModule` (`/api/v1/admin/media` GET, POST, PATCH, DELETE) enforcing 5 MB limit, `file-type` magic bytes (`jpeg`/`png`/`webp`), `sharp` auto-orient/EXIF strip/1920px WebP conversion, published-reference delete protection, and audit logging; verified unit and live RustFS/PostgreSQL E2E tests. |
| `1.25` | `2026-12-01` | Antigravity | Completed Step 26: Built `SettingsModule` (`GET /api/v1/settings/public`, `GET /api/v1/admin/settings`, `PATCH /api/v1/admin/settings/:key`) with per-key Section 4.3D Zod validation, `bankDetailsAuthorized` guard (`INF-05`), referenced `MediaAsset` validation/URL resolution, `WEBSITE_SETTING_UPDATED` audit logging, and `RevalidationService.revalidateTags(['settings'])`; verified unit and PostgreSQL E2E tests. |
| `1.26` | `2026-12-01` | Antigravity | Completed Step 27: Built public `POST /api/v1/enquiries` endpoint (`EnquiriesModule`) with strict Zod consent/phone/email validation, `website` honeypot spam rejection (`400 SPAM_DETECTED`), `5 req / 10m / IP` throttle, transactional `BSF-YYYY-NNNNNN` reference code allocation, `consentAt` + 365-day `retentionExpiresAt` persistence, and PII-free Mailpit/SMTP staff alert; verified unit and PostgreSQL/Mailpit E2E tests. |
| `1.27` | `2026-12-01` | Antigravity | Completed Step 28: Built `/api/v1/admin/enquiries` (`GET` list/search/filter, `GET /export` formula-safe CSV stream, `GET /:id` detail + timeline, `PATCH /:id` status/assignee, `POST /:id/follow-ups` transactional note + optional status transition) protected by `enquiry:read`/`enquiry:update`/`enquiry:export` RBAC permissions and audit logging; verified unit and PostgreSQL E2E tests. |
| `1.28` | `2026-12-02` | Antigravity | Completed Step 30: Built `ServicesModule` (`GET /api/v1/services`, `GET /api/v1/services/:slug`, and `/api/v1/admin/services` CRUD + `publish`/`unpublish`/`DELETE`) enforcing clinical review confirmation (`isClinical && !clinicalReviewed` blocked with `400 BadRequest`), `content:*` RBAC permissions, audit logging, and `RevalidationService.revalidateTags(['services', 'home'])`; verified unit and PostgreSQL E2E tests. |
| `1.29` | `2026-12-02` | Antigravity | Completed Step 29: Built `PagesModule` (`GET /api/v1/pages/:slug`, `GET /api/v1/pages/:slug/preview`, `GET/PATCH /api/v1/admin/pages/:slug`, `PATCH .../sections/:sectionKey`, `POST .../publish`/`unpublish`, and `POST /api/v1/admin/preview-token`) with 5-minute HMAC-SHA256 draft preview tokens (`PREVIEW_SECRET`), `content:*` RBAC enforcement, audit logging, and `RevalidationService.revalidateTags(['pages', 'page:<slug>'])`; verified unit and PostgreSQL E2E tests. |
| `1.30` | `2026-12-02` | Antigravity | Completed Step 31: Built `StaffModule` (`GET /api/v1/staff` and `/api/v1/admin/staff` CRUD, `PATCH /reorder`, `publish`/`unpublish`, `DELETE`) with public qualification-verification gating (`qualifications: null` unless `qualificationsVerified === true`), `@RequirePermissions('staff:manage')` RBAC, shared `media-ref.util.ts`, audit logging, and `RevalidationService.revalidateTags(['staff', 'about'])`; verified unit and PostgreSQL E2E tests. |
| `1.31` | `2026-12-02` | Antigravity | Completed Step 32: Built consent-gated `GalleryModule` (`GET /api/v1/gallery`, `/api/v1/admin/gallery` CRUD + `publish`/`unpublish`/`DELETE`, enforcing `consentVerified = true` and `IMAGE`/`VIDEO_EMBED` constraints) and `TestimonialsModule` (`GET /api/v1/testimonials`, `/api/v1/admin/testimonials` CRUD + `publish`/`unpublish`/`DELETE`, enforcing `consentDocumented = true` and omitting `consentReference` publicly), both with `content:*` RBAC, audit logging, and `RevalidationService`; verified unit and PostgreSQL E2E tests. |
| `1.32` | `2026-12-02` | Antigravity | Completed Step 33: Built `html-sanitizer.util.ts` (XSS script/iframe/event/javascript-URL stripping), `AnnouncementsModule` (`GET /api/v1/announcements` & `/:slug` ordered pinned-first, plus `/api/v1/admin/announcements`), and `BlogModule` (`GET /api/v1/blog` & `/:slug` with `topic`/`search` filters, plus `/api/v1/admin/blog` enforcing `medicallyReviewed = true` when `isMedicalTopic = true`), with `content:*` RBAC, audit logging, and `RevalidationService`; verified unit and PostgreSQL E2E tests. |
| `1.33` | `2026-12-02` | Antigravity | Completed Step 34: Built `FaqsModule` (`GET /api/v1/faqs` returning ordered categories nested with ordered published FAQs, plus `/api/v1/admin/faq-categories` and `/api/v1/admin/faqs` CRUD/publish/unpublish/delete with `content:*` RBAC, rich-text HTML sanitization on `answer`, `409` delete protection for non-empty categories, audit logging, and `RevalidationService.revalidateTags(['faqs'])`); verified with unit and PostgreSQL E2E tests. |
| `1.34` | `2026-12-02` | Antigravity | Completed Step 35 (completing Stage 5 Backend APIs): Built `DashboardModule` (`GET /api/v1/admin/dashboard` guarded by `dashboard:read`) computing real PostgreSQL enquiry counts (`totalEnquiries`, `newEnquiries`, `pendingEnquiries`, `countsByCategory`), CMS `publishedVsDraftCounts` (`pages`, `services`, `announcements`, `blog`, `faqs`, `staff`, `gallery`, `testimonials`), and latest 10 `recentAdminActions`, strictly scoped to caller RBAC permissions (`enquiry:read`, `content:read_draft`, `audit:read`); verified with unit and PostgreSQL E2E tests. |
| `1.35` | `2026-12-02` | Antigravity | Cross-verified `docs/ui-mocks/admin` and `docs/ui-mocks/public` against all specification documents and recorded `DEC-05` (Option A approved across all 5 UI/scope/theme/content alignment decisions) prior to Stage 6. |
| `1.36` | `2026-12-02` | Antigravity | Completed Step 36: Initialised React 19 + TypeScript + Vite + Tailwind v4 Admin SPA inside `apps/backend/admin-ui` (`#F8FAF9` / `#FFFFFF` / `#1E5F5B` design system per `DEC-05`), typed cookie/CSRF `apiFetch` client with automatic single-flight refresh, `AuthProvider` (`/api/v1/auth/me`), `/admin/login`, `/admin/forgot-password`, `/admin/reset-password`, and responsive RBAC-filtered `AdminLayout` sidebar/drawer; wired NestJS `/admin` static + SPA fallback hosting (`admin-ui-static.ts`) and Helmet CSP; verified combined build, lint, unit, and E2E tests. |
| `1.37` | `2026-12-02` | Antigravity | Completed Step 37: Built `DashboardPage.tsx` (`apps/backend/admin-ui/src/pages/DashboardPage.tsx`) powered by `GET /api/v1/admin/dashboard` with permission-gated enquiry KPI cards (`New`, `Pending`, `Admission`, `Donation`, `Total`), category breakdown bars, CMS published/draft table, quick actions, and latest 10 `Recent Admin Actions` audit table (`audit:read`); verified combined build, `oxlint`, unit, and E2E tests. |
| `1.38` | `2026-12-02` | Antigravity | Completed Step 38: Added `GET /api/v1/admin/enquiries/assignees` (`enquiry:read` scoped) and built `EnquiriesListPage.tsx` (search by name/phone/reference, status/category/assignee/date filters, responsive table + mobile cards, pagination, `enquiry:export`-gated CSV download) and `EnquiryDetailPage.tsx` (non-EHR enquirer contact view, status/assignee updates, atomic follow-up note form with optional status transition & date, chronological timeline); verified combined build, `oxlint`, unit, and E2E tests. |
| `1.39` | `2026-12-02` | Antigravity | Completed Step 39: Built the Admin Media Library screen and reusable picker (`types/media.ts`, `api-client.ts`, `UploadMediaModal.tsx`, `EditMediaModal.tsx`, `MediaPickerModal.tsx`, `MediaLibraryPage.tsx`, and `/media/*` route in `App.tsx`) featuring drag-and-drop uploads with `5 MB` / `JPEG|PNG|WebP` validation, mandatory `altText` + `category` gate, informed-consent verification checkbox, category/consent/search grid filtering, copy-URL and lightbox preview, metadata editing, `media:delete`-gated deletion with `409` reference-conflict feedback, and pagination; verified combined build, `oxlint`, unit, and E2E tests. |
| `1.40` | `2026-12-02` | Antigravity | Completed Step 40: Added `previewUrl` on `POST /api/v1/admin/preview-token` (`pages.schemas.ts`, `pages.service.ts`), shared CMS types/badges (`types/cms.ts`, `ContentStatusBadge.tsx`), Pages/Services/Staff API client helpers (`api-client.ts`), and built `PagesEditorPage.tsx` (page metadata/SEO + structured & raw-JSON section editor with **Save Draft**, **Preview** new-tab + draft payload inspector, **Publish**/**Unpublish**, and `MediaPickerModal`), `ServicesAdminPage.tsx` (CRUD table/cards, `MediaPickerModal` cover image picker, and explicit `isClinical` without `clinicalReviewed` publish block/warning), and `StaffAdminPage.tsx` (CRUD table/cards, `MediaPickerModal` portrait picker, `qualificationsVerified` privacy gate toggle, and inline `PATCH /reorder`); wired `/pages/*`, `/services/*`, `/staff/*` in `App.tsx`; verified combined build (`tsc --noEmit && vite build`), `oxlint`, unit, and E2E tests. |
| `1.41` | `2026-12-02` | Antigravity | Completed Step 41: Extended `types/cms.ts` and `api-client.ts` for Gallery, Testimonials, Announcements, Blog, and FAQs/Categories, and built `GalleryAdminPage.tsx` (`IMAGE`/`VIDEO_EMBED`, `MediaPickerModal`, publish disabled with explanation unless `consentVerified`), `TestimonialsAdminPage.tsx` (consent reference + publish disabled with explanation unless `consentDocumented`), `AnnouncementsAdminPage.tsx` (pin/unpin toggle, `eventStartAt`, `MediaPickerModal`, draft preview, publish/unpublish/delete), `BlogAdminPage.tsx` (`MediaPickerModal`, draft preview, publish disabled with explanation when `isMedicalTopic` lacks `medicallyReviewed`), and `FaqsAdminPage.tsx` (category CRUD, `409`-safe deletion, category & FAQ Move Up/Down ordering controls, publish/unpublish/delete); wired `/gallery/*`, `/testimonials/*`, `/announcements/*`, `/blog/*`, `/faqs/*` in `App.tsx`; verified combined build, `oxlint`, unit, and E2E tests. |
| `1.42` | `2026-12-03` | Antigravity | Completed Step 42 (Stage 6) & Steps 43–53 (Stage 7 public Next.js website), documented **Step 42B** Admin Portal expansion in `implementationPlan.md` & `todoList.txt`, added root `README.md`, and created living two-phase `docs/deploymentPlan.md` (Phase 1 Pre-Production on Vercel + Railway → Sign-Off → Phase 2 Production on GoDaddy VPS). |
| `1.43` | `2026-12-03` | Antigravity | Decoupled **Step 42B** into an independent, non-blocking Extension Track (`implementationPlan.md`, `todoList.txt`, `deploymentPlan.md`, `README.md`) so Stage 6 is complete, Stages 8–9 and Phases 1–2 deployment proceed unimpeded, and Step 42B can be implemented and rolled out independently later via additive backend migration + rebuild. |
| `1.44` | `2026-12-03` | Antigravity | Completed Step 54: Provisioned isolated `bsf_test_db` (migrated & seeded), wired `test/integration/setup-env.ts` in `vitest.config.e2e.ts`, added `test/unit/env-config.spec.ts`, Argon2id roundtrip test, `test/integration/rbac-matrix.e2e-spec.ts` (58 matrix tests across all `/api/v1/admin/*` modules), and auth lockout/rate-limit + public enquiry rate-limit/non-exposure E2E tests; verified `oxlint` (0 errors), 20 unit files (102 tests), and 18 integration files (91 tests). |
| `1.45` | `2026-12-03` | Antigravity | Completed Step 55: Configured Vitest + Testing Library (`vitest.config.mts`, `tests/unit/setup.ts`) and Playwright Chromium (`playwright.config.ts`, `start-test-backend.mjs` wired to `bsf_test_db`) in `apps/frontend`; created and passed 4 frontend unit test files (12 tests) and 6 Playwright E2E test suites (10 browser tests across 1440px & 375px viewports covering navigation, disclaimers, donation guardrails, `/enquire` -> `/admin/enquiries` triage, CMS publish ISR revalidation, signed draft preview/exit, and responsive drawer navigation). |
| `1.46` | `2026-12-03` | Antigravity | Completed Step 56 (Stage 8 Complete): Installed `@axe-core/playwright`, fixed WCAG 1.3.1 `<dl>` nesting on `/contact`, and created `tests/e2e/accessibility.spec.ts` passing all 27/27 Playwright + Axe checks (0 critical/serious violations across all 14 public routes, skip link, FAQ accordion & Gallery keyboard controls, and `prefers-reduced-motion`). Ran Lighthouse CLI against production build (`/` & `/enquire`: Accessibility 100, Best Practices 100, SEO 100, CLS 0) and `npm audit --omit=dev` (frontend: 0 issues; backend: noted transitive `effect <=3.22.0` advisory in `prisma` CLI). |
| `1.47` | `2026-12-03` | Antigravity | Completed Step 57: Created independent, path-filtered GitHub Actions workflows (`.github/workflows/frontend-ci.yml` and `.github/workflows/backend-ci.yml`) aligned with `master`/`main` branches, React Admin UI dependencies, and `postgres:16-alpine` + `mailpit` + `rustfs` integration test services; verified all backend (`tsc -p tsconfig.build.json --noEmit`, `admin-ui` typecheck) and frontend check commands locally. |
| `1.48` | `2026-12-08` | Antigravity | Updated **Step 42B** requirements across `implementationPlan.md`, `todoList.txt`, `deploymentPlan.md`, `edgeCases.md`, and `README.md` to omit 5-page document generation from project scope while retaining Admission Details, CSV Export, and Patient Account / Finance Management. |
| `1.49` | `2026-12-09` | Antigravity | Documented full **Step 42B — Admission Details Portal (Patient Details)** specification across `problemStatement.txt`, `context.md`, `architecturePlan.md`, `implementationPlan.md`, `deploymentPlan.md`, `edgeCases.md`, and `todoList.txt`: `SUPER_ADMIN` & `ADMIN` access, 6 structured input sections (61 total fields), `PATIENT_NAME` primary key in `patient_admissions`, dashboard query/display, and Simple Text (`.txt`) / Word (`.docx`) export (awaiting final Patient Account / Finance inputs before implementation). |
| `1.50` | `2026-12-09` | Antigravity | Documented **Step 42B — Patient Account & Finance Management Portal** requirements across all `docs/` files: INR (`₹`) currency transactions linked to `PATIENT_NAME` FK (`patient_admissions`), full transaction schema, pending/completed check-uncheck & cancelled/refunded tracking, Admin dashboard view/update UI, and Excel-compatible CSV financial history export. |
| `1.51` | `2026-12-09` | Antigravity | Added **Patient Name (`PATIENT_NAME`) prefilled/auto-complete DB search suggestions** requirement to both Step 42B Admin UI dashboards (**Admission Details** & **Patient Account / Finance Management**) across `docs/` specifications. |
| `1.52` | `2026-12-09` | Antigravity | Implemented and verified **Step 42B** end-to-end inside `apps/backend` + `/admin`: added Prisma models/migration `20261208185202_add_step_42b_admissions_finance`, seeded `admission:*` & `finance:*` RBAC permissions for `SUPER_ADMIN` & `ADMIN`, built `AdmissionsModule` (61-field 6-section intake, `PATIENT_NAME` PK, `/suggestions` autocomplete, `.txt`/`.docx`/`.csv` exporters) and `FinanceModule` (INR `₹` ledger linked via `PATIENT_NAME` FK, pending/settled check toggles, cancel/refund transitions, Excel-compatible CSV export), built `/admin/admissions` & `/admin/finance` UIs, and passed `oxlint` (`0` warnings/errors), `nest build` + `admin-ui` Vite build, `21` unit files (`110` tests), `19` PostgreSQL E2E files (`95` tests), and live Playwright Chromium UI checks. |
| `1.53` | `2026-12-09` | Antigravity | Migrated backend transactional email architecture to support **Resend HTTPS API** (`MAIL_PROVIDER=resend` via official `resend` SDK) alongside optional **Nodemailer SMTP** (`MAIL_PROVIDER=smtp` for local Mailpit / optional SMTP hosts) in `apps/backend/src/infrastructure/mailer/` (`MailConfigService`, `ResendMailProvider`, `SmtpMailProvider`, `MailerService`), added conditional Zod env validation (`RESEND_API_KEY`, `MAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL`, optional `MAIL_REPLY_TO`), documented Railway Free/Hobby SMTP port blocking and `onboarding@resend.dev` testing recipient restrictions in `deploymentPlan.md` and `docs/`, and verified mocked Resend SDK unit tests & CI Mailpit E2E delivery. |
