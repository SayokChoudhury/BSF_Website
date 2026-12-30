# TECHNICAL ARCHITECTURE & IMPLEMENTATION PLAN
## Bolpur Shanti Foundation Digital Platform

| Metadata | Details |
| :--- | :--- |
| **Document Status** | Baseline Implemented (`Stages 0–8`, `Step 42B`, `Steps 62–64 Milestones 1–10`) & **Expansion `Phases B–J` Implemented / Locally Verified** (`Phase K` Pre-Prod Dry-Run & `Phase L` VPS Prod Rollout Active) |
| **Version** | 2.7 (Hostinger VPS + Domain Provisioning; Phases B–J Implemented) |
| **Date** | 2026-12-28 |
| **Source Specifications** | [problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt), [context.md](file:///d:/BSF%20Website/docs/context.md) |
| **Scope** | Full-Stack Decoupled Web Platform (Public Website + Backend Admin/API + Off-VPS Workers) |
| **Execution Gate** | **Production (`Phase L`) remains strictly frozen until Pre-Production (`Phase K`) dry-runs, live quota verification (`#9`), and owner sign-off complete.** |

---

> **Confirmed production hosting decision (2026-12-29):** `DEC-04` keeps **Hostinger KVM 1 in Paris, France (`1 vCPU / 4 GB RAM / 50 GB NVMe`)** (Mumbai/Asia regions unavailable in hPanel), with domain **`bolpurshantifoundation.in`** registered at Hostinger (7-day `.in` verification). Authoritative DNS delegates to **Cloudflare Free (`Option A2`)**: `bolpurshantifoundation.in` & `www` are Proxied (Origin CA 15-yr cert, HTML uncached), while **`admin.bolpurshantifoundation.in`** stays DNS-only (Grey-cloud, Let's Encrypt Certbot, zero patient data through Cloudflare). Co-located **Supabase `eu-west-3` (Paris)** + **new Backblaze B2 EU Central (`eu-central-003`) account** eliminate Europe↔Asia query multiplication; loopback `API_BASE_URL=http://127.0.0.1:4000` avoids internal hairpinning. See [`deploymentPlan.md`](deploymentPlan.md) and [`production-region-topology.md`](production-region-topology.md).

## 1. EXECUTIVE SUMMARY & ARCHITECTURAL PRINCIPLES

The **Bolpur Shanti Foundation Digital Platform** is a decoupled two-application web system designed for a de-addiction and rehabilitation centre established in 2018 in Bolpur, Birbhum, West Bengal, India.

### 1.1 Core Architectural Principles

1. **Strict Application Decoupling:** Separate **Public Frontend Website** and **Backend Management Application** with independent dependencies, build pipelines, environment variables, and deployments, communicating solely via versioned HTTPS REST APIs (`/api/v1/*`).
2. **Privacy & Dignity by Design:** Enforce minimal public data collection (never collect clinical histories, diagnoses, or government IDs on public forms), never expose enquiries publicly, redact PII from logs, and enforce database/API consent checks before publishing gallery photos or testimonials.
3. **Non-EHR Scope Boundary:** Release 1 is strictly an institutional information, awareness, CMS, and enquiry management platform—explicitly excluding electronic health records (EHR) or patient treatment systems.
4. **Zero Fabricated Institutional Data:** Support structured placeholders and `DRAFT` -> `PUBLISHED` CMS workflows so unverified institutional details, staff qualifications, or clinical claims cannot go live accidentally.
5. **Server-Enforced Security & RBAC:** Enforce authentication, granular RBAC permissions, schema validation, rate limiting, and immutable audit logging on the backend server.
6. **Accessibility, Performance & Modularity:** Target **WCAG 2.2 AA**, strong **Core Web Vitals** on mobile networks, and clean adapter boundaries for future expansion (e.g., Bengali/English multilingual support, WhatsApp Business API, volunteer workflows).

---

## 2. RECOMMENDED TECHNOLOGY STACK

Final confirmation of items tagged `DEC-*` occurs in Phase 2 prior to Phase 3/4 coding.

### 2.1 Primary Stack & Rationale

| Layer | Recommended Choice | Technical Rationale | Alternative Considered |
| :--- | :--- | :--- | :--- |
| **Repository Layout** | **Independent App Workspaces** (`apps/frontend` + `apps/backend` in one repo, zero shared runtime code) | Simplifies docs and CI path-filtering while maintaining independent `package.json`, lockfiles, `.env`, builds, and deploys. | Two separate Git repositories (`DEC-01`) |
| **Public Frontend** | **Next.js 15+ (App Router), React 19, TypeScript (strict)** | SSR/ISR caching, dynamic SEO (`Metadata` API, `sitemap.ts`, `robots.ts`), `next/font`, `next/image`, zero DB exposure. | Astro / Remix |
| **Frontend Styling & UI** | **Tailwind CSS v4 + shadcn/ui (Radix UI) + Lucide Icons** | Accessible Radix primitives (keyboard, ARIA, focus management), calm design tokens, minimal runtime JS. | Material UI / Chakra UI |
| **Forms & Validation** | **React Hook Form + Zod** | Schema-driven client UX validation matching backend DTO rules, accessible error bindings. | Formik + Yup |
| **Backend Management App** | **Option A (Recommended): NestJS (TypeScript) REST API + bundled/co-hosted React/Vite Admin SPA** *(or)* **Option B: Separately Deployed Next.js Backend (Admin UI + `/api/v1/*` Route Handlers)** | **Option A** provides modular DI, native OpenAPI (`@nestjs/swagger`), Guards/Interceptors for RBAC & audit logs, and `@nestjs/throttler`, while serving the Admin SPA under `/admin` as one deployable Node.js service. **Option B** gives full Next.js parity across both apps. (`DEC-02`) | Express.js / Fastify |
| **Database** | **PostgreSQL 16** | Strong relational integrity, partial unique indexes, `CHECK` constraints, JSONB for structured page blocks/settings, ACID transactions. | MySQL 8 |
| **ORM & Migrations** | **Prisma ORM** | Declarative `schema.prisma`, versioned SQL migrations (`prisma migrate`), parameterised queries (SQLi prevention), TypeScript types, seed scripts. | Drizzle ORM |
| **Image & Media Pipeline** | **`sharp` + `file-type` + Supabase Storage S3-compatible API (selected production object store)** | Magic-byte inspection, WebP/responsive resizing, EXIF metadata stripping (removes GPS/device PII), decouples binaries from ephemeral server disks. | Local disk (prohibited) |
| **Auth & Security** | **Argon2id (`argon2`) + DB-backed Sessions (`HttpOnly` cookies or Refresh Rotation)** | GPU-resistant password hashing; server-side session table enables instant revocation, logout invalidation, and audit tracking. (`DEC-03`) | Stateless JWT only |
| **Email Transport** | **Resend HTTPS API (`resend` SDK via existing `ResendMailProvider`) & Optional Nodemailer SMTP (`MAIL_PROVIDER=smtp` dev fallback)** | Transactional password-reset links, enquiry alerts, and monthly PDF guardian statements over HTTPS port `443` (`ResendMailProvider` with custom domain `SPF`/`DKIM`/`DMARC` verified once for external Gmail/Yahoo/Rediffmail delivery; `SmtpMailProvider` kept strictly for local Mailpit / optional SMTP). | SMTP-only (blocked on Railway/VPS) |
| **Observability** | **Pino (JSON logs with PII redaction) + Sentry** | Redacts `password`, `token`, `phone`, `email`, `message` fields automatically while capturing latency and errors. | Winston |
| **Testing Stack** | **Vitest + Supertest + Playwright + `@axe-core/playwright` + Lighthouse CI** | Covers unit tests, API/RBAC integration tests against test PostgreSQL, E2E journeys, and automated WCAG 2.2 AA gates. | Jest + Cypress |
| **Hosting & Infra** | **Phase 1 (Pre-Prod):** Frontend on Vercel · Backend + Admin UI on Railway · Supabase `ap-northeast-1` (Tokyo) · B2 US East (`us-east-005`) · **Phase 2 (Production):** Frontend (`Next.js`) & Backend + Admin UI (`NestJS`) on **Hostinger KVM 1 Ubuntu 24.04 VPS in Paris, France (1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth)** with Nginx `1.24.0` (`listen 443 ssl http2;`) / PM2 + **Cloudflare Free (`Option A2`: public Orange-cloud, `admin.*` Grey-cloud)** + **Supabase `eu-west-3` (Paris)** + **new Backblaze B2 EU Central (`eu-central-003`) account** + optional 2 GB emergency swap · **Local Dev:** Docker Compose (Postgres + RustFS + Mailpit) | Co-locating Paris VPS + `eu-west-3` DB/Storage + `eu-central-003` B2 keeps query/archive RTT local while Kolkata/India traffic pays the India↔France hop once per request. Static assets cache on Cloudflare edge; zero patient data passes through Cloudflare. 4 GB RAM gives headroom while single-vCPU requires sequential builds and single fork-mode PM2 processes. (`DEC-04`) | Self-managed larger VPS / Local VPS Postgres |

> **Production geography note:** Hostinger Paris, Supabase `eu-west-3` (Paris), new Backblaze B2 `eu-central-003` (Amsterdam), Resend (`eu-west-1` send / US customer-data storage, root apex `bolpurshantifoundation.in`), and Cloudflare Free (`Option A2`, public site only) are locked. PostgreSQL dumps do not back up Supabase Storage file bytes, so add a separate media/private-object backup and restore workflow before heavy live dependence. See [`docs/production-region-topology.md`](production-region-topology.md).

---

## 3. SYSTEM ARCHITECTURE, BOUNDARIES & REQUEST LIFECYCLE

### 3.1 Container & Integration Architecture

```text
+------------------------------------------------------------------------------+
|                               PUBLIC INTERNET                                |
+--------------------------------------+---------------------------------------+
                                       |
         Public Visitors (HTTPS)       |       Admin Personnel (HTTPS)
                     |                 |                 |
                     v                 |                 v
+----------------------------------+   |   +-----------------------------------+
|      PUBLIC FRONTEND APP         |   |   |    BACKEND MANAGEMENT APP         |
|  (Next.js: Vercel / Hostinger KVM 1) |   |   |  (Railway Pre-Prod / Hostinger KVM 1) |
|                                  |   |   |                                   |
|  - SSR / ISR Public Pages        |   |   |  +-----------------------------+  |
|  - Dynamic SEO / JSON-LD         |   |   |  |  Admin Panel UI (/admin)    |  |
|  - Draft Preview Handler         |   |   |  |  (Desktop/Tablet + Mobile   |  |
|  - Accessible Public Forms       |   |   |  |   Enquiry Triage)           |  |
|  - Typed API Client              |   |   |  +--------------+--------------+  |
+----------------+-----------------+   |   |                 |                 |
                 |                     |   |                 v                 |
                 | HTTPS REST API      |   |  +-----------------------------+  |
                 | (/api/v1/*)         |   |  |  Versioned REST API         |  |
                 | Strict CORS         |   |  |  /api/v1/* + /api/docs      |  |
                 +-------------------->+-->+  |  - Auth & RBAC Guards       |  |
                 |                     |   |  |  - Validation & Rate Limit  |  |
                 | Signed Revalidate   |   |  |  - Audit Log Interceptor    |  |
                 +<--------------------+---+  +--------------+--------------+  |
                   & Preview Tokens        +-----------------|-----------------+
                                                             |
                                         +-------------------+-------------------+
                                         |                   |                   |
                                         v                   v                   v
                         +---------------------+   +-------------------+   +-----------+
                         | MANAGED POSTGRESQL  |   |  OBJECT STORAGE   |   |  Resend HTTPS |
                         | - Content & Config  |   |  (S3 / R2 /       |   |  Email API    |
                         | - Enquiries         |   |   Supabase)       |   | (or SMTP dev) |
                         | - RBAC & Sessions   |   |  - Optimised WebP |   +-----------+
                         | - Audit Logs        |   |  - CDN Delivery   |
                         +---------------------+   +-------------------+
```

### 3.2 Strict Application Boundaries

| Domain | Public Frontend App (`apps/frontend`) | Backend Management App (`apps/backend`) |
| :--- | :--- | :--- |
| **Database Access** | **Forbidden** (no `prisma`, no `pg`, no `DATABASE_URL`) | **Exclusive owner** of PostgreSQL schema, migrations, transactions |
| **Object Storage Keys** | Reads public CDN URLs returned by API only | **Exclusive owner** of bucket credentials, upload/delete, `sharp` processing |
| **Public Content** | Renders published content via `GET /api/v1/*` with ISR caching | Serves only `status = 'PUBLISHED'` & `deleted_at IS NULL` on public endpoints |
| **Enquiries** | Renders form, submits `POST /api/v1/enquiries`, displays reference code | Validates, rate-limits, checks honeypot, persists, emails alert, manages follow-ups |
| **Admin UI & Auth** | **Zero `/admin` routes** in public bundle | **Exclusive owner** of login, sessions, RBAC enforcement, CMS & enquiry UI |
| **Draft Preview** | Exposes `/api/preview` verifying short-lived HMAC token from backend | Generates 5-minute signed preview token for authenticated CMS editors |

### 3.3 Backend Request Processing Pipeline

Every incoming request to `/api/v1/*` passes through a deterministic middleware/guard chain:

1. **Security & Transport Layer:** `Helmet` security headers -> strict `CORS` origin check -> `X-Request-Id` correlation ID injection.
2. **Throttling Layer:** Per-IP sliding-window rate limits (stricter limits on `/auth/login`, `/auth/forgot-password`, and `POST /enquiries`).
3. **Authentication Guard:** Extracts session cookie (or `Authorization: Bearer` token if cross-domain token mode selected in `DEC-03`), verifies active `auth_sessions` row (`revoked_at IS NULL AND expires_at > NOW()`), attaches `req.user` + resolved permissions.
4. **CSRF Verification (Cookie Mode):** Validates `Origin`/`Referer` and CSRF token header on all state-changing (`POST`, `PATCH`, `PUT`, `DELETE`) authenticated requests.
5. **RBAC Permissions Guard:** Evaluates `@RequirePermissions(...)` metadata against the user's server-resolved role permissions; returns `403 Forbidden` on mismatch.
6. **Validation Pipe:** Validates query, params, and body via strict Zod/DTO schemas (strips unknown properties).
7. **Service & Transaction Layer:** Executes business logic, consent gates, and Prisma atomic transactions.
8. **Audit Interceptor & Response Envelope:** Writes immutable `audit_logs` record on mutations/sensitive reads and wraps response in `{ success, data, meta }`.
9. **Global Exception Filter:** Maps domain/Prisma/validation errors to standard `{ success: false, error }` payloads without leaking stack traces or SQL details.

### 3.4 Cache Revalidation & Safe Draft Preview Flow

- **ISR Caching:** Public Next.js routes cache API reads via `next: { revalidate: 120, tags: ['pages', 'services', ...] }`.
- **On-Demand Cache Busting:** When an admin publishes, updates, or unpublishes content, the backend asynchronously calls `POST {FRONTEND_URL}/api/revalidate` with header `x-revalidate-secret: {REVALIDATE_SECRET}` and affected cache tags so public pages update within seconds.
- **Draft Preview:** Clicking **Preview** in the CMS calls `POST /api/v1/admin/preview-token` (returns a 5-minute HMAC-SHA256 token scoped to `{ entityType, slug }`), opens `{FRONTEND_URL}/api/preview?token=...`, which enables Next.js `draftMode()` and fetches the draft item from `/api/v1/admin/.../preview` using the signed token—never exposing unpublished drafts to normal visitors.

### 3.5 Confirmed Public Media Decision & Six-Class Storage Separation (`DEC-08` & §4.3)

- **CONFIRMED (`DEC-08`):** **Supabase Storage is retained for all public website media** (`bsf-preprod-media` in Phase 1 `ap-northeast-1`; `bsf-prod-media` in Phase 2 Prod). Migrating public CMS media onto the Hostinger KVM 1 `50 GB` NVMe VPS (~12–24h basic / ~24–40h full) is explicitly **DEFERRED** for future consideration and excluded from the active implementation roadmap.
- **Image Upload Pipeline Audit (`CURRENTLY IMPLEMENTED`):**
  - `MediaService.uploadMedia` (`apps/backend/src/modules/media/media.service.ts`): Enforces `5 MB` cap, `file-type` magic-byte allowlist (`JPEG`/`PNG`/`WebP`), mandatory `altText`, `sharp` `.rotate()` EXIF orientation fix, `<= 1920px` resize (`withoutEnlargement: true`), EXIF strip, WebP `quality: 82` compression -> uploads to `STORAGE_BUCKET` (`media/{category}/{year}/{uuid}.webp`). Each media asset stores focal coordinates (`focusX`, `focusY`, default `50`/`50`) and zoom (default `1x`); editors can adjust these in the reusable Media Library picker.
  - `AdmissionsService.uploadPatientPhoto` (`apps/backend/src/modules/admissions/admissions.service.ts`): Enforces `5 MB` cap, `file-type` magic-byte check, `sharp` `.rotate()`, `<= 640px` portrait resize, EXIF strip, WebP `quality: 80` -> uploads to `STORAGE_BUCKET` under `admissions/patients/{year}/{uuid}.webp` without writing to `media_assets`.
  - *Phase D Privacy & Upload Hardening (`CURRENTLY IMPLEMENTED`):* Both `MediaService` and `AdmissionsService` enforce magic-byte + Sharp WebP optimization, and patient photographs have been separated into private `STORAGE_INVOICE_BUCKET` (`patient-photos/` prefix) served through RBAC-guarded proxy/signed URLs (with `npm run migrate:patient-photos` for existing keys).

| Storage Class | Purpose & Sensitivity | Current Implementation State | Target / Active Boundary |
| :--- | :--- | :--- | :--- |
| **1. Public CMS Media** | Announcements, Hero, Gallery, Services, Staff, Blog, Logo/Favicon/Authority Signature | `CURRENTLY IMPLEMENTED`: `STORAGE_BUCKET` (`bsf-preprod-media` / `bsf-prod-media`, public CDN) | **RETAINED** on Supabase Storage (`DEC-08`) |
| **2. Patient Photographs** | Admission intake face portraits (`patient_photo_key`/`url`) — **Sensitive PII** | `CURRENTLY IMPLEMENTED` (`Phase D`, `#5`): Private `STORAGE_INVOICE_BUCKET` (`patient-photos/{year}/{uuid}.webp`), RBAC proxy `GET /api/v1/admin/admissions/:patientName/photo` + `migrate:patient-photos` | Strictly private bucket; zero public CDN access |
| **3. Financial Statement PDFs** | Monthly & Discharge `SF-REP-04` PDFs — **Sensitive PII/Finance** | `CURRENTLY IMPLEMENTED` in private `STORAGE_INVOICE_BUCKET` (`bsf-preprod-invoices` / `bsf-prod-invoices`, enforced by `assertPrivateInvoiceBucket`) | Patient-scoped path (`Phase E`), `qpdf` optimisation (`Phase D`), 1 PDF/patient/month pruning, and `3-calendar-month` expiry (`PURGED`) **implemented** |
| **4. Other Private Documents** | Exports (`.xlsx`, `.txt`, `.docx`, `.csv`) & temporary assets | `CURRENTLY IMPLEMENTED` as ephemeral in-memory HTTP streams (`Cache-Control: no-store`); never stored in public S3 or VPS disk | Keep ephemeral streamed responses |
| **5. Patient Admission Archives** | Discharged clinical/personal dossiers removed from active table | `CURRENTLY IMPLEMENTED` (`Phase H–I`): Private Backblaze B2 (`bsf-patient-admission-archive-preprod` / `-prod`), `.sql.zst.enc` + encrypted JSON sidecar | Verified B2 upload + checksum before active row delete |
| **6. PostgreSQL Backups** | Full-DB nightly disaster-recovery dumps | `CURRENTLY IMPLEMENTED` in private Backblaze B2 (`bsf-db-backups-preprod` / `bsf-db-backups-prod`, AES-256-GCM `.dump.enc`) | **5** latest daily + **1** monthly snapshot (`6` max, `Phase G`) **active** |

```text
Admin / Visitor Uploads
  |-- CMS / Branding Media --------> Sharp WebP + EXIF Strip ---> Supabase Public (`bsf-*-media`) [RETAINED]
  '-- Patient Photos (#5 Active) --> Sharp WebP + EXIF Strip ---> Private S3 (`patient-photos/`) + RBAC Proxy
Off-VPS Workers (GitHub Actions)
  |-- Statement PDF (Phases D–E) --> Playwright -> qpdf -> SHA-256 -> Supabase Private (`bsf-*-invoices`) -> 3-Mo Purge
  |-- DB Backups (Phase G) --------> pg_dump -> AES-256-GCM ----------> Backblaze B2 (`bsf-db-backups-*`) [5 Daily + 1 Monthly]
  '-- Admission Archives (Phase H) -> Patient Export -> zstd -> Enc ----> Backblaze B2 (`bsf-patient-admission-archive-*`)
```

---

## 4. DATABASE ARCHITECTURE & SCHEMA (POSTGRESQL)

### 4.1 Naming, Enums & Constraints

- **Primary Keys:** `UUID` (`@default(uuid())` / `gen_random_uuid()`).
- **Timestamps:** `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL`.
- **Soft Deletes:** `deleted_at TIMESTAMPTZ NULL` on business/CMS tables; unique slug/email constraints implemented as **partial unique indexes** (`WHERE deleted_at IS NULL`) so archived slugs can be safely reused.
- **PostgreSQL Enums:**
  - `ContentStatus`: `'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED'`
  - `EnquiryCategory`: `'ADMISSION' | 'COUNSELLING' | 'GENERAL' | 'DONATION' | 'VOLUNTEER'`
  - `EnquiryStatus`: `'NEW' | 'CONTACTED' | 'FOLLOW_UP_REQUIRED' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'`
  - `ContactMethod`: `'PHONE' | 'WHATSAPP' | 'EMAIL'`
  - `GalleryCategory`: `'ACTIVITIES' | 'AWARENESS' | 'EVENTS' | 'CELEBRATIONS' | 'INFRASTRUCTURE'`
  - `GalleryMediaType`: `'IMAGE' | 'VIDEO_EMBED'`
  - `AnnouncementType`: `'NOTICE' | 'EVENT' | 'AWARENESS_PROGRAMME' | 'UPDATE'`

### 4.2 Entity Relationship Diagram

```mermaid
erDiagram
    admin_users ||--o{ user_role_assignments : "assigned"
    roles ||--o{ user_role_assignments : "has"
    roles ||--o{ role_permissions : "grants"
    permissions ||--o{ role_permissions : "mapped"
    admin_users ||--o{ auth_sessions : "owns"
    admin_users ||--o{ password_reset_tokens : "requests"
    admin_users ||--o{ audit_logs : "performs"

    enquiries ||--o{ enquiry_follow_ups : "tracks"
    admin_users ||--o{ enquiry_follow_ups : "writes"
    admin_users ||--o{ enquiries : "assigned_to"

    faq_categories ||--o{ faqs : "groups"
    website_pages ||--o{ page_sections : "contains"

    media_assets ||--o{ services : "cover_media"
    media_assets ||--o{ staff_members : "photo_media"
    media_assets ||--o{ gallery_items : "media"
    media_assets ||--o{ blog_articles : "cover_media"
    media_assets ||--o{ announcements : "cover_media"
```

### 4.3 Complete Table Specifications

#### A. Authentication & RBAC

1. **`admin_users`**
   - `id` UUID PK, `email` VARCHAR(255) NOT NULL, `full_name` VARCHAR(150) NOT NULL, `password_hash` TEXT NOT NULL, `is_active` BOOLEAN NOT NULL DEFAULT TRUE, `failed_login_attempts` INT NOT NULL DEFAULT 0, `locked_until` TIMESTAMPTZ NULL, `last_login_at` TIMESTAMPTZ NULL, `created_at` TIMESTAMPTZ, `updated_at` TIMESTAMPTZ, `deleted_at` TIMESTAMPTZ NULL.
   - *Indexes:* Partial unique index on `(LOWER(email)) WHERE deleted_at IS NULL`.
2. **`roles`**
   - `id` UUID PK, `name` VARCHAR(50) UNIQUE NOT NULL (`SUPER_ADMIN`, `ADMIN`, `CONTENT_MANAGER`, `ENQUIRY_MANAGER`), `description` TEXT, `is_system` BOOLEAN NOT NULL DEFAULT TRUE, `created_at`, `updated_at`.
3. **`permissions`**
   - `id` UUID PK, `code` VARCHAR(100) UNIQUE NOT NULL, `module` VARCHAR(50) NOT NULL, `description` TEXT.
4. **`role_permissions`**
   - `role_id` UUID FK -> `roles.id` (`ON DELETE CASCADE`), `permission_id` UUID FK -> `permissions.id` (`ON DELETE CASCADE`), PK `(role_id, permission_id)`.
5. **`user_role_assignments`**
   - `user_id` UUID FK -> `admin_users.id` (`ON DELETE CASCADE`), `role_id` UUID FK -> `roles.id` (`ON DELETE CASCADE`), `assigned_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `assigned_at` TIMESTAMPTZ DEFAULT NOW(), PK `(user_id, role_id)`.
6. **`auth_sessions`**
   - `id` UUID PK, `user_id` UUID FK -> `admin_users.id` (`ON DELETE CASCADE`), `token_hash` CHAR(64) UNIQUE NOT NULL (SHA-256 of opaque token), `ip_address` INET NULL, `user_agent` TEXT NULL, `expires_at` TIMESTAMPTZ NOT NULL, `revoked_at` TIMESTAMPTZ NULL, `created_at`.
   - *Indexes:* `(user_id)`, `(expires_at)`.
7. **`password_reset_tokens`**
   - `id` UUID PK, `user_id` UUID FK -> `admin_users.id` (`ON DELETE CASCADE`), `token_hash` CHAR(64) UNIQUE NOT NULL, `expires_at` TIMESTAMPTZ NOT NULL, `used_at` TIMESTAMPTZ NULL, `created_at`.

#### B. Enquiries & Follow-Ups

8. **`enquiries`**
   - `id` UUID PK, `reference_code` VARCHAR(24) UNIQUE NOT NULL (`BSF-YYYY-NNNNNN`), `enquirer_name` VARCHAR(150) NOT NULL, `relationship` VARCHAR(80) NOT NULL, `phone` VARCHAR(25) NOT NULL, `email` VARCHAR(255) NULL, `preferred_contact_method` `ContactMethod` NOT NULL, `category` `EnquiryCategory` NOT NULL, `message` TEXT NOT NULL, `status` `EnquiryStatus` NOT NULL DEFAULT `'NEW'`, `assigned_to` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`) NULL, `consent_given` BOOLEAN NOT NULL, `consent_at` TIMESTAMPTZ NOT NULL, `source_page` VARCHAR(100) NULL, `retention_expires_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`, `deleted_at`.
   - *Constraints:* `CHECK (consent_given = TRUE)`.
   - *Indexes:* `(status, created_at DESC)`, `(category, status)`, `(assigned_to)`, `(created_at DESC)` WHERE `deleted_at IS NULL`.
9. **`enquiry_follow_ups`**
   - `id` UUID PK, `enquiry_id` UUID FK -> `enquiries.id` (`ON DELETE CASCADE`), `author_id` UUID FK -> `admin_users.id` (`ON DELETE RESTRICT`), `note` TEXT NOT NULL, `previous_status` `EnquiryStatus` NULL, `new_status` `EnquiryStatus` NULL, `follow_up_date` TIMESTAMPTZ NULL, `created_at`.
   - *Indexes:* `(enquiry_id, created_at DESC)`.

#### C. CMS, Content & Public Modules

10. **`website_pages`**
    - `id` UUID PK, `slug` VARCHAR(100) UNIQUE NOT NULL (`home`, `about`, `process`, `donate`, `contact`, `privacy-policy`, `terms`), `title` VARCHAR(200) NOT NULL, `seo_title` VARCHAR(160) NULL, `seo_description` VARCHAR(320) NULL, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `updated_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `created_at`, `updated_at`.
11. **`page_sections`**
    - `id` UUID PK, `page_id` UUID FK -> `website_pages.id` (`ON DELETE CASCADE`), `section_key` VARCHAR(80) NOT NULL, `heading` VARCHAR(200) NULL, `subheading` TEXT NULL, `body_json` JSONB NOT NULL, `display_order` INT NOT NULL DEFAULT 0, `is_visible` BOOLEAN NOT NULL DEFAULT TRUE, `created_at`, `updated_at`.
    - *Unique:* `(page_id, section_key)`.
12. **`services`**
    - `id` UUID PK, `slug` VARCHAR(120) NOT NULL, `title` VARCHAR(160) NOT NULL, `short_summary` TEXT NOT NULL, `description` TEXT NOT NULL, `category` VARCHAR(80) NOT NULL, `is_clinical` BOOLEAN NOT NULL DEFAULT FALSE, `clinical_reviewed` BOOLEAN NOT NULL DEFAULT FALSE, `cover_media_id` UUID FK -> `media_assets.id` (`ON DELETE SET NULL`) NULL, `display_order` INT NOT NULL DEFAULT 0, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `created_by` UUID FK, `updated_by` UUID FK, `created_at`, `updated_at`, `deleted_at`.
    - *Constraints:* `CHECK (is_clinical = FALSE OR status <> 'PUBLISHED' OR clinical_reviewed = TRUE)`.
    - *Indexes:* Partial unique index on `(slug) WHERE deleted_at IS NULL`; `(status, display_order)`.
13. **`staff_members`**
    - `id` UUID PK, `full_name` VARCHAR(150) NOT NULL, `designation` VARCHAR(150) NOT NULL, `qualifications` VARCHAR(255) NULL, `qualifications_verified` BOOLEAN NOT NULL DEFAULT FALSE, `bio` TEXT NOT NULL, `photo_media_id` UUID FK -> `media_assets.id` (`ON DELETE SET NULL`) NULL, `display_order` INT NOT NULL DEFAULT 0, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`, `deleted_at`.
14. **`gallery_items`**
    - `id` UUID PK, `title` VARCHAR(160) NOT NULL, `caption` TEXT NULL, `category` `GalleryCategory` NOT NULL, `media_type` `GalleryMediaType` NOT NULL DEFAULT `'IMAGE'`, `media_id` UUID FK -> `media_assets.id` (`ON DELETE RESTRICT`) NULL, `external_video_url` TEXT NULL, `consent_verified` BOOLEAN NOT NULL DEFAULT FALSE, `event_date` DATE NULL, `display_order` INT NOT NULL DEFAULT 0, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`, `deleted_at`.
    - *Constraints:* `CHECK (status <> 'PUBLISHED' OR consent_verified = TRUE)`.
15. **`testimonials`**
    - `id` UUID PK, `author_display_name` VARCHAR(120) NOT NULL, `relation_label` VARCHAR(100) NULL, `quote` TEXT NOT NULL, `consent_documented` BOOLEAN NOT NULL DEFAULT FALSE, `consent_reference` VARCHAR(150) NULL, `display_order` INT NOT NULL DEFAULT 0, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`, `deleted_at`.
    - *Constraints:* `CHECK (status <> 'PUBLISHED' OR consent_documented = TRUE)`.
16. **`announcements`**
    - `id` UUID PK, `slug` VARCHAR(140) NOT NULL, `title` VARCHAR(200) NOT NULL, `summary` TEXT NOT NULL, `body` TEXT NOT NULL, `announcement_type` `AnnouncementType` NOT NULL, `event_start_at` TIMESTAMPTZ NULL, `cover_media_id` UUID FK -> `media_assets.id` (`ON DELETE SET NULL`) NULL, `is_pinned` BOOLEAN NOT NULL DEFAULT FALSE, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`, `deleted_at`.
    - *Indexes:* Partial unique index on `(slug) WHERE deleted_at IS NULL`; `(status, is_pinned DESC, published_at DESC)`.
17. **`blog_articles`**
    - `id` UUID PK, `slug` VARCHAR(160) NOT NULL, `title` VARCHAR(220) NOT NULL, `excerpt` TEXT NOT NULL, `content` TEXT NOT NULL, `topic` VARCHAR(80) NOT NULL, `author_name` VARCHAR(120) NOT NULL, `is_medical_topic` BOOLEAN NOT NULL DEFAULT FALSE, `medically_reviewed` BOOLEAN NOT NULL DEFAULT FALSE, `reviewer_name` VARCHAR(120) NULL, `cover_media_id` UUID FK -> `media_assets.id` (`ON DELETE SET NULL`) NULL, `seo_title` VARCHAR(160) NULL, `seo_description` VARCHAR(320) NULL, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`, `deleted_at`.
    - *Constraints:* `CHECK (is_medical_topic = FALSE OR status <> 'PUBLISHED' OR medically_reviewed = TRUE)`.
    - *Indexes:* Partial unique index on `(slug) WHERE deleted_at IS NULL`; `(status, topic, published_at DESC)`.
18. **`faq_categories` & `faqs`**
    - `faq_categories`: `id` UUID PK, `name` VARCHAR(100) UNIQUE NOT NULL, `slug` VARCHAR(100) UNIQUE NOT NULL, `display_order` INT NOT NULL DEFAULT 0, `created_at`, `updated_at`.
    - `faqs`: `id` UUID PK, `category_id` UUID FK -> `faq_categories.id` (`ON DELETE RESTRICT`), `question` TEXT NOT NULL, `answer` TEXT NOT NULL, `display_order` INT NOT NULL DEFAULT 0, `status` `ContentStatus` NOT NULL DEFAULT `'DRAFT'`, `published_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`, `deleted_at`.

#### D. Media, Settings & Audit Logs

19. **`media_assets`**
    - `id` UUID PK, `storage_key` TEXT UNIQUE NOT NULL, `public_url` TEXT NOT NULL, `original_filename` VARCHAR(255) NOT NULL, `mime_type` VARCHAR(80) NOT NULL, `size_bytes` INT NOT NULL, `width` INT NULL, `height` INT NULL, `focus_x` INT NOT NULL DEFAULT `50`, `focus_y` INT NOT NULL DEFAULT `50`, `zoom` REAL NOT NULL DEFAULT `1`, `alt_text` VARCHAR(300) NOT NULL, `category` VARCHAR(60) NOT NULL, `consent_verified` BOOLEAN NOT NULL DEFAULT FALSE, `uploaded_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `created_at`, `updated_at`, `deleted_at`. `focus_x` and `focus_y` are percentages from `0` to `100`; zoom is from `1x` to `3x`.
20. **`website_settings`**
    - `id` UUID PK, `key` VARCHAR(100) UNIQUE NOT NULL, `value_json` JSONB NOT NULL, `updated_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `updated_at` TIMESTAMPTZ.
    - *Standard Setting Keys & `value_json` Shapes:*
      - `site_identity`: `{ "name": string, "tagline": string, "establishedYear": 2018, "logoMediaId": uuid|null, "faviconMediaId": uuid|null, "authorityName": string|null, "authorityDesignation": string|null, "authoritySignatureMediaId": uuid|null }` *(Invoice Signatory (Authority) name and signature render on the `SF-REP-04` PDF footer above `Authorised by`; designation renders on its own line directly below the name.)*
      - `contact_info`: `{ "address": string, "city": "Bolpur", "district": "Birbhum", "state": "West Bengal", "phones": string[], "whatsappNumber": string, "email": string, "officeHours": string, "googleMapsEmbedUrl": string, "googleMapsLink": string }`
      - `social_links`: `{ "facebook": string|null, "instagram": string|null, "youtube": string|null, "linkedin": string|null }`
      - `seo_defaults`: `{ "defaultTitle": string, "titleTemplate": string, "defaultDescription": string, "ogImageMediaId": uuid|null }`
      - `donation_info`: `{ "enabled": boolean, "introText": string, "bankDetailsAuthorized": boolean, "bankDetails": object|null }` *(with optional `upiQrMediaId` inside `bankDetails`)*
      - `announcement_banner`: `{ "enabled": boolean, "text": string, "ctaLabel": string|null, "ctaUrl": string|null, "backgroundImageMediaId": string|null, "backgroundImageOpacity": number (0–60) }`. When an image is selected it fills the banner background with adjustable opacity; without an image, the banner uses its designed colour treatment.
21. **`audit_logs`** *(Append-only table; no `UPDATE`/`DELETE` endpoints)*
    - `id` UUID PK, `actor_id` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`) NULL, `actor_email` VARCHAR(255) NULL, `action` VARCHAR(100) NOT NULL, `resource_type` VARCHAR(60) NOT NULL, `resource_id` UUID NULL, `metadata_json` JSONB NULL, `ip_address` INET NULL, `user_agent` TEXT NULL, `created_at` TIMESTAMPTZ NOT NULL DEFAULT NOW().
    - *Indexes:* `(created_at DESC)`, `(actor_id, created_at DESC)`, `(resource_type, resource_id)`.
22. **`patient_admissions`** *(Step 42B Admin-Only Table + `Phases B, D, H` Sync & Archival — `CURRENTLY IMPLEMENTED`)*
    - **Primary Key:** `patient_name` (`PATIENT_NAME`, VARCHAR(160) PK) — `patient_id` (`VARCHAR(60) UNIQUE NOT NULL`, case-insensitively unique via `uq_patient_admissions_patient_id_ci`) is **strictly immutable once assigned** (blocked at UI, API, and PostgreSQL trigger `bsf_reject_patient_id_change`) and **never reused again ever** (permanently deleted IDs are retired as SHA-256 hashes + `(id_year, id_seq)` high-water marks in `retired_patient_ids`).
    - **Patient Personal Information (Current `20261222000000_init_schema` State):** `patient_id`, `patient_name` (PK), `patient_photo_url` / `patient_photo_key` (stored privately in `STORAGE_INVOICE_BUCKET` under `patient-photos/` per `#5` & `Phase D`), `father_name`, `age`, `gender`, `date_of_birth`, **`patient_mobile_number`**, `full_address`, `occupation`, `marital_status`, `guardian_name`, **`guardian_phone_number`**, `guardian_email` *(plus verification & opt-out metadata from Step 64)*.
    - **Locked Phone Field Resolution (`#11`):** Owner confirmed keeping existing `patient_mobile_number` (`patientMobileNumber`) and `guardian_phone_number` (`guardianPhoneNumber`) as committed in `20261222000000_init_schema`, keeping `emergency_contact_number` retired. Zero column rename migration is needed.
    - **Admission, Addiction, Medical/Psychological, Treatment/Counselling & Discharge Sections:** Full 6-section intake fields (`admission_date`, `admission_status` [`Admitted`/`Active`/`Follow-Up`/`Discharged`], `discharge_date`, `last_settled_cutoff_at`, clinical & aftercare notes, `created_by`, `updated_by`).
23. **`patient_financial_transactions`** *(Step 42B Admin-Only INR Ledger — `CURRENTLY IMPLEMENTED`)*
    - `id` UUID PK, `patient_name` VARCHAR(160) NOT NULL FK -> `patient_admissions.patient_name` (legacy snapshot column) + **`patient_account_id` UUID FK -> `patient_finance_profiles.id` (`ON DELETE RESTRICT` decoupled in `Phase B`)** + **`episode_id` UUID NULL FK -> `admission_episodes.id` (`ON DELETE SET NULL`)**, `transaction_type` (`BILL`, `PAYMENT`, `EXPENSE`, `ADVANCE`, `ADJUSTMENT`, `REFUND` in Prisma enum; `EXPENSE` omitted from DTO create in commit `f0f0861`), `category`, `currency` (`CHECK (currency = 'INR')`), `transaction_amount_inr` (`NUMERIC(12,2) CHECK (> 0)`), `transaction_date`, `transaction_reason`, `payment_method`, `reference_no`, `status` (`PENDING`, `COMPLETED`, `CANCELLED`, `REFUNDED`), `is_settled`, `settled_at`, `cancelled_or_refunded_at`, `status_note`.
    - **Episode Date Auto-Linking & Range Enforcement (`2026-12-26`):** Every new transaction or date edit auto-selects its matching `admission_episodes` row using `Asia/Kolkata` calendar date — discharged/archived episodes match `[admission_date, discharge_date]` inclusive; active/ongoing episodes match `[admission_date, today IST]` inclusive. Pre-admission, inter-episode, post-discharge, and future dates are rejected with `400 Bad Request`. Editing an episode's or admission's dates so existing linked transactions fall outside all valid ranges is blocked. Deleting an episode atomically deletes all its linked transactions behind `DeleteEpisodeConfirmModal` (showing exact count, INR total, overlapping statement notice, and acknowledgment checkbox); silent pruning via `Edit Dossier` (`previousTreatmentPeriods`) is disabled in both API and UI. Legacy out-of-range DB rows remain untouched during migration.
24. **Financial Statements, Durable Queue & Guardian Email Automation** *(Step 64 Milestones 1–10 + `Phases D–E` — `CURRENTLY IMPLEMENTED`)*
    - `invoice_batches` (`idempotency_key UNIQUE`, partial unique index `uq_monthly_invoice_batch_active` on `billing_year_month WHERE status IN ('PENDING', 'PROCESSING')`), `patient_statements` (linked to `patient_finance_profiles`), `patient_statement_versions` (immutable INR snapshot + `artifact_status`: `PENDING | GENERATING | UPLOADING | READY | FAILED | PURGED` + patient-scoped S3 key `invoices/{env}/{YYYY}/{MM}/{PATIENT_NAME}_{PATIENT_ID}/monthly-statement.pdf` or `discharge-settlement.pdf`), `invoice_jobs` (`FOR UPDATE SKIP LOCKED`), `email_campaigns`, and `email_delivery_jobs`.

### 4.5 Implemented Data-Model Decoupling, Archive Index, Invoice Lifecycle & Monitoring Entities (`CURRENTLY IMPLEMENTED — Phases B, D, E, F, H, I, J`)

> **Status:** `CURRENTLY IMPLEMENTED` via additive migration `20261223000000_phase_b_finance_profile_and_archive_schema` (with database sync trigger `bsf_sync_admission_to_finance_profile`). Finance transactions, statements, and email delivery jobs are anchored to `patient_finance_profiles.id` (`patient_account_id`), safely unblocking discharged `patient_admissions` archiving without `ON DELETE RESTRICT` failures.

1. **Identity & Admission-Finance Decoupling Model (`Phase B`):**
   ```text
   PATIENT IDENTITY (stable internal patientAccountUuid / patientId)
          |
          +----------------------------+
          v                            v
   PATIENT FINANCE PROFILE      ADMISSION EPISODES
   (patient_finance_profiles)   (active patient_admissions OR patient_archive_index)
          |                            |
          +--> Transactions            +--> Active Discharge -> B2 Archive (.sql.zst.enc)
          +--> Statements & Versions   '--> Readmission -> New AdmissionEpisode row (preserves history)
          '--> Email Delivery Logs
   ```
   - **Expand-and-Contract Migration Strategy:** Introduce `patient_finance_profiles` (storing `patient_id`, `patient_name`, mirrored `admission_status`, `admission_date`, `discharge_date`, `guardian_name`, verified guardian email/phone, `last_settled_cutoff_at`) and re-point `patient_financial_transactions`, `patient_statements`, and `email_delivery_jobs` FKs to `patient_finance_profiles` instead of active `patient_admissions`. Re-admitted patients get a new `AdmissionEpisode` while linking safely to existing finance/archive lineage without overwriting prior history.
2. **Patient Archive Index (`patient_archive_index` — `Phase H–I`):**
   - Stores **one independent archive record per admission episode** (`episode_id UNIQUE` — never overwriting a previous episode's archive row on re-admission/re-archive cycles), containing non-clinical search metadata (`id`, `patient_account_id`, `episode_id`, `patient_id`, `patient_name`, `guardian_name`, **`guardian_phone_number`** [per `#11`], `admission_date`, `discharge_date`, `archive_bucket`, `archive_key` *[non-unique indexed; `archives/<env>/<YYYY>/<MM>/<PATIENT_NAME>_<PATIENT_ID>/admission_ep<N>.sql.zst.enc`]*, `sidecar_key` *[.../metadata_ep<N>.json.enc]*, `archive_status` [`PENDING` | `ARCHIVING` | `ARCHIVED` | `FAILED` | `RESTORE_PENDING` | `RESTORED`], `archived_at`, `restored_at`, `archive_checksum_sha256`, `sidecar_checksum_sha256`, `archive_format_version`, `encryption_key_id`) without storing the full medical dossier in PostgreSQL.
   - **Archive & Restore Operation History (`admission_archive_operations`):** Durable, append/state-tracked operation log persisting every `ARCHIVE`, `EXACT_RESTORE`, `READMISSION_RESTORE`, `B2_CLEANUP`, and `RECONCILE` attempt (surviving B2 deletion). Records `patient_name`, `patient_id`, `episode_id`, `episode_sequence`, `archive_id`, `operation_type`, `status` (`PENDING` | `PROCESSING` | `ARCHIVED` | `RESTORE_PENDING` | `RESTORED` | `CLEANUP_PENDING` | `COMPLETED` | `FAILED`), `stage`, `initiated_by_id`/`email`, `initiated_at`, `last_attempt_at`, `next_retry_at`, `retry_count`, `max_attempts` (`5`), `b2_upload_status`, `b2_delete_status`, `db_status`, `readmission_date`, `orphaned_b2_keys`, `failure_reason`, `completed_at`, and `metadata_json`. Exposed via `/admin/admissions/archive-history` (`admission:archive:read`).
   - **Approved Lifecycle & Operational Rules (`2026-12-23` Owner Update):**
     - **Unique Patient Names (whitespace + case insensitive):** Names are normalized (trim + collapse repeated internal whitespace) and enforced unique across active `patient_admissions`, `patient_archive_index`, and `patient_finance_profiles` (`LOWER(regexp_replace(TRIM("patient_name"), '\s+', ' ', 'g'))`).
     - **Explicit Restore Method Selection:** Neither mode is auto-selected; the admin must explicitly choose **`exact`** or **`readmission`** after reviewing Patient Name, Patient ID, Admission Episode, Original Admission Date, Previous Discharge Date, Archive Date, and Restore Type.
     - **Manual Readmission Date:** Admin selects `readmissionDate` manually (historical dates permitted, future dates rejected, chronological validation `readmissionDate >= previousDischargeDate` in IST). Readmission creates a new `AdmissionEpisode`, carries forward medical history & guardian details (editable), requires allergy confirmation when present, preserves previous medications historically inside `medicationRecords` while clearing `currentMedications` for fresh assessment, and preserves complete financial history.
     - **SQL ↔ Sidecar Cross-Validation:** Restore verifies both individual SHA-256 + AES-256-GCM integrity AND cross-checks `patient_name`, `patient_id`, `admission_date`, `discharge_date`, and `current_episode_id` between the SQL dump, JSON sidecar, and `patient_archive_index` before any DB write.
     - **Finance Restoration Merge & Cleanup (Idempotent — Option 5B, Updated `2026-12-26`):** On restore, the backend discovers & decrypts all matching `finance-archives/<env>/.../<finance-ledger.json.enc>` snapshots, merges them with live PostgreSQL `patient_financial_transactions` strictly by immutable transaction `id` (never just date+amount), inserts only missing archived transactions preserving original references/timestamps/status, recomputes balances (`computeFinanceSummary`), **independently verifies every valid transaction ID exists in live PostgreSQL**, and then permanently deletes & verifies the restored `finance-ledger.json.enc` (`ListObjectVersions` + `VersionId`; any verification/delete failure queues into `orphanedB2Keys` / `CLEANUP_PENDING` for `admission-archive-reconcile.yml`).
     - **Archived Patient Read-Only Lock (`Restore → Edit → Re-archive`, Added `2026-12-26`):** While a patient has no active `patient_admissions` row and holds an `ARCHIVED` record in `patient_archive_index`, financial transaction mutations (`POST`/`PATCH`/`DELETE`) and episode date edits (`admissionDate` / `dischargeDate`) return `409 Conflict` (and `/admin/admissions/<name>/finance` shows a read-only banner with mutation controls hidden). Readmitted patients (with an active `patient_admissions` row) remain editable, and clinical-only episode note edits continue via `SNAPSHOT_REBUILD`.
     - **B2 Deletion Policy:** Permanently deletes ONLY the restored episode's encrypted `admission_ep<N>.sql.zst.enc` and `metadata_ep<N>.json.enc` (`ListObjectVersions` + `VersionId`) **after** DB & finance restoration verification succeeds. Failures mark `CLEANUP_PENDING` and auto-retry without rolling back PostgreSQL records.
     - **Automatic Retry Schedule (`5` total attempts):** Attempt `1` immediately, Attempt `2` after `1 min`, Attempt `3` after `5 min`, Attempt `4` after `15 min`, Attempt `5` after `30 min`; after `5` unsuccessful attempts the operation is marked `FAILED` for administrator visibility and reconciliation.
     - **Admission Episodes & Prior History (`2026-12-23` — Migration `20261227000000_admission_episode_history_details`):** `admission_episodes` stores full per-episode admission/discharge details (`total_treatment_days`, `reason_for_discharge`, `assigned_counsellor`, `assigned_room_bed_no`, `admission_type`, `main_addiction`, `reason_for_admission`, `counsellor_final_remarks`, `doctor_final_remarks`, `follow_up_appointment_date`, `aftercare_plan`, `family_handover_details`, `medication_records`, `clinical_snapshot_json`, `is_historical`, `source`). Existing `patient_admissions.previous_treatment_periods` JSONB entries are expanded into historical episodes and resequenced chronologically per patient via a 2-phase update preserving episode UUIDs. Readmission restores preserve the full prior admission snapshot onto the prior episode row (`source = 'READMISSION_SNAPSHOT'`, `is_historical = true`, `is_current_active = false`) and sync newly inserted active episode summary columns post-trigger. Exposed via `/api/v1/admin/admissions/episodes*` and `/api/v1/admin/admissions/patients/:patientId/episodes*` (`admission:read` / `admission:write`), viewable/editable in `/admin/admissions/episodes` (`AdmissionEpisodesPage`), active dossiers, and archive previews (`PatientEpisodesPanel` + `EpisodeEditorModal`).
     - **Global Public Website Background (`SiteBackgroundLayer.tsx`):** Uses a fixed viewport backdrop with a lightened linear scrim (`0.12 → 0.22 → 0.32`), `priority` preload for custom images, `failedUrl` reset on URL change, plain `#F8FAF9` Suspense fallback (preventing default-art flash), softer homepage section band overlays, and configurable `backgroundOpacity` (`0%–60%`) mirrored inside the Admin Settings Live Readability Preview. Media focal coordinates and zoom preserve the selected subject framing; desktop and mobile background assets have separate focus settings.
     - **Existing Eligibility & UI Rules Preserved:** Financial archive eligibility (`Discharged`, `>= 3` calendar months IST, `balanceDueInr === 0`, no unapplied advance credit via `hasUnappliedAdvanceCredit`, zero active jobs — `pendingCount > 0` check removed `2026-12-26` so `PENDING` `BILL` rows fully offset by completed payments/adjustments are eligible). Marking the latest episode `Discharged` with overall `balanceDueInr > 0` is blocked across **all flows** (`PATCH /admissions/:patientName`, `POST /discharge-settlement`, `PATCH /admissions/episodes/:id`, `POST /admissions/patients/:patientId/episodes` when latest, and `EpisodeEditorModal`). Episode rows display overall `Due` / `Advance` / `Settled` balance on the **latest episode only** (replacing `# tx · ₹amount`). Admissions UI auto-calculates `Age` (from DOB) and inclusive `Total Treatment Days`; Discharged census counts active `Discharged` + distinct `ARCHIVED` rows; `/admin/finance/overview` hides empty Discharged Outstanding card.
3. **Invoice Directory, PDF Optimisation & 3-Calendar-Month Lifecycle (`Phases D–E`):**
   - **PDF Optimisation (`§7.2`):** `Playwright PDF -> Temp PDF -> qpdf (--recompress-streams=y --object-streams=generate) / Ghostscript (/ebook non-rasterising evaluation) -> PDF Structural Validation (%PDF header, page count, non-zero text) -> Final SHA-256 & File Size -> Supabase Upload -> HeadObject Verify -> READY`.
   - **Directory Structure (`§8.6`, Locked `#1`):** Move from `invoices/{env}/{YYYY}/{MM}/{statementId}/...` to patient-scoped `invoices/{env}/{YYYY}/{MM}/<PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf`, while preserving sibling `discharge-settlement.pdf` cleanly when both exist in the same calendar month.
   - **Version Pruning & `PURGED` State (`§8.3–§8.5`):** When version `v+1` verifies in S3, mark prior version `PURGED` (preserving PostgreSQL snapshot, checksums, and audit rows), then delete old S3 object (`never` delete before replacement verifies). Monthly retention cron computes exact `Asia/Kolkata` `3-calendar-month` boundary from `generatedAt` (`generatedAt <= now_minus_3_calendar_months`), skips active jobs/retries (`PENDING`/`PROCESSING`/`RETRY`), runs `DRY_RUN=true` first, deletes via Supabase Storage API (never SQL on `storage.objects`), and sets `artifactStatus = PURGED`.
4. **Daily Storage Monitoring State (`system_storage_alert_states` — `Phase F`):**
   - Persists `(environment, last_severity, last_measured_db_bytes, last_measured_storage_bytes, last_alert_sent_at, recovery_sent_at)` in PostgreSQL so alert suppression, severity escalation, cooldown reminders, and recovery emails never rely on expiring GitHub Actions artifacts.

### 4.4 RBAC Role-to-Permission Matrix

| Permission Code | `SUPER_ADMIN` | `ADMIN` | `CONTENT_MANAGER` | `ENQUIRY_MANAGER` |
| :--- | :---: | :---: | :---: | :---: |
| `dashboard:read` | Yes | Yes | Yes (content metrics) | Yes (enquiry metrics) |
| `enquiry:read` | Yes | Yes | No | Yes |
| `enquiry:update` | Yes | Yes | No | Yes |
| `enquiry:export` | Yes | Yes | No | Configurable (default No) |
| `admission:read` *(Step 42B)* | Yes | Yes | No | No |
| `admission:write` *(Step 42B)* | Yes | Yes | No | No |
| `admission:export` *(Step 42B)* | Yes | Yes | No | No |
| `finance:read` *(Step 42B)* | Yes | Yes | No | No |
| `finance:write` *(Step 42B)* | Yes | Yes | No | No |
| `finance:export` *(Step 42B)* | Yes | Yes | No | No |
| `finance:statements:read` / `generate` / `download` / `regenerate` *(Step 64)* | Yes | Yes | No | No |
| `finance:email:read` / `send` / `resend` *(Step 64)* | Yes | Yes | No | No |
| `finance:jobs:retry` / `finance:settings:manage` *(Step 64)* | Yes | Yes | No | No |
| `admission:guardian:verify` *(Step 64 Admin Manual Verify)* | Yes | Yes | No | No |
| `content:read_draft` | Yes | Yes | Yes | No |
| `content:write` | Yes | Yes | Yes | No |
| `content:publish` | Yes | Yes | Yes | No |
| `content:delete` | Yes | Yes | No | No |
| `staff:manage` | Yes | Yes | No | No |
| `media:upload` | Yes | Yes | Yes | No |
| `media:delete` | Yes | Yes | No | No |
| `settings:manage` | Yes | Yes | No | No |
| `users:manage` | Yes | No | No | No |
| `roles:manage` | Yes | No | No | No |
| `audit:read` | Yes | No | No | No |

---

## 5. REST API CONTRACTS (`/api/v1`)

### 5.1 API Conventions

- **Base URL:** `{BACKEND_ORIGIN}/api/v1`
- **OpenAPI / Swagger:** Auto-generated OpenAPI 3.1 spec at `/api/docs` (enabled in dev/staging; disabled or IP/auth-gated in production).
- **Success Envelope:**
  ```json
  {
    "success": true,
    "data": {},
    "meta": { "page": 1, "limit": 20, "total": 45, "totalPages": 3 }
  }
  ```
- **Error Envelope:**
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "One or more fields are invalid.",
      "details": [{ "field": "phone", "message": "Enter a valid phone number." }]
    }
  }
  ```
- **HTTP Status Codes:** `200`, `201`, `400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`.

### 5.2 Complete Endpoint Matrix

| Group | Method & Path | Access / Permission | Description | Audit Logged |
| :--- | :--- | :--- | :--- | :--- |
| **Health** | `GET /api/v1/health` | Public (`@SkipThrottle()`) | Executes `SELECT 1` (`Cache-Control: no-store`); returns `{ status, db: "up", timestamp }`; also serves as the zero-write keepalive probe target | No |
| **Auth** | `POST /api/v1/auth/login` | Public (5 req/min/IP) | Validates credentials, checks lockout, creates `auth_sessions` | Yes |
| | `POST /api/v1/auth/logout` | Authenticated | Revokes current `auth_sessions` record & clears cookie | Yes |
| | `POST /api/v1/auth/refresh` | Authenticated (Refresh) | Rotates refresh token / extends session | No |
| | `GET /api/v1/auth/me` | Authenticated | Returns user profile, roles, and resolved permission codes | No |
| | `POST /api/v1/auth/forgot-password` | Public (3 req/15m/IP) | Generates 20-min reset token, sends email, returns generic `200` | Yes |
| | `POST /api/v1/auth/reset-password` | Public (Token) | Verifies token, hashes new password, revokes all prior sessions | Yes |
| **Public Read** | `GET /api/v1/pages/:slug` | Public | Published page + ordered visible sections | No |
| | `GET /api/v1/services` & `/:slug` | Public | Published services (`orderBy: display_order`) | No |
| | `GET /api/v1/staff` | Public | Published staff profiles | No |
| | `GET /api/v1/gallery` | Public | Published + `consent_verified` gallery items (filter by `category`) | No |
| | `GET /api/v1/testimonials` | Public | Published + `consent_documented` testimonials | No |
| | `GET /api/v1/announcements` & `/:slug` | Public | Paginated published announcements (`is_pinned` first) | No |
| | `GET /api/v1/blog` & `/:slug` | Public | Paginated published articles (filter by `topic`, `search`) | No |
| | `GET /api/v1/faqs` | Public | Published FAQs grouped by `faq_categories` | No |
| | `GET /api/v1/settings/public` | Public | Site identity, public contacts, social links, banner, SEO defaults | No |
| **Enquiries** | `POST /api/v1/enquiries` | Public (5 req/10m/IP) | Submits enquiry; checks honeypot & consent; returns `referenceCode` | No |
| | `GET /api/v1/admin/enquiries` | `enquiry:read` | Paginated search & filter (`status`, `category`, `assignedTo`, `from`, `to`) | No |
| | `GET /api/v1/admin/enquiries/:id` | `enquiry:read` | Single enquiry detail + follow-up timeline | Yes |
| | `PATCH /api/v1/admin/enquiries/:id` | `enquiry:update` | Update `status` / `assigned_to` | Yes |
| | `POST /api/v1/admin/enquiries/:id/follow-ups` | `enquiry:update` | Append follow-up note & optional status transition | Yes |
| | `GET /api/v1/admin/enquiries/export` | `enquiry:export` | Streams CSV export of filtered enquiries | Yes |
| **CMS Admin** | `GET/PATCH /api/v1/admin/pages/:slug` | `content:read_draft` / `content:write` | Read/edit page metadata & sections; `POST .../publish` | Yes |
| | `CRUD /api/v1/admin/services` | `content:read_draft` / `content:write` / `content:publish` / `content:delete` | Manage services (enforces `clinical_reviewed` if `is_clinical`) | Yes |
| | `CRUD /api/v1/admin/staff` | `staff:manage` | Manage staff profiles & qualification verification flag | Yes |
| | `CRUD /api/v1/admin/gallery` | `content:*` | Manage gallery items (requires `consent_verified` to publish) | Yes |
| | `CRUD /api/v1/admin/testimonials` | `content:*` | Manage testimonials (requires `consent_documented` to publish) | Yes |
| | `CRUD /api/v1/admin/announcements` | `content:*` | Manage announcements & pinning | Yes |
| | `CRUD /api/v1/admin/blog` | `content:*` | Manage articles (enforces `medically_reviewed` if `is_medical_topic`) | Yes |
| | `CRUD /api/v1/admin/faqs` & `/faq-categories` | `content:*` | Manage FAQ categories & items | Yes |
| | `POST /api/v1/admin/preview-token` | `content:read_draft` | Generates 5-min signed preview token for frontend draft preview | No |
| **Media** | `GET /api/v1/admin/media` | `content:read_draft` | Paginated media assets (`category`, `search`) including focal coordinates and zoom | No |
| | `POST /api/v1/admin/media` | `media:upload` | Multipart upload (magic bytes, `sharp` WebP/EXIF strip, required `alt_text`) | Yes |
| | `PATCH /api/v1/admin/media/:id` | `media:upload` | Update `alt_text`, `category`, `consent_verified`, `focus_x`, `focus_y`, and `zoom` | Yes |
| | `DELETE /api/v1/admin/media/:id` | `media:delete` | Soft-deletes asset if not referenced by published content | Yes |
| **Settings** | `GET/PATCH /api/v1/admin/settings` | `settings:manage` | Read/update `website_settings` JSON keys | Yes |
| **Admin Ops** | `GET /api/v1/admin/dashboard` | `dashboard:read` | Real DB counts scoped to user's role permissions | No |
| | `CRUD /api/v1/admin/users` & `/roles` | `users:manage` / `roles:manage` | Create/deactivate admins, assign roles | Yes |
| | `GET /api/v1/admin/audit-logs` | `audit:read` | Filterable, paginated immutable audit log viewer | No |
| **Admissions (Step 42B)** | `GET/POST /api/v1/admin/admissions` | `admission:read` / `admission:write` | Query stored `patient_admissions` records (`PATIENT_NAME` / `patient_id` search) or create 6-section record (`SUPER_ADMIN` & `ADMIN` only) | Yes |
| | `GET /api/v1/admin/admissions/suggestions` | `admission:read` or `finance:read` | Debounced prefilled/auto-complete Patient Name suggestions (`patientName`, `patientId`) from DB entries for both Admission & Finance dashboards | No |
| | `GET/PATCH /api/v1/admin/admissions/:patientName` | `admission:read` / `admission:write` | View complete admission dashboard record or update sections | Yes |
| | `GET /api/v1/admin/admissions/:patientName/export` | `admission:export` | Export all admission details as Simple Text (`.txt`), Word (`.docx`), or CSV (formula-safe) | Yes (Audit) |
| **Patient Finance (Step 42B)** | `GET/POST /api/v1/admin/finance` | `finance:read` / `finance:write` | List/filter cross-patient INR ledger summaries or record new transaction linked to `patient_admissions.patient_name` | Yes |
| | `GET/POST /api/v1/admin/admissions/:patientName/finance` | `finance:read` / `finance:write` | Per-patient INR financial dashboard (summary totals + transactions) & entry creation | Yes |
| | `PATCH /api/v1/admin/finance/:id` | `finance:write` | Update transaction fields, toggle pending/completed check state (`is_settled`), or mark `CANCELLED` / `REFUNDED` | Yes |
| | `GET /api/v1/admin/admissions/:patientName/finance/export` | `finance:export` | Export patient financial history as formatted Excel (`.xlsx`) workbook (`?format=xlsx&scope=all\|current_episode`; includes `Episode` column, and `current_episode` summarizes prior-episode dues/advances via `B/F` row + Section 2) | Yes (Audit) |
| | `GET /api/v1/admin/finance/overview` & `POST .../email-super-admin` *(`Phase C` `CURRENTLY IMPLEMENTED`)* | `finance:read` (`SUPER_ADMIN` & `ADMIN` per `#10`) | Consolidated active (`Admitted`/`Active`/`Follow-Up`) + discharged **`Outstanding Dues > 0`** report (backed by `PatientFinanceProfile`) + live-computed Resend HTML table email to `SUPER_ADMIN` with 5-minute duplicate-send cooldown | Yes (Audit) |
| **Financial Statements & Email Automation (Step 64 / Milestones 1–12)** | `GET/POST /api/v1/admin/finance/statements`, `/statements/:id/preview`, `/statements/:id/download-url`, `/statements/:id/regenerate` | `finance:statements:*` | List, preview `SF-REP-04`, mint short-lived private S3 presigned URL (`60–300s`), or queue off-VPS GitHub Actions Playwright generation/regeneration (`docs/financial-automation/architecture.md`) | Yes (Audit) |
| | `GET/POST /api/v1/admin/finance/batches`, `/batches/monthly`, `/batches/:batchId/retry-failed` | `finance:statements:generate` / `finance:jobs:retry` | Create idempotent monthly/manual batches, trigger GitHub Actions `workflow_dispatch` (server-side PAT only), retry failed jobs | Yes (Audit) |
| | `POST /api/v1/admin/admissions/:patientName/discharge-settlement`, `POST .../guardian-email/verify`, `PATCH .../guardian-email/preferences` | `finance:statements:generate` / `admission:guardian:verify` | Idempotent discharge final settlement cut-off + Admin manual guardian email verification (no public verification tokens) & delivery exclusion | Yes (Audit) |
| | `GET/POST /api/v1/admin/finance/campaigns`, `/campaigns/:id/send`, `/deliveries/:id/resend` | `finance:email:*` | Create & dispatch guardian email campaigns (`verified` & non-excluded only), view recipient logs, audited explicit resend | Yes (Audit) |
| **Patient Admission Archives *(`Phases H–I` `CURRENTLY IMPLEMENTED`)*** | `GET /api/v1/admin/admissions/archives`, `GET /api/v1/admin/admissions/archives/:id`, `POST /api/v1/admin/admissions/archives/:id/restore` | `admission:archive:read` / `admission:archive:restore` (`SUPER_ADMIN`/`ADMIN`) | Search archived patients (`patient_archive_index`), view full details read-only from encrypted JSON sidecar without active-DB restore, or trigger verified B2-to-PostgreSQL restore + post-verify B2 cleanup | Yes (Audit) |
| **Permanent Patient Record Erasure** | `POST /api/v1/admin/admissions/patients/:patientId/permanent-delete` | `admission:delete` (`SUPER_ADMIN` only) | `PatientDeletionService` under global `PATIENT_PURGE` advisory lock: requires exact `confirmPatientName` + `acknowledged: true`, deletes & verifies all B2 archives/finance-archives/PDFs/photos **before** deleting all 11 DB tables in one FK-safe `$transaction`, prunes/recalculates parent `invoice_batches`/`email_campaigns`, verifies 0 remaining DB rows, and appends a zero-PII `PATIENT_RECORD_PERMANENTLY_DELETED` audit log | Yes (Zero-PII Audit) |

