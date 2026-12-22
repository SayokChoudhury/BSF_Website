# TECHNICAL ARCHITECTURE & IMPLEMENTATION PLAN
## Bolpur Shanti Foundation Digital Platform

| Metadata | Details |
| :--- | :--- |
| **Document Status** | Approved & Implemented (`Stages 0–8`, `Step 42B`, `Steps 62–64 Milestones 1–10`; Phase 1 Pre-Prod & Phase 2 Prod Deployment Next) |
| **Version** | 2.1 (Synchronized with Implemented Codebase) |
| **Date** | 2026-12-17 |
| **Source Specifications** | [problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt), [context.md](file:///d:/BSF%20Website/docs/context.md) |
| **Scope** | Full-Stack Decoupled Web Platform (Public Website + Backend Admin/API) |
| **Execution Gate** | **No application code is written until this plan and Section 13 decisions/assumptions are approved.** |

---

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
| **Image & Media Pipeline** | **`sharp` + `file-type` + S3-compatible Storage (Supabase Storage / Cloudflare R2)** | Magic-byte inspection, WebP/responsive resizing, EXIF metadata stripping (removes GPS/device PII), decouples binaries from ephemeral server disks. | Local disk (prohibited) |
| **Auth & Security** | **Argon2id (`argon2`) + DB-backed Sessions (`HttpOnly` cookies or Refresh Rotation)** | GPU-resistant password hashing; server-side session table enables instant revocation, logout invalidation, and audit tracking. (`DEC-03`) | Stateless JWT only |
| **Email Transport** | **Resend HTTPS API (`resend` SDK via existing `ResendMailProvider`) & Optional Nodemailer SMTP (`MAIL_PROVIDER=smtp` dev fallback)** | Transactional password-reset links, enquiry alerts, and monthly PDF guardian statements over HTTPS port `443` (`ResendMailProvider` with custom domain `SPF`/`DKIM`/`DMARC` verified once for external Gmail/Yahoo/Rediffmail delivery; `SmtpMailProvider` kept strictly for local Mailpit / optional SMTP). | SMTP-only (blocked on Railway/VPS) |
| **Observability** | **Pino (JSON logs with PII redaction) + Sentry** | Redacts `password`, `token`, `phone`, `email`, `message` fields automatically while capturing latency and errors. | Winston |
| **Testing Stack** | **Vitest + Supertest + Playwright + `@axe-core/playwright` + Lighthouse CI** | Covers unit tests, API/RBAC integration tests against test PostgreSQL, E2E journeys, and automated WCAG 2.2 AA gates. | Jest + Cypress |
| **Hosting & Infra** | **Phase 1 (Pre-Prod):** Frontend on Vercel · Backend + Admin UI on Railway · **Phase 2 (Production):** Both Frontend (`Next.js`) & Backend + Admin UI (`NestJS`) on GoDaddy 1 vCPU / 2 GB RAM Ubuntu VPS (+ 3 GB Swap, Nginx/PM2) · **Database (Phase 1 & 2):** Separate Free No-Card Asia Managed PostgreSQL (Supabase `ap-south-1`/`ap-southeast-1` or Prisma Postgres `ap-southeast-1`) · **Local Dev:** Docker Compose (Postgres + RustFS + Mailpit) | Independent scaling, zero DB/PDF worker load on VPS, free no-card managed PostgreSQL in Asia, reproducible local dev, and low-memory production footprint. (`DEC-04`) | Self-managed 4 GB VPS / Local VPS Postgres |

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
|  (Next.js: Vercel / GoDaddy VPS) |   |   |  (Railway Pre-Prod / GoDaddy VPS) |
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
    - `id` UUID PK, `storage_key` TEXT UNIQUE NOT NULL, `public_url` TEXT NOT NULL, `original_filename` VARCHAR(255) NOT NULL, `mime_type` VARCHAR(80) NOT NULL, `size_bytes` INT NOT NULL, `width` INT NULL, `height` INT NULL, `alt_text` VARCHAR(300) NOT NULL, `category` VARCHAR(60) NOT NULL, `consent_verified` BOOLEAN NOT NULL DEFAULT FALSE, `uploaded_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `created_at`, `updated_at`, `deleted_at`.
20. **`website_settings`**
    - `id` UUID PK, `key` VARCHAR(100) UNIQUE NOT NULL, `value_json` JSONB NOT NULL, `updated_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `updated_at` TIMESTAMPTZ.
    - *Standard Setting Keys & `value_json` Shapes:*
      - `site_identity`: `{ "name": string, "tagline": string, "establishedYear": 2018, "logoMediaId": uuid|null, "faviconMediaId": uuid|null, "chairmanName": string|null, "chairmanSignatureMediaId": uuid|null }` *(Chairman name & signature render on `SF-REP-04` PDF footer above `Authorised by`)*
      - `contact_info`: `{ "address": string, "city": "Bolpur", "district": "Birbhum", "state": "West Bengal", "phones": string[], "whatsappNumber": string, "email": string, "officeHours": string, "googleMapsEmbedUrl": string, "googleMapsLink": string }`
      - `social_links`: `{ "facebook": string|null, "instagram": string|null, "youtube": string|null, "linkedin": string|null }`
      - `seo_defaults`: `{ "defaultTitle": string, "titleTemplate": string, "defaultDescription": string, "ogImageMediaId": uuid|null }`
      - `donation_info`: `{ "enabled": boolean, "introText": string, "bankDetailsAuthorized": boolean, "bankDetails": object|null }` *(with optional `upiQrMediaId` inside `bankDetails`)*
      - `announcement_banner`: `{ "enabled": boolean, "text": string, "ctaLabel": string|null, "ctaUrl": string|null, "backgroundImageMediaId": string|null }`
21. **`audit_logs`** *(Append-only table; no `UPDATE`/`DELETE` endpoints)*
    - `id` UUID PK, `actor_id` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`) NULL, `actor_email` VARCHAR(255) NULL, `action` VARCHAR(100) NOT NULL, `resource_type` VARCHAR(60) NOT NULL, `resource_id` UUID NULL, `metadata_json` JSONB NULL, `ip_address` INET NULL, `user_agent` TEXT NULL, `created_at` TIMESTAMPTZ NOT NULL DEFAULT NOW().
    - *Indexes:* `(created_at DESC)`, `(actor_id, created_at DESC)`, `(resource_type, resource_id)`.
22. **`patient_admissions`** *(Step 42B Admin-Only Table — zero public API exposure)*
    - **Primary Key:** `patient_name` (`PATIENT_NAME`, VARCHAR(160) PK) — matches exhaustive single-key lookup requirement; `patient_id` (`VARCHAR(60) UNIQUE NOT NULL`) also indexed for secondary lookup and collision disambiguation.
    - **Patient Personal Information:** `patient_id`, `patient_name` (PK), `patient_photo_url` (S3 WebP compressed portrait outside `media_assets`), `patient_photo_key` (internal S3 object key), `father_name`, `age`, `gender`, `date_of_birth`, `mobile_number`, `emergency_contact_number`, `guardian_email`, `occupation`, `marital_status`, `full_address`.
    - **Admission Information:** `admission_date`, `admission_time`, `referred_by`, `admission_type`, `admission_status` (`Admitted` / `Active` / `Follow-Up` / `Discharged`, NOT NULL DEFAULT `'Admitted'`), `main_addiction`, `duration_of_addiction`, `previous_rehab_history`, `reason_for_admission`, `assigned_counsellor`, `assigned_room_bed_no`.
    - **Addiction History:** `alcohol_consumption_history`, `drug_consumption_history`, `substance_type`, `daily_consumption_quantity`, `consumption_frequency`, `age_at_first_use`, `last_consumption_date`, `withdrawal_symptoms`, `previous_relapse_history`, `family_addiction_history`.
    - **Medical and Psychological History:** `previous_medical_illness`, `current_medical_problems`, `previous_surgery`, `current_medications`, `allergies`, `psychiatric_history`, `sleep_pattern`, `appetite`, `mental_health_assessment`, `doctor_observations`, `emergency_medical_notes`.
    - **Treatment and Counselling Records:** `initial_assessment_date`, `individual_counselling_sessions`, `family_counselling_sessions`, `psychiatrist_consultation`, `general_physician_consultation`, `daily_progress_report`, `behavioural_observations`, `treatment_plan`, `medication_records`, `recovery_progress`.
    - **Discharge Information:** `discharge_date`, `total_treatment_days`, `reason_for_discharge`, `counsellor_final_remarks`, `doctor_final_remarks`, `follow_up_appointment_date`, `aftercare_plan`, `family_handover_details`.
    - **Audit Metadata:** `created_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `updated_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `created_at` TIMESTAMPTZ, `updated_at` TIMESTAMPTZ.
    - *Indexes:* `UNIQUE (patient_id)`, `(admission_date DESC)`, `(admission_status)`.
23. **`patient_financial_transactions`** *(Step 42B Admin-Only INR Patient Finance Ledger)*
    - `id` UUID PK
    - `patient_name` VARCHAR(160) NOT NULL FK -> `patient_admissions.patient_name` (`ON UPDATE CASCADE ON DELETE RESTRICT`) — links every transaction to the Patient Account (`PATIENT_NAME` PK).
    - `transaction_type` VARCHAR(30) NOT NULL (`BILL`, `PAYMENT`, `EXPENSE`, `ADVANCE`, `ADJUSTMENT`, `REFUND`)
    - `category` VARCHAR(40) NOT NULL (`TREATMENT_FEE`, `MEDICINE`, `DOCTOR_VISIT`, `ROOM_BOARD`, `DIAGNOSTICS`, `ADMISSION_ADVANCE`, `OTHER`)
    - `currency` VARCHAR(3) NOT NULL DEFAULT `'INR'` (`CHECK (currency = 'INR')`)
    - `transaction_amount_inr` NUMERIC(12, 2) NOT NULL (`CHECK (transaction_amount_inr > 0)`)
    - `transaction_date` TIMESTAMPTZ NOT NULL
    - `transaction_reason` VARCHAR(500) NOT NULL
    - `payment_method` VARCHAR(30) NULL (`CASH`, `UPI`, `BANK_TRANSFER`, `CARD`, `CHEQUE`, `N_A`)
    - `reference_no` VARCHAR(100) NULL
    - `status` VARCHAR(20) NOT NULL DEFAULT `'PENDING'` (`PENDING`, `COMPLETED`, `CANCELLED`, `REFUNDED`)
    - `is_settled` BOOLEAN NOT NULL DEFAULT FALSE *(checked = `COMPLETED`/made vs. unchecked = `PENDING`; `CANCELLED`/`REFUNDED` transitions recorded explicitly with timestamps)*
    - `settled_at` TIMESTAMPTZ NULL
    - `cancelled_or_refunded_at` TIMESTAMPTZ NULL
    - `status_note` VARCHAR(300) NULL
    - `created_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `updated_by` UUID FK -> `admin_users.id` (`ON DELETE SET NULL`), `created_at` TIMESTAMPTZ, `updated_at` TIMESTAMPTZ.
    - *Indexes:* `(patient_name, transaction_date DESC)`, `(status, transaction_date DESC)`, `(transaction_type)`.
24. **Financial Statements, Durable Queue & Guardian Email Automation** *(Step 64 / Phase 0–13 Spec — see [`docs/financial-automation/database-design.md`](file:///d:/BSF%20Website/docs/financial-automation/database-design.md))*
    - Additive `patient_admissions` fields: `guardian_name`, `guardian_email_verified`, `guardian_email_verified_at`, `guardian_email_verification_method`, `guardian_email_verified_by`, `guardian_email_token_hash`, `guardian_email_token_expires_at`, `statement_email_excluded`, `statement_email_exclusion_reason`, `last_settled_cutoff_at`.
    - `invoice_batches` (`idempotency_key UNIQUE`, partial unique index `uq_monthly_invoice_batch_active` on `billing_year_month` WHERE `status IN ('PENDING', 'PROCESSING')` per migration `20261217160000_allow_reissued_monthly_batches` so completed monthly runs allow `reissue_existing` versioning), `patient_statements` (`statement_number UNIQUE`, `is_final_settlement`), `patient_statement_versions` (immutable INR snapshot + `artifact_status`: `PENDING`/`GENERATING`/`UPLOADING`/`READY`/`FAILED` + private Supabase S3 `<PATIENT_NAME>_<PATIENT_ID>_<YYYY-MM>_v<VERSION>.pdf` + `sha256_checksum`), `invoice_jobs` (`FOR UPDATE SKIP LOCKED` queue with lock expiry & exponential backoff), `email_campaigns`, and `email_delivery_jobs` (guardian-addressed recipient snapshot, verified timestamp snapshot, `resend_sequence`, `provider_message_id`, `Send Again` manual/campaign support).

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
| **Media** | `GET /api/v1/admin/media` | `content:read_draft` | Paginated media assets (`category`, `search`) | No |
| | `POST /api/v1/admin/media` | `media:upload` | Multipart upload (magic bytes, `sharp` WebP/EXIF strip, required `alt_text`) | Yes |
| | `PATCH /api/v1/admin/media/:id` | `media:upload` | Update `alt_text`, `category`, `consent_verified` | Yes |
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
| | `GET /api/v1/admin/admissions/:patientName/finance/export` | `finance:export` | Export complete patient financial history as formatted Excel (`.xlsx`) workbook | Yes (Audit) |
| **Financial Statements & Email Automation (Step 64 / Milestones 1–12)** | `GET/POST /api/v1/admin/finance/statements`, `/statements/:id/preview`, `/statements/:id/download-url`, `/statements/:id/regenerate` | `finance:statements:*` | List, preview `SF-REP-04`, mint short-lived private S3 presigned URL (`60–300s`), or queue off-VPS GitHub Actions Playwright generation/regeneration (`docs/financial-automation/architecture.md`) | Yes (Audit) |
| | `GET/POST /api/v1/admin/finance/batches`, `/batches/monthly`, `/batches/:batchId/retry-failed` | `finance:statements:generate` / `finance:jobs:retry` | Create idempotent monthly/manual batches, trigger GitHub Actions `workflow_dispatch` (server-side PAT only), retry failed jobs | Yes (Audit) |
| | `POST /api/v1/admin/admissions/:patientName/discharge-settlement`, `POST .../guardian-email/verify`, `PATCH .../guardian-email/preferences` | `finance:statements:generate` / `admission:guardian:verify` | Idempotent discharge final settlement cut-off + Admin manual guardian email verification (no public verification tokens) & delivery exclusion | Yes (Audit) |
| | `GET/POST /api/v1/admin/finance/campaigns`, `/campaigns/:id/send`, `/deliveries/:id/resend` | `finance:email:*` | Create & dispatch guardian email campaigns (`verified` & non-excluded only), view recipient logs, audited explicit resend | Yes (Audit) |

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
| `/gallery` | ISR (`120s`) | Filterable, consent-verified photo/video gallery |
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
- `/admin/media` — Drag-and-drop image upload, `alt_text` enforcement, consent tagging, library browser
- `/admin/settings` — Global site identity, Bolpur contacts, WhatsApp, SEO defaults, announcement banner
- `/admin/users` & `/admin/audit-logs` — Super Admin user/role management and immutable audit trail viewer
- `/admin/admissions` & `/admin/admissions/:patientName` *(Step 42B)* — `SUPER_ADMIN` & `ADMIN`-only Admission Details 6-section intake form (including S3 WebP patient photo outside Media Library, `guardian_email`, and mandatory `admission_status`), **Patient Name prefilled/auto-complete DB search**, queryable patient dashboard, and Simple Text (`.txt`) / Word (`.docx`) export
- `/admin/finance` & `/admin/admissions/:patientName/finance` *(Step 42B)* — `SUPER_ADMIN` & `ADMIN`-only Patient Account / Finance dashboard (all amounts in **INR `₹`** linked via `PATIENT_NAME`), **Patient Name prefilled/auto-complete DB search**, `Bill / Charge`, `Payment Received`, & `Payment Refunded` entry/update/delete, and formatted Excel `.xlsx` workbook export

### 6.3 Design System, Performance & Accessibility (WCAG 2.2 AA)

- **Visual Palette Direction:** Calming sage/deep teal primary (`#1E5F5B` / `#2A7B76`), warm off-white surface (`#F8FAF9`), dark slate text (`#1A2423`, contrast >= 7:1), muted amber accent for warnings/disclaimers.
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
  - **Optional In-Process Timer:** Configurable `DB_KEEPALIVE_INTERVAL_MINUTES` (default `0` disabled; e.g. `720` when backend runs 24/7 on GoDaddy VPS PM2) using NestJS lifecycle hooks as an internal fallback.
- **Free-of-Cost, No-Credit-Card Encrypted Database Backup & Restore Architecture:**
  - **Isolated Private Object Storage (`$0/month`, No Credit Card Required):** Dedicated **private Backblaze B2 buckets** — `bsf-db-backups-preprod` for Phase 1 Pre-Production and `bsf-db-backups-prod` for Phase 2 Production (**10 GB always-free**, no credit card required to sign up and use private buckets, S3-compatible endpoint `https://s3.<region>.backblazeb2.com`, free egress up to 3× average monthly storage; strictly separate from `bsf-preprod-media` / `bsf-prod-media` and `bsf-preprod-invoices` / `bsf-prod-invoices` buckets and credentials). *(Zero-card alternatives: a separate private **Supabase Storage** S3-compatible bucket [`1 GB` free, no card] or **GitHub Actions Artifacts** [`500 MB` free, no card] if avoiding any extra vendor account.)*
  - **Encryption & Privacy Safeguard (Mandatory for Step 42B & Enquiry PII):** `pg_dump --format=custom --no-owner --no-acl` streams directly through Node `crypto` **AES-256-GCM** encryption (`BACKUP_ENCRYPTION_KEY`, random 12-byte IV, 16-byte auth tag) and SHA-256 checksum calculation using `stream.pipeline` (constant low RAM footprint safe on `1 vCPU / 2 GB` VPS). Raw unencrypted `.sql`/`.dump` files are never uploaded.
  - **Backup Key Layout & GFS Retention:** Stored under `backups/postgres/daily/YYYY/MM/bsf_db_<timestamp>.dump.enc` + companion non-PII `.meta.json` (SHA-256, size, Prisma migration head, timestamp). Automated retention prunes objects beyond **14 daily**, **4 weekly** (Sundays), and **3 monthly** (1st of month) snapshots so usage stays well inside the 10 GB free tier.
  - **Automated Schedule & Manual Trigger (GitHub Actions for Both Phase 1 & Phase 2):** Daily GitHub Actions backup workflow (`.github/workflows/db-backup.yml` at `02:00 AM IST` + `workflow_dispatch` before schema migrations) backs up the separate managed Asia PostgreSQL database with **zero CPU/RAM load on the GoDaddy VPS**. Workflow installs `postgresql-client-17` and connects over IPv4 TLS using `BACKUP_DATABASE_URL` (Supabase **IPv4 Session Pooler `:5432`** with `?sslmode=require`, or Prisma Postgres **Direct URL** `db.prisma.io:5432`; `db:backup` automatically strips unsupported libpq query parameters such as `uselibpqcompat` before spawning `pg_dump`).
  - **Safe Restore Service & Free Monthly Verification Drill:**
    - `db:restore` CLI downloads target `.dump.enc` + `.meta.json`, verifies SHA-256 checksum and AES-256-GCM auth tag **before** touching any DB, requires explicit `--confirm-target=<db_name>` safety guard to prevent accidental production overwrite, streams decrypted output into `pg_restore --clean --if-exists --no-owner --no-acl`, gracefully ignores benign Supabase-managed extension/role DDL during standard PostgreSQL container drills (e.g., `supabase_vault`), and validates `_prisma_migrations` + core row counts. (Destructive restores remain CLI/SSH-only, never exposed as an HTTP web endpoint.)
    - Monthly GitHub Actions restore-drill workflow (`.github/workflows/db-restore-drill.yml`, + `workflow_dispatch`) restores the latest encrypted B2 backup into an ephemeral `postgres:16-alpine` service container in CI (`$0`, no card) and verifies `prisma migrate status` and table integrity.
- **Rollback Strategy:** Zero-downtime deployment with immutable previous artifacts on Vercel/Railway (Pre-Prod) and GoDaddy VPS release-tag rollback via PM2 (Prod); expand-and-contract migrations only (no destructive column drops in the same release as code changes).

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
6. **Phase 6: Database Integration** *(Completed)* — Applied 7 Prisma migrations, partial indexes, `CHECK` constraints, and `prisma/seed.ts`.
7. **Phase 7: Integration** *(Completed)* — Wired frontend/backend CORS, cookies/CSRF, preview tokens, ISR revalidation, S3 media/invoices, and Resend HTTPS email + webhooks.
8. **Phase 8: Quality Assurance** *(Implemented & Unit-Verified)* — Executed Vitest unit suites (`31/31` backend files / `177` tests; `7/7` frontend files / `24` tests), `oxlint` (`0` warnings/errors), integration suites, Playwright E2E, and Axe WCAG checks (`Step 54–56`).
9. **Phase 9: Deployment** *(Next — Pre-Prod → Sign-Off → Production)* — Deploy Phase 1 (Vercel + Railway + `bsf-preprod` + `bsf-db-backups-preprod`), complete sign-off, then deploy Phase 2 Production (`apps/frontend` + `apps/backend` on GoDaddy VPS + `bsf-prod` + `bsf-db-backups-prod`).
10. **Phase 10: Production Verification** *(Pending Phase 2 Go-Live)* — Smoke-test live pages, `/api/v1/health`, enquiry submission, RBAC enforcement, off-VPS monthly financial schedulers, encrypted B2 backups/restore drills, and Sentry alerts.

---

## 12. DELIVERABLES CHECKLIST (MAPPING TO PROBLEM STATEMENT SECTION 15)

- [x] Responsive Public Website (`apps/frontend`)
- [x] Independently Deployed Backend Management App (`apps/backend`)
- [x] Administrative Dashboard, CMS, Enquiry, Staff, Media, Announcement, Blog, FAQ, Admissions & Patient Finance (`Step 42B` + `Step 64`) Modules
- [x] PostgreSQL Schema, 7 Versioned Migrations & Idempotent Seed Scripts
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
4. **`DEC-04` Hosting Providers — `Approved`:** **Vercel + Railway** (Phase 1 Pre-Production Frontend & Backend), **GoDaddy 1 vCPU / 2 GB RAM Ubuntu VPS** (Phase 2 Production Frontend + Backend + Admin UI behind Nginx/PM2; off-VPS financial PDF/Email workers on GitHub Actions), **Separate Free No-Card Managed PostgreSQL in Asia** (Supabase `ap-south-1`/`ap-southeast-1` or Prisma Postgres `ap-southeast-1`, isolated `bsf-preprod` & `bsf-prod` projects — never on Railway Postgres or GoDaddy VPS), and **Supabase Storage / Cloudflare R2** (Media & Private Invoice Storage).
5. **`DEC-06` Free-Cost, No-Card DB Keepalive & Encrypted Backup/Restore — `Approved`:** Zero-cost keepalive polling via scheduled GitHub Actions / `cron-job.org` targeting `GET /api/v1/health` (`SELECT 1`, `Cache-Control: no-store`), plus streaming AES-256-GCM encrypted `pg_dump` backups to a private **Backblaze B2** bucket (`10 GB` free, **no credit card required**, S3-compatible; with private Supabase Storage `1 GB` or GitHub Actions artifacts `500 MB` as zero-card alternatives) with GFS pruning, guarded CLI `pg_restore`, and free CI ephemeral restore drills.
6. **`DEC-07` Off-VPS Playwright `SF-REP-04` PDF Generation, Private Supabase S3 Storage, PostgreSQL `SKIP LOCKED` Queue & Verified Guardian Email — `Approved (Phase 0 Locked 2026-12-15)`:** Full specification documented in [`docs/financial-automation/`](file:///d:/BSF%20Website/docs/financial-automation/discovery-report.md). Uses Option A Wallet math (`BigInt` paise, 6 transaction types), offloads Playwright/Chromium `SF-REP-04` rendering (`CONCURRENCY=1`, public repo, zero-PII logs) to GitHub Actions, archives issued monthly & discharge PDFs in strictly private Supabase S3 (`bsf-preprod-invoices` in `ap-northeast-1` / `bsf-prod-invoices`) accessed via `60–300s` Admin presigned URLs while keeping ad-hoc Custom/Overall Admin Finance views unstored, requires Admin manual guardian verification + opt-out, attaches PDFs directly via Resend (`<= 90/day` throttle), and runs 1st-of-month IST schedulers (`10:30 AM` & `12:00 PM IST`).

### 13.2 Verified Institutional Inputs (`INF`)

5. **`INF-01` Identity & Legal — `Use Placeholder`:** Keep Bolpur Shanti Foundation (Estd. 2018) and use clearly marked `[PLACEHOLDER]` copy for registration details, history, vision, mission, and core values until verified.
6. **`INF-02` Contact Details — `Use Placeholder`:** Keep Bolpur, Birbhum, West Bengal location with `[PLACEHOLDER]` street address, Google Maps link, phone(s), WhatsApp, email, and office hours until verified.
7. **`INF-03` Verified Services — `Use Placeholder`:** Use `[PLACEHOLDER]` non-clinical draft services based on `problemStatement.txt` until exact offered/clinical services are verified.
8. **`INF-04` Team & Consent-Approved Media — `Use Placeholder`:** Use `[PLACEHOLDER]` profiles/media and hide unverified qualifications and unconsented testimonials until consent and verified records are supplied.
9. **`INF-05` Donations & Policy Text — `Use Placeholder`:** Show donation enquiry form only (`bankDetailsAuthorized: false`, payment gateway deferred) and use draft privacy/disclaimer text until reviewed.