### 5.3 Sample Request & Response Payloads

**`POST /api/v1/enquiries` (Request):**
```json
{
  "enquirerName": "Anirban Sen",
  "relationship": "Brother",
  "phone": "+919876543210",
  "email": "anirban@example.com",
  "preferredContactMethod": "PHONE",
  "category": "ADMISSION",
  "message": "Looking for information on admission steps and family counselling sessions.",
  "consentGiven": true,
  "sourcePage": "/enquire",
  "website": ""
}
```
*(Note: `website` is an invisible honeypot field—if non-empty, backend silently rejects or returns `400` without storing spam.)*

**`POST /api/v1/enquiries` (`201 Created` Response):**
```json
{
  "success": true,
  "data": {
    "referenceCode": "BSF-2026-000042",
    "submittedAt": "2026-12-01T07:30:00.000Z",
    "message": "Thank you. Your enquiry has been received by Bolpur Shanti Foundation."
  }
}
```

---

## 6. FRONTEND & ADMIN PANEL ARCHITECTURE

### 6.1 Public Website Routes (`apps/frontend`)

| Route | Rendering | Purpose & SEO |
| :--- | :--- | :--- |
| `/` | ISR (`120s` + tag) | Hero, Intro, Mission/Vision, Services, Why Choose Us, Facilities, Awareness, Testimonials, Announcements, CTA |
| `/about` | ISR (`300s`) | History since 2018, Vision, Mission, Core Values, Management overview |
| `/services` & `/services/[slug]` | ISR (`300s`) | Verified services listing & detailed programme view |
| `/process` | ISR (`300s`) | 8-step Rehabilitation Process + medical assessment disclaimer |
| `/enquire` | SSR/Client Form | Structured Admission & Support Enquiry Form |
| `/team` | ISR (`300s`) | Authorised personnel profiles |
| `/gallery` | ISR (`120s`) | Filterable, consent-verified photo/video gallery with manual carousel navigation |
| `/announcements` & `/announcements/[slug]` | ISR (`60s`) | Paginated news, events, notices |
| `/donate` | ISR (`300s`) | Support overview & donation enquiry form (payment gateway deferred) |
| `/blog` & `/blog/[slug]` | ISR (`120s`) | Educational awareness articles with topic filtering & medical-review badge |
| `/contact` | ISR (`300s`) | Verified Bolpur address, phones, WhatsApp button, Google Maps, office hours, contact form |
| `/faq` | ISR (`300s`) | Categorised, searchable dynamic FAQs |
| `/privacy-policy` & `/terms` | ISR (`3600s`) | Consent, data retention, and informational disclaimers |
| `/sitemap.xml` & `/robots.txt` | Dynamic App Router | Auto-generated from published slugs |

### 6.2 Admin Panel Routes (`apps/backend` Admin UI)

The Admin Panel UI is completely isolated from the public site, responsive for desktop/tablet with mobile-ready enquiry triage:

- `/admin/login`, `/admin/forgot-password`, `/admin/reset-password`
- `/admin/dashboard` — Real-time enquiry counts, content status summary, recent audit activity
- `/admin/enquiries` & `/admin/enquiries/[id]` — Search, filters, status transitions, follow-up timeline, CSV export
- `/admin/pages` & `/admin/pages/[slug]` — Section-based page editor + live Preview button
- `/admin/services`, `/admin/staff`, `/admin/gallery`, `/admin/testimonials`, `/admin/announcements`, `/admin/blog`, `/admin/faqs` — Draft/Publish/Unpublish tables & editors with consent/review guardrails
- `/admin/media` — Drag-and-drop image upload, `alt_text` enforcement, consent tagging, library browser, and reusable focal-position/zoom editor for selected images
- `/admin/settings` — Global site identity, optional document watermark and opacity, Bolpur contacts, WhatsApp, SEO defaults, announcement banner
- `/admin/users` & `/admin/audit-logs` — Super Admin user/role management and immutable audit trail viewer
- `/admin/admissions` & `/admin/admissions/:patientName` *(Step 42B + `Phases D, H–I` `CURRENTLY IMPLEMENTED`)* — `SUPER_ADMIN` & `ADMIN`-only Admission Details 6-section intake form (including private `patient-photos/` WebP patient photo via RBAC proxy, `patient_mobile_number`, `guardian_phone_number`, `guardian_email`, and mandatory `admission_status`), **Patient Name prefilled/auto-complete DB search**, queryable patient dashboard, Simple Text (`.txt`) / Word (`.docx`) / CSV export, **Discharged confirmation modal triggering B2 archival**, and dedicated **`/admin/admissions/archives` (`Admission Archive`)** search, read-only encrypted JSON sidecar viewer & verified Restore action.
- `/admin/finance`, `/admin/finance/overview`, `/admin/finance/statements`, `/admin/finance/batches`, `/admin/finance/campaigns`, `/admin/finance/delivery-logs`, `/admin/finance/settings`, & `/admin/admissions/:patientName/finance` *(Step 42B + Step 64 + `Phase C` `CURRENTLY IMPLEMENTED`)* — `SUPER_ADMIN` & `ADMIN`-only INR Patient Finance ledger, statements, batches, campaigns & delivery logs. **`/admin/finance/overview` (`Outstanding Dues`):** Filters active & discharged profiles strictly to `outstandingAmount > 0` via `finance-summary.util.ts` paise arithmetic (persisting cleanly even after admission archival) and supports `SUPER_ADMIN` summary email delivery with live DB calculation, 5-min duplicate-send cooldown, and audit logging.

### 6.3 Design System, Performance & Accessibility (WCAG 2.2 AA)

- **Visual Palette Direction:** Calming sage/deep teal primary (`#1E5F5B` / `#2A7B76`), warm off-white surface (`#F8FAF9`), dark slate text (`#1A2423`, contrast >= 7:1), muted amber accent for warnings/disclaimers.
- **Public Content Carousels:** Home gallery images, testimonials, announcements, service cards, related service cards, and the full Gallery route use manual scroll-snap controls without autoplay. The Team/Staff section is unchanged; sequential or quick-scan content remains static. Announcement cover images fill their home cards with Media Library framing and a contrast gradient.
- **Generated Document Watermark:** An optional, separately configured `site_identity.documentWatermarkMediaId` image is contain-fit and centered behind every page of statement PDFs and admission Word exports. `documentWatermarkOpacity` defaults to 8% (0–60%); no image means no watermark. See [Content Carousels and Document Watermarks](content-carousels-and-document-watermarks.md) and [PDF Generation Design](financial-automation/pdf-generation.md).
- **Public Announcement Banner (`§9` — `CURRENTLY IMPLEMENTED`, `Phase D`):**
  - *Implementation (`apps/frontend/src/components/layout/AnnouncementBanner.tsx`):* Responsive, content-driven banner with a medium desktop height (about `120–160px`), announcement text and CTA over a translucent, image-backed background when configured, adjustable image opacity, graceful image-load fallback, and a compact mobile layout. Without an image it uses the designed colour treatment. Image focus and zoom follow the saved Media Library framing.
- **Typography:** `Plus Jakarta Sans` / `Inter` loaded via `next/font/google` (`display: 'swap'`).
- **Accessibility Baseline:**
  - Single `<h1>` per page, semantic `<header>`, `<nav>`, `<main>`, `<footer>`, `<article>` landmarks
  - Skip-to-main-content link, visible `:focus-visible` ring, full keyboard navigation (modals/drawers trapped via Radix)
  - Form inputs paired with `<label>`, `aria-invalid`, `aria-describedby` error messages, and `aria-live="polite"` submission feedback
  - `prefers-reduced-motion` disables non-essential motion
- **Core Web Vitals Targets:** `LCP <= 2.5s`, `INP <= 200ms`, `CLS <= 0.1` via `next/image` WebP sizing, server components, and zero heavy client-side state libraries on public pages.

---

## 7. SECURITY, PRIVACY & COMPLIANCE MATRIX

| Threat / Requirement | Concrete Engineering Control |
| :--- | :--- |
| **Brute Force / Credential Stuffing** | Argon2id (`memoryCost: 65536`, `timeCost: 3`); IP rate-limit (`5/min`) + account lock (`15 min` after 5 failed attempts). |
| **Cross-Origin Attacks (CORS / CSRF)** | Strict CORS origin allowlist (`FRONTEND_ORIGIN` only); CSRF token + `Origin` validation for cookie-based mutations. |
| **Broken Access Control / IDOR** | Every `/api/v1/admin/*` route decorated with `@RequirePermissions(...)`; UUID validation on all `:id` params; no client-trusted role flags. |
| **XSS & Injection** | Parameterised Prisma queries; Zod/DTO validation; `DOMPurify` sanitisation on CMS rich text; `Content-Security-Policy` headers. |
| **Malicious File Uploads** | Check magic bytes (`file-type`), allowlist `image/jpeg`, `image/png`, `image/webp`, max `5 MB`, re-encode via `sharp` (strips EXIF GPS/device metadata & scripts). |
| **Enquiry PII & Spam** | Honeypot field + rate limit (`5/10m`); Pino redacts `phone`, `email`, `message`; `retention_expires_at` scheduled purge/anonymisation job. |
| **Security Headers** | `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `frame-ancestors 'none'` on admin routes. |

---

## 8. PROJECT FOLDER STRUCTURE

```text
BSF Website/
├── docs/
│   ├── problemStatement.txt
│   ├── context.md
│   └── architecturePlan.md
├── docker-compose.dev.yml               # Local PostgreSQL 16 + RustFS (S3) + Mailpit (SMTP)
├── apps/
│   ├── frontend/                        # INDEPENDENT PUBLIC NEXT.JS WEBSITE
│   │   ├── package.json
│   │   ├── next.config.ts
│   │   ├── .env.example
│   │   ├── public/
│   │   │   └── placeholders/
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── layout.tsx           # Root layout, fonts, header, footer, skip-link
│   │   │   │   ├── page.tsx             # Homepage
│   │   │   │   ├── about/page.tsx
│   │   │   │   ├── services/page.tsx & [slug]/page.tsx
│   │   │   │   ├── process/page.tsx
│   │   │   │   ├── enquire/page.tsx
│   │   │   │   ├── team/page.tsx
│   │   │   │   ├── gallery/page.tsx
│   │   │   │   ├── announcements/page.tsx & [slug]/page.tsx
│   │   │   │   ├── donate/page.tsx
│   │   │   │   ├── blog/page.tsx & [slug]/page.tsx
│   │   │   │   ├── contact/page.tsx
│   │   │   │   ├── faq/page.tsx
│   │   │   │   ├── privacy-policy/page.tsx & terms/page.tsx
│   │   │   │   ├── sitemap.ts & robots.ts
│   │   │   │   └── api/
│   │   │   │       ├── revalidate/route.ts
│   │   │   │       └── preview/route.ts
│   │   │   ├── components/
│   │   │   │   ├── ui/                  # shadcn/ui components
│   │   │   │   ├── layout/              # Navbar, MobileDrawer, Footer, Banner
│   │   │   │   ├── sections/            # Hero, ServicesGrid, ProcessTimeline, Testimonials
│   │   │   │   └── forms/               # AdmissionEnquiryForm, ContactForm
│   │   │   ├── lib/
│   │   │   │   ├── api-client.ts        # Typed fetch client + fallback error handling
│   │   │   │   ├── seo.ts               # Metadata & JSON-LD generators
│   │   │   │   └── validators.ts        # Zod schemas
│   │   │   └── types/
│   │   └── tests/
│   │       ├── unit/
│   │       └── e2e/                     # Playwright + @axe-core/playwright specs
│   └── backend/                         # INDEPENDENT BACKEND API + ADMIN PANEL
│       ├── package.json
│       ├── .env.example
│       ├── prisma/
│       │   ├── schema.prisma
│       │   ├── migrations/
│       │   └── seed.ts                  # Roles, permissions, Super Admin & placeholder content
│       ├── src/
│       │   ├── main.ts                  # Helmet, CORS, Swagger, ValidationPipe, Pino
│       │   ├── config/                  # Zod env validation
│       │   ├── common/
│       │   │   ├── guards/              # AuthGuard, RbacPermissionsGuard, CsrfGuard
│       │   │   ├── decorators/          # @RequirePermissions(), @CurrentUser(), @AuditAction()
│       │   │   ├── filters/             # GlobalExceptionFilter
│       │   │   └── interceptors/        # ResponseEnvelopeInterceptor, AuditLogInterceptor
│       │   ├── infrastructure/
│       │   │   ├── prisma/              # PrismaService
│       │   │   ├── storage/             # S3/Supabase ObjectStorageAdapter
│       │   │   ├── mailer/              # ResendMailProvider (HTTPS API) + SmtpMailProvider (Mailpit/SMTP) + MailConfigService + MailerService
│       │   │   └── revalidation/        # Frontend cache-bust webhook client
│       │   ├── modules/
│       │   │   ├── health/
│       │   │   ├── auth/
│       │   │   ├── users-rbac/
│       │   │   ├── enquiries/
│       │   │   ├── pages/
│       │   │   ├── services/
│       │   │   ├── staff/
│       │   │   ├── gallery/
│       │   │   ├── testimonials/
│       │   │   ├── announcements/
│       │   │   ├── blog/
│       │   │   ├── faqs/
│       │   │   ├── media/
│       │   │   ├── settings/
│       │   │   ├── dashboard/
│       │   │   └── audit-logs/
│       │   └── admin-ui/                # Protected Admin Panel SPA (or Next.js Admin if Option B)
│       └── test/
│           ├── unit/
│           └── integration/             # Supertest RBAC, consent-gate, & enquiry API tests
└── .github/
    └── workflows/
        ├── frontend-ci.yml              # Path-filtered: apps/frontend/**
        └── backend-ci.yml               # Path-filtered: apps/backend/**
```

---

## 9. TESTING, CI/CD, ENVIRONMENT & OPERATIONS

### 9.1 Testing & Quality Gates

- **Unit Tests (Vitest):** Zod validators, RBAC permission resolver, HTML sanitiser, reference-code generator, retention date helper.
- **Backend Integration Tests (Supertest + Isolated Test DB):**
  - Matrix test of every `/api/v1/admin/*` endpoint for `401` (unauthenticated), `403` (insufficient role), and `200/201` (authorised role).
  - DB/service constraint tests: cannot publish `gallery_items` without `consent_verified = true`, cannot publish `testimonials` without `consent_documented = true`, cannot publish clinical service/medical blog without review flag.
  - Enquiry submission test: verifies `consentGiven = true` enforcement, honeypot rejection, and rate limiting.
- **E2E & Accessibility Tests (Playwright + `@axe-core/playwright`):**
  - Public visitor flows across desktop (`1440px`) and mobile (`375px`) viewports.
  - Admin CMS publish -> Frontend ISR revalidation -> Public page visibility flow.
  - Zero critical/serious WCAG 2.2 AA violations across all core pages.

### 9.2 Environment Templates

- **Frontend (`apps/frontend/.env.example`):** `NEXT_PUBLIC_SITE_URL`, `API_BASE_URL`, `NEXT_PUBLIC_API_URL`, `REVALIDATE_SECRET`, `PREVIEW_SECRET`
- **Backend (`apps/backend/.env.example`):** `NODE_ENV`, `PORT`, `APP_URL`, `DATABASE_URL`, `DIRECT_URL` (optional), `FRONTEND_ORIGIN`, `SESSION_SECRET`, `PREVIEW_SECRET`, `REVALIDATE_WEBHOOK_URL`, `REVALIDATE_SECRET`, `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_PUBLIC_BASE_URL`, `MAIL_PROVIDER` (`resend` | `smtp`), `RESEND_API_KEY` (when `resend`), `MAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL`, `MAIL_REPLY_TO` (optional), `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` (when `smtp`), `INITIAL_SUPER_ADMIN_EMAIL`, `INITIAL_SUPER_ADMIN_PASSWORD`, `DB_KEEPALIVE_INTERVAL_MINUTES` (optional)

### 9.3 CI/CD, Free-Tier DB Keepalive Polling, Backup & Restore

- **Independent Pipelines:** `frontend-ci.yml` (lint, typecheck, unit tests, Next.js build, Playwright) and `backend-ci.yml` (lint, typecheck, Prisma validate, unit + integration tests, build).
- **Free-of-Cost Database Keepalive Polling (Anti-Inactivity Pause):**
  - Free-tier managed PostgreSQL providers (such as **Supabase Free Tier**, which pauses after 7 days of inactivity, or **Railway/Render** idle sleep) suspend databases when no queries arrive—even when Next.js ISR cache absorbs public reads.
  - **Primary Poller (Zero Paid Services):** GitHub Actions scheduled workflow (`.github/workflows/db-keepalive.yml`) executing every **12 hours** (`0 2,14 * * *` UTC, ~10s/run = ~10 min/month within GitHub's 2,000 free private-repo minutes / unlimited on public repos), or an external zero-cost cron (`cron-job.org` / UptimeRobot Free) calling `GET https://<backend-domain>/api/v1/health`.
  - **Low-Cost Compute Discipline:** `HealthController` executes a zero-write `SELECT 1` with `Cache-Control: no-store, no-cache, must-revalidate` (preventing CDN/proxy caching without writing WAL bloat). Polling every 6–12 hours keeps pause-on-inactivity providers (e.g. Supabase 7-day window) awake indefinitely while avoiding continuous 5-minute pings that would exhaust Neon's monthly compute-hour cap.
  - **Optional In-Process Timer:** Configurable `DB_KEEPALIVE_INTERVAL_MINUTES` (default `0` disabled; e.g. `720` when backend runs 24/7 on Hostinger KVM 1 VPS PM2) using NestJS lifecycle hooks as an internal fallback.
- **Free-of-Cost, No-Credit-Card Encrypted Database Backup & Restore Architecture:**
  - **Isolated Private Object Storage (`$0/month`, No Credit Card Required):** Dedicated **private Backblaze B2 buckets** — `bsf-db-backups-preprod` for Phase 1 Pre-Production and `bsf-db-backups-prod` for Phase 2 Production (**10 GB always-free**, no credit card required to sign up and use private buckets, S3-compatible endpoint `https://s3.<region>.backblazeb2.com`, free egress up to 3× average monthly storage; strictly separate from `bsf-preprod-media` / `bsf-prod-media` and `bsf-preprod-invoices` / `bsf-prod-invoices` buckets and credentials). *(Zero-card alternatives: a separate private **Supabase Storage** S3-compatible bucket [`1 GB` free, no card] or **GitHub Actions Artifacts** [`500 MB` free, no card] if avoiding any extra vendor account.)*
  - **Encryption & Privacy Safeguard (Mandatory for Step 42B & Enquiry PII):** `pg_dump --format=custom --no-owner --no-acl` streams directly through Node `crypto` **AES-256-GCM** encryption (`BACKUP_ENCRYPTION_KEY`, random 12-byte IV, 16-byte auth tag) and SHA-256 checksum calculation using `stream.pipeline` (constant low RAM footprint safe on `1 vCPU / 4 GB` VPS). Raw unencrypted `.sql`/`.dump` files are never uploaded.
  - **Backup Key Layout & Retention Policy (`CURRENTLY IMPLEMENTED` — `Phase G` Active):** Stored under `backups/postgres/daily/YYYY/MM/bsf_db_<timestamp>.dump.enc` + companion non-PII `.meta.json` (SHA-256, size, Prisma migration head, timestamp). Configured in `.github/workflows/db-backup.yml` with `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1` to retain **5 latest verified daily backups plus 1 monthly snapshot (`6` objects max)** and remove paired `.meta.json` objects whenever `.dump.enc` is pruned.
  - **Automated Schedule & Manual Trigger (GitHub Actions for Both Phase 1 & Phase 2):** Daily GitHub Actions backup workflow (`.github/workflows/db-backup.yml` at `20:30 UTC` = `02:00 AM IST` + `workflow_dispatch` before schema migrations) backs up the separate managed Asia PostgreSQL database with **zero CPU/RAM load on the Hostinger KVM 1 VPS**. Workflow installs `postgresql-client-17` and connects over IPv4 TLS using `BACKUP_DATABASE_URL` (Supabase **IPv4 Session Pooler `:5432`** with `?sslmode=require`, or Prisma Postgres **Direct URL** `db.prisma.io:5432`; `db:backup` automatically strips unsupported libpq query parameters such as `uselibpqcompat` before spawning `pg_dump`).
  - **Safe Restore Service, RPO/RTO & Monthly Verification Drill:**
    - `db:restore` CLI supports `--latest` and `--key <objectKey>` (`--confirm-target=<db_name>` required). `--latest` scans descending backups and selects the newest snapshot that also has a **complete, readable `.meta.json` manifest** (avoiding incomplete uploads), while retaining explicit `--key` emergency fallback to an earlier verified snapshot if the newest backup fails SHA-256/GCM tag verification.
    - **Recovery Objectives (`§17.5`):** With 1 nightly snapshot (`02:00 AM IST`) and max `5 daily + 1 monthly` retained backups, **RPO ≈ 24 hours** (one backup interval; zero data loss is NOT claimed), available history window **≈ 5 days + monthly archive**, and **RTO ≈ 15–30 minutes** (depending on DB dump download + `pg_restore` time). Monthly `.github/workflows/db-restore-drill.yml` (`0 22 1 * *`) validates clean restore into ephemeral `postgres:17-alpine`.
- **Daily Supabase DB & Storage Usage Monitoring (`§16` — `CURRENTLY IMPLEMENTED`, `Phase F`):**
  - **Schedule:** Daily GitHub Actions workflow `.github/workflows/storage-usage-monitor.yml` (`npm run worker:storage-monitor`) at **`37 2 * * *`** (`08:07 AM IST`, avoiding exact top-of-hour jitter) + `workflow_dispatch` (note: GitHub cron triggers can experience free-tier scheduling delays).
  - **Metrics & Distinctions:** Measures **PostgreSQL database storage size** via `SELECT pg_database_size(current_database())` (explicitly NOT RAM, shared CPU memory, or container disk) and **Supabase S3 category usage** via read-only object metadata inspection across 5 buckets/prefixes (`Public Media`, `Patient Photographs`, `Invoices`, `Other Documents`, `Total` — deduplicated without double-counting; unknown prefixes bucketed under `Other Documents`; never mutating `storage.objects`).
  - **Configurable Thresholds & Resend Alerting:** `DATABASE_STORAGE_LIMIT_MB=500` (`70%` Warning = `350 MB`, `80%` Critical = `400 MB`, `90%` Emergency = `450 MB`) and `OBJECT_STORAGE_LIMIT_MB=1000` (`60%` Warning = `600 MB`, `70%` Critical = `700 MB`, `80%` Emergency = `800 MB`), verified against active plan quotas (`#9`) with `STORAGE_MONITOR_COOLDOWN_HOURS=24`. Alerts email `SUPER_ADMIN` via Resend (`Subject: BSF SYSTEM STORAGE ALERT — <SEVERITY>`) with table breakdown, suppressed by PostgreSQL-persisted state (`system_storage_alert_states`) so repeated identical-severity mornings respect cooldown while escalations, de-escalations, reminder intervals, and recoveries notify cleanly. Failure of DB/S3 API exits non-zero and **never reports `0 MB`**.
- **Admission Archiving (`§11–§14`) & 3-Month Finance Cleanup (`§15`) (`CURRENTLY IMPLEMENTED`, `Phases H–J`):**
  - **Discharge -> B2 Archival:** Transitioning to `DISCHARGED` opens a dedicated **confirmation modal** -> completes pending Discharge Settlement & synchronises `PatientFinanceProfile` -> exports patient-scoped `.sql.zst.enc` + encrypted JSON sidecar -> uploads & verifies SHA-256 in private Backblaze B2 (`bsf-patient-admission-archive-preprod` / `-prod`) -> creates `PatientArchiveIndex` (`ARCHIVED`) -> removes active `patient_admissions` row **only after B2 + index verification**. Weekly reconciliation `.github/workflows/admission-archive-reconcile.yml` (`0 22 * * 6`) repairs any stalled states.
  - **Monthly Cleanup Workflows (`DRY_RUN=true` default, strict environment check):** (a) **Invoice 3-Month Purge** (`.github/workflows/invoice-retention-purge.yml`, `15 21 2 * *`) deletes verified expired PDFs (`generatedAt <= now - 3 calendar months IST`) via Supabase Storage API and marks `artifactStatus = PURGED`; (b) **Post-Discharge Finance Cleanup** (`.github/workflows/finance-retention-cleanup.yml`, `45 21 2 * *`, `#6` Locked) exports & encrypts each eligible `DISCHARGED` account (`>= 3 calendar months` past `dischargeDate`, `balanceDueInr === 0`, zero unapplied advance credit, zero active jobs — `PENDING` `BILL` rows offset by completed payments/adjustments allowed) to private Backblaze B2 **first**, then deletes PostgreSQL finance rows while keeping immutable `audit_logs`.
- **Rollback Strategy:** Zero-downtime deployment with immutable previous artifacts on Vercel/Railway (Pre-Prod) and Hostinger KVM 1 VPS release-tag rollback via PM2 (Prod); expand-and-contract migrations only (no destructive column drops in the same release as code changes).

---

## 10. MODULAR HOOKS FOR FUTURE EXPANSION (PHASE 2+)

Designed cleanly without complicating Release 1:
- **Multilingual (Bengali & English):** Add optional `locale` column (`'en' | 'bn'`) and localized routing (`/bn/*`) cleanly in future migrations without rewriting core tables.
- **WhatsApp Business API:** Abstracted behind `NotificationAdapter` alongside SMTP so automated templates can be added cleanly.
- **Volunteer / Appointment / Donation Gateway:** `EnquiryCategory` already supports `VOLUNTEER` and `DONATION`; dedicated payment/appointment modules can mount under `/api/v1/donations` and `/api/v1/appointments` post-compliance review.

---

## 11. PHASE-BY-PHASE IMPLEMENTATION ROADMAP

1. **Phase 1: Requirement Analysis** *(Completed)* — Confirmed initial decisions `DEC-01`–`DEC-07` and structured placeholders `INF-01`–`INF-05`.
2. **Phase 2: System Architecture** *(Completed)* — Approved `architecturePlan.md`, `schema.prisma`, RBAC matrix, and OpenAPI baseline.
3. **Phase 3: UI/UX Development** *(Completed)* — Calm design tokens, responsive Stitch layouts, and WCAG 2.2 AA primitives.
4. **Phase 4: Frontend Development** *(Completed)* — Implemented `apps/frontend` routes, SEO/JSON-LD, forms, and typed API client with graceful fallbacks.
5. **Phase 5: Backend Development** *(Completed)* — Implemented `apps/backend` auth, RBAC, dashboard, enquiry workflow, CMS, media pipeline, settings, audit logs, Admin UI, Step 42B Admissions/Finance, and Step 64 automated `SF-REP-04` PDF/email workers.
6. **Phase 6: Database Integration** *(Completed)* — Applied baseline & squashed (`20261222000000_init_schema`, consolidating all 7+ historical migrations), partial indexes, `CHECK` constraints, and `prisma/seed.ts`.
7. **Phase 7: Integration** *(Completed)* — Wired frontend/backend CORS, cookies/CSRF, preview tokens, ISR revalidation, S3 media/invoices, and Resend HTTPS email + webhooks.
8. **Phase 8: Quality Assurance** *(Baseline Implemented & Verified; Expansion Phases Pending)* — Executed Vitest unit suites (`31/31` backend files / `177` tests; `7/7` frontend files / `24` tests), `oxlint` (`0` warnings/errors), integration suites, Playwright E2E, and Axe WCAG checks (`Step 54–56`).
9. **Phase 9: Pre-Production Rollout** *(Active)* — Vercel Frontend + Railway Backend + `ap-northeast-1` Supabase (`bsf-preprod` + `bsf-preprod-media` + `bsf-preprod-invoices`) + Backblaze B2 (`bsf-db-backups-preprod`) + GitHub `preprod` workers.
10. **Phases A–L Expansion Track *(DECISIONS `#1–#11` LOCKED `2026-12-22`; AWAITING BUILD GO-AHEAD — See [`implementationPlan.md`](file:///d:/BSF%20Website/docs/implementationPlan.md))*** — Data-model decoupling, `patientMobileNumber` + `guardianPhoneNumber` continuity (`#11`), `Outstanding Dues` refinement (`#10`), Announcement banner & PDF optimisation + private `patient-photos/` move (`#5`), 3-month invoice lifecycle (`PURGED`) & sibling monthly/discharge PDFs (`#1`), daily DB/S3 monitoring (`37 2 * * *`, `#9`), `5 daily + 1 monthly` backup retention (`#8`), B2 patient archive + sidecar viewer + restore (`#2–#4`, `#7`), and B2-backed 3-month post-discharge finance cleanup (`#6`).
11. **Phase 10 / Phase L: Production Verification & Go-Live** *(Gated Behind Pre-Prod Sign-Off)* — Cut over Production Hostinger KVM 1 VPS in **Paris, France** (`apps/frontend` + `apps/backend` via PM2 & Nginx `1.24.0`), **Cloudflare Free (`Option A2`)** + `bolpurshantifoundation.in`, **Supabase `bsf-prod` (`eu-west-3` Paris)**, **new Backblaze B2 EU Central (`eu-central-003`) account** (`bsf-db-backups-prod`, `bsf-patient-admission-archive-prod`), and run final verification drills.

---

## 12. DELIVERABLES CHECKLIST (MAPPING TO PROBLEM STATEMENT SECTION 15)

- [x] Responsive Public Website (`apps/frontend`)
- [x] Independently Deployed Backend Management App (`apps/backend`)
- [x] Administrative Dashboard, CMS, Enquiry, Staff, Media, Announcement, Blog, FAQ, Admissions & Patient Finance (`Step 42B` + `Step 64`) Modules
- [x] PostgreSQL Schema, Squashed Production-Ready Migration (`20261222000000_init_schema`) & Idempotent Seed Scripts
- [x] OpenAPI/Swagger Documentation (`NODE_ENV !== 'production'`)
- [x] Server-Enforced Auth (`HttpOnly` sessions + CSRF), RBAC & Immutable Audit Logs
- [x] Vitest Unit, API Integration & Playwright E2E / Axe Test Suites
- [x] SEO (`sitemap.xml`, `robots.txt`, JSON-LD) & WCAG 2.2 AA Implementation
- [x] `.env.example` Templates, Deployment (`deploymentPlan.md`), Backup/Recovery & Financial Runbook Docs (`docs/financial-automation/`)

---

## 13. ASSUMPTIONS & DECISIONS REQUIRING APPROVAL

### 13.1 Architectural Decisions (`DEC`)

1. **`DEC-01` Repository Layout — `Approved`:** Independent directories `apps/frontend` and `apps/backend` inside `d:\BSF Website` (separate `package.json`, `.env`, CI workflows, and deploys, zero shared runtime code).
2. **`DEC-02` Backend Stack Choice — `Approved`:** **Option A — NestJS REST API + co-hosted React/Vite Admin SPA** (`/admin`).
3. **`DEC-03` Auth Transport Strategy — `Approved`:** **`HttpOnly` Secure session cookies** backed by `auth_sessions` in PostgreSQL with CSRF protection (designed for custom domain + `admin.` subdomain).
4. **`DEC-04` Hosting & Region Topology — `Approved (updated 2026-12-29)`:** **Vercel + Railway** (Phase 1 Pre-Production Frontend & Backend; Supabase `bsf-preprod` in Tokyo `ap-northeast-1`; existing Backblaze B2 US East `us-east-005`), **Hostinger KVM 1 in Paris, France** (Phase 2 Production Frontend + Backend + Admin UI behind Nginx `1.24.0` / PM2; Mumbai/Asia regions unavailable in hPanel), **Cloudflare Free (`Option A2`)** on `bolpurshantifoundation.in` (Orange-cloud public w/ Origin CA 15-yr cert, Grey-cloud `admin.*` w/ Let's Encrypt), **Supabase `bsf-prod` (`eu-west-3` Paris)** (DB + `bsf-prod-media` + private `bsf-prod-invoices`), **new Backblaze B2 EU Central (`eu-central-003`) account** (`bsf-db-backups-prod`, `bsf-patient-admission-archive-prod`), and Resend root apex (`eu-west-1` send / US storage, `MAIL_REPLY_TO` monitored inbox). See [`docs/production-region-topology.md`](production-region-topology.md).
5. **`DEC-06` Free-Cost, No-Card DB Keepalive & Encrypted Backup/Restore — `Approved`:** Zero-cost keepalive polling via scheduled GitHub Actions / `cron-job.org` targeting `GET /api/v1/health` (`SELECT 1`, `Cache-Control: no-store`), plus streaming AES-256-GCM encrypted `pg_dump` backups to a private **Backblaze B2** bucket (`10 GB` free, **no credit card required**, S3-compatible; with private Supabase Storage `1 GB` or GitHub Actions artifacts `500 MB` as zero-card alternatives) with GFS pruning, guarded CLI `pg_restore`, and free CI ephemeral restore drills.
6. **`DEC-07` Off-VPS Playwright `SF-REP-04` PDF Generation, Private Supabase Storage, PostgreSQL `SKIP LOCKED` Queue & Verified Guardian Email — `Application Design Approved; Production Cross-Border Processing Gate Added (2026-12-28)`:** Full specification documented in `docs/financial-automation/`. Uses Option A Wallet math (`BigInt` paise), offloads Playwright/Chromium rendering (`CONCURRENCY=1`) to GitHub Actions, stores monthly/discharge PDFs in private Supabase Storage with `60–300s` Admin presigned URLs, uses Admin manual guardian verification, and currently attaches PDFs via Resend (`<= 90/day` throttle). Zero-PII logs, no patient-data Artifacts and temporary-file cleanup remain mandatory; however, GitHub-hosted workers may transiently process plaintext dumps/PDFs and their execution geography is not pinned by this project. Resend stores customer data in the US. Production use of real patient data by GitHub Actions and Resend is **not blanket-approved by the old zero-log decision**: complete the processor/location/privacy gate in `docs/production-region-topology.md` or move sensitive jobs to a documented approved-region worker. Keep the operational schedules in `Asia/Kolkata`.
7. **`DEC-08` Public Media Storage Retention & VPS Migration Deferral — `CONFIRMED (2026-12-22)`:** **Retain Supabase Storage for all public website media** (`bsf-preprod-media` / `bsf-prod-media`). Moving public media onto the Hostinger KVM 1 50 GB NVMe VPS (`12–24h` basic / `24–40h` full with caching & backup) is **explicitly DEFERRED** and excluded from active estimates and roadmaps.

### 13.2 Verified Institutional Inputs (`INF`)

5. **`INF-01` Identity & Legal — `Use Placeholder`:** Keep Bolpur Shanti Foundation (Estd. 2018) and use clearly marked `[PLACEHOLDER]` copy for registration details, history, vision, mission, and core values until verified.
6. **`INF-02` Contact Details — `Use Placeholder`:** Keep Bolpur, Birbhum, West Bengal location with `[PLACEHOLDER]` street address, Google Maps link, phone(s), WhatsApp, email, and office hours until verified.
7. **`INF-03` Verified Services — `Use Placeholder`:** Use `[PLACEHOLDER]` non-clinical draft services based on `problemStatement.txt` until exact offered/clinical services are verified.
8. **`INF-04` Team & Consent-Approved Media — `Use Placeholder`:** Use `[PLACEHOLDER]` profiles/media and hide unverified qualifications and unconsented testimonials until consent and verified records are supplied.
9. **`INF-05` Donations & Policy Text — `Use Placeholder`:** Show donation enquiry form only (`bankDetailsAuthorized: false`, payment gateway deferred) and use draft privacy/disclaimer text until reviewed.

### 13.3 Locked Expansion Decisions (`#1–#11` — Owner Approved `2026-12-22`)

> **Status:** All 11 architectural/policy decisions below were explicitly approved by **Sayok** on `2026-12-22`. `Phases B–L` implementation awaits explicit build authorisation.

| ID | Topic | Approved Decision | Rationale & Scope Note |
| :--- | :--- | :--- | :--- |
| **`#1`** | **Monthly vs. Discharge Statement Coexistence (`§8.6`)** | Keep `monthly-statement.pdf` and `discharge-settlement.pdf` as separate sibling files in `invoices/<env>/<YYYY>/<MM>/<PATIENT_NAME>_<PATIENT_ID>/` | Prevents monthly re-runs from deleting a legal Final Discharge Settlement PDF in the same month |
| **`#2`** | **Patient Admission Archive Format (`§11.3`)** | **Approach A:** Export deterministic patient-scoped plain SQL (with schema-version header) compressed with Zstandard (`.sql.zst`) inside `.sql.zst.enc` | Lightweight, fits GitHub Actions cleanly with zero temporary Postgres staging overhead |
| **`#3`** | **Archive Encryption & Key Strategy (`§11.4`)** | Client-side AES-256-GCM (`.sql.zst.enc`) using dedicated `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (separate from `BACKUP_ENCRYPTION_KEY`) + key-ID header (`BSFARC01`) | Cryptographic isolation between disaster DB backups and patient dossiers + rotation readiness |
| **`#4`** | **Read-Only Archive Detail Viewer (`§12.2`)** | Store paired AES-256-GCM encrypted JSON sidecar alongside `.sql.zst.enc` in B2; decrypt transiently in backend memory | Sub-second read-only viewing on `1 vCPU / 4 GB` Hostinger KVM 1 VPS without active DB restore or temp DB containers |
| **`#5`** | **Patient Photograph Privacy Separation (`§4.3`)** | Move patient photos (`admissions/patients/*`) into private `STORAGE_INVOICE_BUCKET` (`bsf-*-invoices` under `patient-photos/` prefix), migrate existing keys, serve UI via backend proxy / `[60–300s]` signed URLs | Eliminates public CDN reachability of sensitive patient portraits without creating a 3rd S3 bucket |
| **`#6`** | **3-Month Post-Discharge Finance Cleanup (`§15.1`)** | Export & encrypt settled finance ledgers to private Backblaze B2 **first**, then delete PostgreSQL finance rows `>= 3 calendar months` post-discharge (preserving `audit_logs`) | Preserves statutory trust/tax financial history off-DB while freeing Supabase `500 MB` PostgreSQL quota |
| **`#7`** | **Inconsistent Historical Dates (`§14`)** | Enforce valid dates on all new saves (requiring `dischargeDate` for `Discharged` and blocking `dischargeDate < admissionDate`); flag existing legacy anomalies `NEEDS_REVIEW` | Zero fabrication or guessed dates; prevents broken discharge cut-offs |
| **`#8`** | **Backup Retention Horizon (`§17.3–§17.5`)** | Keep **5 latest verified daily backups + 1 monthly snapshot (`6` objects max)** (`BACKUP_RETENTION_DAYS=5`, `WEEKS=0`, `MONTHS=1`) | Protects against issues discovered >5 days later while keeping B2 usage minimal |
| **`#9`** | **Supabase DB & Storage Alert Thresholds (`§16.3–§16.4`)** | Use configurable `500 MB` DB (`70/80/90%`) and `1000 MB` S3 (`60/70/80%`) defaults in `Phase F`; verify/adjust against live Supabase Usage panel before enabling Prod alerts | Avoids hard-coded quota drift |
| **`#10`** | **`Outstanding Dues` Email Authorisation (`§6.4`)** | Allow both `SUPER_ADMIN` and `ADMIN` (via `finance:read` or assignable permission) to trigger the `SUPER_ADMIN` summary email (plus `> 0` filter & duplicate cooldown in `Phase C`) | Preserves existing operational workflow for `ADMIN` + `SUPER_ADMIN` |
| **`#11`** | **Patient & Guardian Phone Schema (`§5`)** | **Keep existing Pre-Prod columns (`patientMobileNumber` + `guardianPhoneNumber`); keep Emergency Contact removed** | Matches Pre-Prod schema `20261222000000_init_schema` cleanly (`guardianPhoneNumber` feeds `Outstanding Dues`); `4–8h` migration work no longer needed |


---

## Global Archive Lifecycle Concurrency & Production-Hardening Addendum (2026-12-25)

### Global Archive/Restore Mutation Lock (`concurrency = 1`)
- **Mechanism Selected:** PostgreSQL session-level Advisory Lock (`pg_try_advisory_lock(20261224, 1)` / `pg_advisory_unlock(20261224, 1)`) via a dedicated physical `pg.Client` per attempt (`AdmissionArchiveLockService`).
- **Alternatives Evaluated:** Database lease table with separate heartbeat (higher churn, unnecessary when concurrency = 1) and Redis/BullMQ (extra infrastructure unsuitable for Hostinger KVM 1 `1 vCPU / 4 GB RAM`).
- **Connection Requirement:** Session-capable PostgreSQL URI (`ADMISSION_ARCHIVE_LOCK_DATABASE_URL` → `DIRECT_URL` → `BSF_DATABASE_URL` → `DATABASE_URL`). Supabase Transaction Pooler (`:6543` / `pgbouncer=true`) is explicitly rejected; use a direct connection or Session Pooler (`:5432`).
- **Per-Patient Scope (No Batch Lock):** Candidate discovery runs unlocked. Every individual archival, restoration, snapshot rebuild, reconciliation repair, B2 cleanup retry, orphan cleanup, and finance purge acquires and releases a fresh lock independently with a `150 ms` inter-patient yield.
- **Connection-Loss & Re-Entrancy Safeguards:** Socket `error`/`end` events flip `ownershipLost`, abort the `AbortController` passed to AWS SDK B2 calls, and block further mutations via `assertOwned()`. `AsyncLocalStorage` blocks nested re-entrant acquisition. Unlock failures terminate the dedicated session without masking the original error.
- **Manual vs Automated Semantics:** Manual busy requests return HTTP `409` (`ARCHIVE_OPERATION_BUSY`, `Retry-After: 30`) with zero DB/B2 mutation and no queueing; Admin Portal shows a 30s countdown and requires explicit Retry. Automated contention retries with fresh sessions using bounded exponential backoff + ±15% jitter (`0 / 30s / 60s / 120s`), classifying exhaustion as `DEFERRED_LOCK_BUSY` (never `FAILED`).
- **Authoritative Status:** `GET /api/v1/admin/admissions/archives/lock-status` reads live `pg_locks` + `pg_stat_activity` using a compact zero-PII `application_name` (`ba|<type>|<stage>|<epoch>|<gen8>`).
- **Restoration vs B2 Cleanup:** Initial DB restore + immediate B2 cleanup share one lock lifecycle; subsequent cleanup retries acquire fresh locks independently without re-restoring the patient. `RESTORED` persists regardless of cleanup failure; `COMPLETED` requires verified permanent versioned deletion of both archive objects.
- **Single-vCPU Resource Policy (Hostinger KVM 1, Ubuntu 24.04 LTS):** Max 1 expensive archive lifecycle mutation globally; PDF rendering, email dispatch, backups, and scheduled cleanup remain off-VPS on GitHub Actions; `zstdDecompressSync` enforces `MAX_DECOMPRESSED_ADMISSION_SQL_BYTES = 128 MiB`; encrypted object limits default to `64 MiB`.

---

## Production Hardening Addendum (2026-12-30)

- **Archive Integrity & Key Rotation (`CRIT-1`, `CRIT-6`, `HIGH-A2`, `HIGH-A5`, `HIGH-A10`):** Archived patient sidecar rebuilds fail closed before upload/DB mutation; `NODE_ENV=production` resolves unset `BSF_ACTIVE_TARGET_ENVIRONMENT` strictly to `'production'`; finance archive deletion verifies exact patient ID boundaries and decrypted payload identity; permanent patient deletion removes all exact object versions/markers and fails closed in production when B2 config is missing; `decryptArchiveBuffer` supports optional `ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS` keyring for zero-downtime `BSFARC01` key rotation.
- **Immutable Versioned Statements & Email Drain (`HIGH-F1`, `DONE-4`, `HIGH-F5`):** Statement PDFs write to versioned `_v{n}.pdf` S3 keys while pre-existing rows download via stored DB `storageKey`. `EmailDeliveryProcessor` checks downloaded PDF SHA-256 against `statementVersion.sha256Checksum` before send and prunes superseded `READY` versions (`PURGED` + S3 delete) once the last active email holding `v1` reaches `ACCEPTED`/`CANCELLED` (keeping max 1 `READY` invoice PDF per patient per month). `financial-email-scheduler.yml` runs a daily `15 0 * * *` UTC drain (`--skip-campaign-ensure`) for quota-deferred jobs. Resend webhook handling uses `@SkipThrottle()`, `503` retries for recent (<5m) unmatched events, atomic `$transaction` status guards, and auto-exclusion only on complaints or permanent bounces.
- **Auth, Config & Audit Hardening (`HIGH-S3`, `HIGH-S5`, `HIGH-S10`, `HIGH-S12`):** `UsersRbacService` enforces separation-of-duties (only `SUPER_ADMIN` can assign/revoke/modify/deactivate `SUPER_ADMIN`, non-`SUPER_ADMIN` actors cannot grant permissions they lack, and `createUser` requires `roles:manage` for non-basic roles). `CsrfGuard` protects `POST /api/v1/auth/refresh` and `/logout` (with `X-CSRF-Token` attached by `attemptSessionRefresh()` in the bundled Admin SPA), and `AuthOriginGuard` validates `Origin`/`Referer` when present on pre-auth routes. `env.schema.ts` blocks `E2E_TEST_MODE=true` and non-HTTPS URLs in production while keeping loopback `REVALIDATE_WEBHOOK_URL` allowed, and `ObserveModule` loads only when both `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` are set. Audit-log FIFO retention scopes strictly to login noise (`AUTH_LOGIN_FAILED`/`AUTH_LOGIN_LOCKED`), preserving security/admin/finance/admission records.
- **Public Frontend Hardening (`HIGH-C3`, `HIGH-S8`, `HIGH-S9`, `DONE-2`, `DONE-3`):** `video-thumbnail.ts` validates URLs and all resolved DNS IPv4/IPv6 records (incl. `::ffff:0:0/96`), blocks obfuscated/single-label hosts, manually re-validates up to 3 redirect hops, and caps HTML (`256 KB`) / oEmbed (`64 KB`) streams. `/api/favicon` enforces configured storage/API origin allowlisting, `redirect: 'error'`, `512 KB` stream capping, strict raster MIME allowlisting, and `X-Content-Type-Options: nosniff`. `next.config.ts` disables `dangerouslyAllowLocalIP` and local `9000` patterns in production, narrows `remotePatterns` to the exact configured HTTPS storage origin, and emits baseline security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`, `Content-Security-Policy: frame-ancestors 'self'`). `sitemap.ts` paginates `limit: 50` across all pages; signed draft preview supports pages, announcements, blog, and services.
- **Remaining Open Hardening Items:** `HIGH-C2` (moving signatory signature & watermark URLs off `GET /api/v1/settings/public`) and `HIGH-C6` (`googleMapsEmbedUrl` / protocol-relative link hardening) are tracked separately and not yet applied.
