# STEP-BY-STEP IMPLEMENTATION PLAN
## Bolpur Shanti Foundation Digital Platform

| Document Info | Details |
| :--- | :--- |
| **Version** | 1.13 |
| **Based On** | [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md), [context.md](file:///d:/BSF%20Website/docs/context.md), [problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt) |
| **Total Steps** | 64 Core Steps (`Stages 0–9` + `Steps 62–64`) + **Step 42B** (`Implemented`) + **Expansion Roadmap (`Phases B–J` Implemented & Locally Verified; `Phase K` Active; `Phase L` Pending Pre-Prod Sign-Off)** |
| **Audience** | Written in plain English so someone new to coding can understand, track, or execute one small step at a time |
| **Important Rule** | Complete **Stage 0 (Steps 01–03)** before writing application code. Never fabricate foundation details, staff qualifications, or patient photos—use clearly labelled placeholders until verified. |

---

## HOW TO USE THIS PLAN

1. **Work one step at a time.** Each step below is small, self-contained, and focuses on **one specific task**.
2. **Check "Depends On" first.** Many steps (especially frontend pages and backend modules) do not depend on each other and can be completed in any order once their prerequisites are ticked off.
3. **Always run "How to Check It Worked"** before marking a step `[x]` complete.
4. **If you are using an AI assistant (like Antigravity) to build a step:** You can simply say: *"Complete Step 18 from docs/implementationPlan.md and verify it."*
5. **Update [context.md](file:///d:/BSF%20Website/docs/context.md)** whenever you lock in a decision or replace placeholders with real foundation details.

---

## BEGINNER'S QUICK GLOSSARY (PLAIN ENGLISH)

- **Frontend (`apps/frontend`):** The public website visitors see in their browser (like Homepage, Services, Contact Us).
- **Backend (`apps/backend`):** The private server and Admin Dashboard where staff log in, manage pages, and review enquiries.
- **API (`/api/v1/...`):** The messenger link the Frontend uses to ask the Backend for published information or to save an enquiry form.
- **Database (PostgreSQL):** The organised digital filing cabinet where all pages, enquiries, staff profiles, and logs are saved.
- **Prisma:** A helper tool that lets the Backend talk to the database safely without writing risky raw database commands.
- **Migration:** A saved recipe that creates or updates tables in the database.
- **Seed Script:** A setup script that puts starter data (like Admin roles and placeholder text) into an empty database.
- **`.env` File:** A private settings file on your computer/server that stores passwords and secret web addresses (never uploaded to GitHub).
- **RBAC (Role-Based Access Control):** Rules deciding which staff member can view enquiries, edit blogs, or manage admin users.
- **Docker:** A tool that runs helper services (like PostgreSQL) on your computer in one click without complicated manual installation.

---

## MASTER PROGRESS TRACKER

- **Stage 0 — Decisions & Computer Setup:** `[x] 01` `[x] 02` `[x] 03`
- **Stage 1 — Project Skeleton & Local Services:** `[x] 04` `[x] 05` `[x] 06` `[x] 07` `[x] 08`
- **Stage 2 — Database Schema & Starter Data:** `[x] 09` `[x] 10` `[x] 11` `[x] 12` `[x] 13` `[x] 14` `[x] 15`
- **Stage 3 — Backend Core & Security Setup:** `[x] 16` `[x] 17` `[x] 18` `[x] 19` `[x] 20`
- **Stage 4 — Backend Login & Permissions (RBAC):** `[x] 21` `[x] 22` `[x] 23` `[x] 24`
- **Stage 5 — Backend APIs (Business Modules):** `[x] 25` `[x] 26` `[x] 27` `[x] 28` `[x] 29` `[x] 30` `[x] 31` `[x] 32` `[x] 33` `[x] 34` `[x] 35`
- **Stage 6 — Backend Admin Panel Screens:** `[x] 36` `[x] 37` `[x] 38` `[x] 39` `[x] 40` `[x] 41` `[x] 42` *(Stage 6 Complete)*
- **Stage 7 — Public Website Pages & SEO:** `[x] 43` `[x] 44` `[x] 45` `[x] 46` `[x] 47` `[x] 48` `[x] 49` `[x] 50` `[x] 51` `[x] 52` `[x] 53` *(Stage 7 Complete)*
- **Stage 8 — Testing, Accessibility & Security Checks:** `[x] 54` `[x] 55` `[x] 56` *(Stage 8 Complete)*
- **Stage 9 — Automation, Deployment & Go-Live:** `[x] 57` `[~] 58–60 (Pre-Prod Active)` `[ ] 61 (Prod VPS Next)`
- **Operational Resilience & Financial Automation (`Steps 62–64`):** `[x] 62` `[x] 63` `[x] 64 (Milestones 1–10 Implemented)` `[ ] 64 (Milestones 11–12 Pre-Prod & Prod)`
- **Admin Portal Expansion (`Step 42B` — Implemented + `f0f0861` Overview Partial):** `[x] Step 42B` `[~] Outstanding Overview (/admin/finance/overview)`
- **Architecture & Lifecycle Expansion (`Phases A–L` — Decisions `#1–#11` Locked `2026-12-22`; Implementation Pending Build Go-Ahead):** `[x] A` `[ ] B` `[ ] C` `[ ] D` `[ ] E` `[ ] F` `[ ] G` `[ ] H` `[ ] I` `[ ] J` `[ ] K` `[ ] L`
  *(Note: VPS public media migration is explicitly **DEFERRED** per `DEC-08`; `#11` confirmed keeping existing Pre-Prod `patientMobileNumber` + `guardianPhoneNumber`.)*
  - **`[x] Step 42B` (Admin Admissions & Patient Finance Portal — Implemented):** Admission Details Portal (`patient_admissions` 6-section intake + `PATIENT_NAME` PK DB storage + S3 EXIF-stripped WebP `patient_photo_url` outside Media Library [moving to private `patient-photos/` in `Phase D` `#5`] + `patient_mobile_number`, `guardian_phone_number` [`#11`] & `guardian_email` + mandatory `admission_status` in Section 2 + Patient Name autocomplete search + query dashboard for `SUPER_ADMIN` & `ADMIN`), Simple Text (`.txt`) / Word (`.docx`) / CSV Export, and Patient Account / Finance Management Portal (`patient_financial_transactions` INR `₹` transactions linked to `PATIENT_NAME`, 5 active UI/create types `BILL`/`PAYMENT`/`ADVANCE`/`ADJUSTMENT`/`REFUND` + legacy `EXPENSE` support, `SF-REP-04` HTML/PDF preview, Patient Name autocomplete search, dashboard CRUD, Excel `.xlsx` ledger export). See [Step 42B](#step-42b--internal-admin-portal-admissions-and-patient-finance--implemented) and [todoList.txt](file:///d:/BSF%20Website/docs/todoList.txt) (`PART 0`).

---

# STAGE 0: DECISIONS & COMPUTER SETUP (NO CODING REQUIRED)

### Step 01 — Confirm the 4 Technical Decisions
- **Goal:** Choose how the project folders, backend software, login method, and hosting will work so nothing has to be redone later.
- **Depends On:** None (Start here).
- **Files Touched:** [context.md](file:///d:/BSF%20Website/docs/context.md), [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md)
- **Instructions:**
  1. Open Section 13.1 of [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md).
  2. Confirm (or accept the recommended defaults for):
     - **`DEC-01`:** Keep `apps/frontend` and `apps/backend` as two independent folders in one project folder (`Recommended`) vs. two separate Git repositories.
     - **`DEC-02`:** Use **NestJS** for the Backend API + Admin UI (`Recommended`) vs. a second Next.js app.
     - **`DEC-03`:** Use **HttpOnly Cookies** (if using a custom domain + `admin.` subdomain) vs. **Bearer Tokens** (if using separate free hosting URLs).
     - **`DEC-04`:** Choose hosting providers (Recommended: **Vercel** for Frontend, **Render/Railway** for Backend, **Supabase/Neon** for PostgreSQL, **Supabase Storage/Cloudflare R2** for Images).
  3. Record your choices in Section 9 of [context.md](file:///d:/BSF%20Website/docs/context.md).
- **How to Check It Worked:** All four `DEC-01`–`DEC-04` rows in `context.md` show `Approved` instead of `Pending`.

---

### Step 02 — Collect Verified Foundation Information (Or Approve Placeholders)
- **Goal:** Gather real, verified facts about Bolpur Shanti Foundation so we never guess or invent anything.
- **Depends On:** None (Can run in parallel with Step 01).
- **Files Touched:** [context.md](file:///d:/BSF%20Website/docs/context.md)
- **Instructions:**
  1. Check items `INF-01` through `INF-05` in Section 13.2 of [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md):
     - Official registered name, history since 2018, vision, and mission.
     - Exact Bolpur street address, phone numbers, WhatsApp number, email, office hours, Google Maps link.
     - Exact list of offered rehabilitation/counselling services (and whether any clinical/medical services exist on-site).
     - Verified staff names, designations, qualifications, and consent-approved photos.
     - Whether donation/bank details should be shown in Phase 1.
  2. For anything not ready yet, explicitly mark `"Use [PLACEHOLDER] until verified"` in Section 9 of `context.md`.
- **How to Check It Worked:** Every `INF-01`–`INF-05` row in `context.md` either has verified facts or says `Use Placeholder`.

---

### Step 03 — Install Required Tools on Your Computer
- **Goal:** Make sure your Windows computer has the 3 free software tools needed to run the project locally.
- **Depends On:** None.
- **Files Touched:** None.
- **Instructions:**
  1. Install **Node.js (v20 or v22 LTS)** from `https://nodejs.org` (lets your computer run JavaScript/TypeScript apps).
  2. Install **Git** from `https://git-scm.com` (tracks code changes safely).
  3. Install **Docker Desktop** from `https://www.docker.com/products/docker-desktop` (runs PostgreSQL, file storage, and test email locally).
  4. Open PowerShell in `d:\BSF Website` and run:
     ```powershell
     node -v
     npm -v
     git --version
     docker --version
     ```
- **How to Check It Worked:** Every command prints a version number without saying "command not found".

---

# STAGE 1: PROJECT SKELETON & LOCAL SERVICES

### Step 04 — Create the Top-Level Workspace Folders & `.gitignore`
- **Goal:** Create clean, separate folders for the Frontend, Backend, Documentation, and Automation, and tell Git not to save secret `.env` files or huge `node_modules` folders.
- **Depends On:** Step 01, Step 03.
- **Files Touched:** `.gitignore`, `apps/frontend/`, `apps/backend/`, `.github/workflows/`
- **Instructions:**
  1. Create folders `apps/frontend`, `apps/backend`, and `.github/workflows` inside `d:\BSF Website`.
  2. Create a root `.gitignore` file ignoring `node_modules/`, `.env`, `.env.local`, `dist/`, `.next/`, `coverage/`, and `.DS_Store`.
  3. Run `git init` in `d:\BSF Website` if Git is not initialised yet.
- **How to Check It Worked:** Running `Get-ChildItem -Name` shows `apps`, `docs`, `.github`, and `.gitignore`.

---

### Step 05 — Set Up Local Database, File Storage & Test Email (`docker-compose.dev.yml`)
- **Goal:** Create a one-command setup that starts a local PostgreSQL database, a local S3-compatible image storage bucket (RustFS), and a fake inbox (Mailpit) so you can test emails safely without sending real ones.
- **Depends On:** Step 03, Step 04.
- **Files Touched:** `docker-compose.dev.yml`
- **Instructions:**
  1. Create `docker-compose.dev.yml` in `d:\BSF Website` with three services:
     - `postgres` (`postgres:16-alpine`, port `5432`, user `bsf`, password `bsf_dev_pass`, db `bsf_db`).
     - `rustfs` (`rustfs/rustfs:latest`, ports `9000` S3 API and `9001` web console, for local S3-compatible image uploads).
     - `mailpit` (`axllent/mailpit`, ports `1025` SMTP and `8025` web inbox, to preview password reset & enquiry alert emails).
  2. Start them by running: `docker compose -f docker-compose.dev.yml up -d`.
- **How to Check It Worked:** `docker compose -f docker-compose.dev.yml ps` shows all 3 services as `running` / `healthy`, and opening `http://localhost:8025` in your browser shows the Mailpit inbox.

---

### Step 06 — Initialise the Public Frontend App (`apps/frontend`)
- **Goal:** Create the standalone Next.js website project with TypeScript, Tailwind CSS, and shadcn/ui component styling.
- **Depends On:** Step 04 (Independent of Step 05 and Step 07).
- **Files Touched:** `apps/frontend/package.json`, `apps/frontend/tsconfig.json`, `apps/frontend/next.config.ts`, `apps/frontend/src/app/*`
- **Instructions:**
  1. Inside `apps/`, run `npx create-next-app@latest frontend --typescript --tailwind --eslint --app --src-dir --import-alias "@/*"`.
  2. Inside `apps/frontend`, run `npx shadcn@latest init` (choose neutral/slate base).
  3. Install core helper packages: `npm install lucide-react zod react-hook-form @hookform/resolvers`.
  4. Verify `apps/frontend/package.json` has zero database packages (`prisma`, `pg`, etc.).
- **How to Check It Worked:** Run `npm run dev` inside `apps/frontend` and open `http://localhost:3000`. The starter page loads cleanly with no terminal errors.

---

### Step 07 — Initialise the Backend Management App (`apps/backend`)
- **Goal:** Create the standalone NestJS Backend project with TypeScript and Swagger API docs support.
- **Depends On:** Step 04 (Independent of Step 06).
- **Files Touched:** `apps/backend/package.json`, `apps/backend/tsconfig.json`, `apps/backend/src/main.ts`, `apps/backend/src/app.module.ts`
- **Instructions:**
  1. Inside `apps/`, create the NestJS project: `npx @nestjs/cli new backend --package-manager npm --strict`.
  2. Inside `apps/backend`, install core packages:
     - Validation & Docs: `npm install zod @nestjs/swagger swagger-ui-express`
     - Security & Logging: `npm install helmet @nestjs/throttler argon2 cookie-parser nestjs-pino pino-http`
     - Media & Email: `npm install sharp file-type @aws-sdk/client-s3 resend nodemailer`
     - Dev types: `npm install -D @types/cookie-parser @types/nodemailer`
  3. Configure `apps/backend/package.json` to run on port `4000` by default so it never clashes with Frontend port `3000`.
- **How to Check It Worked:** Run `npm run start:dev` inside `apps/backend` and open `http://localhost:4000`. It responds without crashing.

---

### Step 08 — Create `.env.example` Templates & Strict Startup Config Validation
- **Goal:** List every required setting (database link, secret keys, frontend URL) in `.env.example` files and make the apps refuse to start with a clear error message if a required setting is missing.
- **Depends On:** Step 06, Step 07.
- **Files Touched:** `apps/frontend/.env.example`, `apps/frontend/.env.local`, `apps/backend/.env.example`, `apps/backend/.env`, `apps/backend/src/config/env.schema.ts`, `apps/frontend/src/lib/env.ts`
- **Instructions:**
  1. Copy the variable lists from Section 9.2 of [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md) into `apps/frontend/.env.example` and `apps/backend/.env.example` (with safe sample comments, never real passwords).
  2. Create local `.env.local` (frontend) and `.env` (backend) pointing to `localhost:3000`, `localhost:4000`, `postgres://bsf:bsf_dev_pass@localhost:5432/bsf_db`, RustFS (`localhost:9000`), and Mailpit (`localhost:1025`).
  3. Write Zod validators in `env.schema.ts` and `env.ts` that check required variables on boot.
- **How to Check It Worked:** Start the backend after temporarily removing `DATABASE_URL` from `.env`—it prints a clear message naming `DATABASE_URL`. Restore it and the app starts normally.

---

# STAGE 2: DATABASE SCHEMA & STARTER DATA

### Step 09 — Initialise Prisma ORM & Define Database Enums
- **Goal:** Connect Prisma to PostgreSQL and define the allowed status lists (like `DRAFT`, `PUBLISHED`, `ADMISSION`, `NEW`, `RESOLVED`) so invalid statuses can never be saved.
- **Depends On:** Step 05, Step 07, Step 08.
- **Files Touched:** `apps/backend/prisma/schema.prisma`
- **Instructions:**
  1. Inside `apps/backend`, run `npm install prisma@7.10.1 @prisma/client@7.10.1` and `npx --no-install prisma init`.
  2. In `prisma/schema.prisma`, set `provider = "postgresql"` using `DATABASE_URL`.
  3. Add all 7 enums from Section 4.1 of [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md): `ContentStatus`, `EnquiryCategory`, `EnquiryStatus`, `ContactMethod`, `GalleryCategory`, `GalleryMediaType`, and `AnnouncementType`.
- **How to Check It Worked:** Run `npx --no-install prisma validate` inside `apps/backend`. It prints `The schema is valid`.

---

### Step 10 — Add Auth & RBAC Tables to `schema.prisma`
- **Goal:** Add the database tables that store admin accounts, login sessions, password reset links, and role permissions.
- **Depends On:** Step 09.
- **Files Touched:** `apps/backend/prisma/schema.prisma`
- **Instructions:**
  1. Add models: `AdminUser`, `Role`, `Permission`, `RolePermission`, `UserRoleAssignment`, `AuthSession`, and `PasswordResetToken` matching Section 4.3A of `architecturePlan.md`.
  2. Ensure `AdminUser` includes `failedLoginAttempts`, `lockedUntil`, `lastLoginAt`, and `deletedAt`.
  3. Ensure `AuthSession` and `PasswordResetToken` store hashed tokens (`tokenHash`), expiry timestamps, and revocation/used timestamps.
- **How to Check It Worked:** `npx --no-install prisma validate` passes with zero errors.

---

### Step 11 — Add Enquiries & Follow-Ups Tables to `schema.prisma`
- **Goal:** Add tables to store public enquiry submissions and internal staff follow-up notes safely.
- **Depends On:** Step 09, Step 10 (for `AdminUser` link).
- **Files Touched:** `apps/backend/prisma/schema.prisma`
- **Instructions:**
  1. Add `Enquiry` and `EnquiryFollowUp` models matching Section 4.3B of `architecturePlan.md`.
  2. Include `referenceCode` (unique), `consentGiven`, `consentAt`, `retentionExpiresAt`, `assignedToId`, and indexes on `(status, createdAt)` and `(category, status)`.
  3. Note in a schema comment that a SQL `CHECK (consent_given = TRUE)` constraint will be added in the migration file in Step 14.
- **How to Check It Worked:** `npx --no-install prisma validate` passes.

---

### Step 12 — Add CMS & Public Content Tables to `schema.prisma`
- **Goal:** Add the tables for website pages, services, team members, gallery items, testimonials, announcements, blog articles, and FAQs.
- **Depends On:** Step 09, Step 10, Step 13 (Note: reference `MediaAsset` id, so either create Step 13 first or add `MediaAsset` stub first).
- **Files Touched:** `apps/backend/prisma/schema.prisma`
- **Instructions:**
  1. Add `WebsitePage`, `PageSection`, `Service`, `StaffMember`, `GalleryItem`, `Testimonial`, `Announcement`, `BlogArticle`, `FaqCategory`, and `Faq` matching Section 4.3C of `architecturePlan.md`.
  2. Include `consentVerified` on `GalleryItem`, `consentDocumented` on `Testimonial`, `isClinical`/`clinicalReviewed` on `Service`, and `isMedicalTopic`/`medicallyReviewed` on `BlogArticle`.
- **How to Check It Worked:** `npx --no-install prisma validate` passes.

---

### Step 13 — Add Media, Website Settings & Audit Log Tables to `schema.prisma`
- **Goal:** Add the tables for uploaded images, global website settings (address, phone, logo), and the uneditable admin activity log.
- **Depends On:** Step 09, Step 10.
- **Files Touched:** `apps/backend/prisma/schema.prisma`
- **Instructions:**
  1. Add `MediaAsset`, `WebsiteSetting`, and `AuditLog` matching Section 4.3D of `architecturePlan.md`.
  2. Ensure `MediaAsset.altText` is required (`String`, not nullable) so every uploaded image has a description for screen readers.
- **How to Check It Worked:** `npx --no-install prisma validate` passes across the complete `schema.prisma`.

---

### Step 14 — Create Database Migration with Ethical `CHECK` Constraints & Partial Indexes
- **Goal:** Actually build all tables inside PostgreSQL and add extra database-level safety locks that block publishing unconsented photos/testimonials or unreviewed medical claims.
- **Depends On:** Steps 09–13.
- **Files Touched:** `apps/backend/prisma/migrations/.../migration.sql`
- **Instructions:**
  1. Inside `apps/backend`, run `npx --no-install prisma migrate dev --name init_schema --create-only`.
  2. Open the generated `migration.sql` file and append:
     - `ALTER TABLE enquiries ADD CONSTRAINT chk_enquiry_consent CHECK (consent_given = TRUE);`
     - `ALTER TABLE gallery_items ADD CONSTRAINT chk_gallery_consent CHECK (status <> 'PUBLISHED' OR consent_verified = TRUE);`
     - `ALTER TABLE testimonials ADD CONSTRAINT chk_testimonial_consent CHECK (status <> 'PUBLISHED' OR consent_documented = TRUE);`
     - `ALTER TABLE services ADD CONSTRAINT chk_service_clinical CHECK (is_clinical = FALSE OR status <> 'PUBLISHED' OR clinical_reviewed = TRUE);`
     - `ALTER TABLE blog_articles ADD CONSTRAINT chk_blog_medical CHECK (is_medical_topic = FALSE OR status <> 'PUBLISHED' OR medically_reviewed = TRUE);`
     - Partial unique indexes on `slug` / `LOWER(email)` `WHERE deleted_at IS NULL`.
  3. Apply the migration: `npx --no-install prisma migrate dev` and run `npx --no-install prisma generate`.
- **How to Check It Worked:** Run `npm run prisma:studio` inside `apps/backend`, open `http://localhost:51212` (Prisma 7's default port), and verify all 22 application tables exist.

---

### Step 15 — Build the Database Seed Script (`prisma/seed.ts`)
- **Goal:** Populate the database with the 4 Admin Roles, 15 Permissions, your first Super Admin account, and clearly marked `[PLACEHOLDER]` pages/FAQs so the site works right away without fake data.
- **Depends On:** Step 14.
- **Files Touched:** `apps/backend/prisma/seed.ts`, `apps/backend/package.json`
- **Instructions:**
  1. Write `prisma/seed.ts` (idempotent using `upsert` so running it twice never duplicates rows):
     - Insert all 4 roles (`SUPER_ADMIN`, `ADMIN`, `CONTENT_MANAGER`, `ENQUIRY_MANAGER`) and 15 permissions mapped per Section 4.4 of `architecturePlan.md`.
     - Create the initial Super Admin user using `INITIAL_SUPER_ADMIN_EMAIL` and Argon2id-hashed `INITIAL_SUPER_ADMIN_PASSWORD` from `.env`.
     - Insert default `website_settings` (`site_identity`, `contact_info`, `social_links`, `seo_defaults`, `donation_info`, `announcement_banner`) using verified facts from Step 02 or `[PLACEHOLDER]` markers.
     - Insert starter `website_pages` (`home`, `about`, `process`, `donate`, `contact`, `privacy-policy`, `terms`), starter `faq_categories`, and sample draft/placeholder FAQs.
  2. Configure `migrations.seed` in `apps/backend/prisma.config.ts` (and `"prisma:seed": "prisma db seed"` in `apps/backend/package.json`) and run `npm run prisma:seed`.
- **How to Check It Worked:** Open `npm run prisma:studio` (`http://localhost:51212`) and confirm `roles` has 4 rows, `permissions` has 15 rows, and `admin_users` has 1 Super Admin row.

---

# STAGE 3: BACKEND CORE & SECURITY FOUNDATIONS

### Step 16 — Configure Backend Security Headers, CORS Allowlist & PII-Safe Logger
- **Goal:** Protect the backend server with industry-standard security headers, ensure only your Frontend website can call it, and make sure sensitive details (phones, emails, passwords) never appear in server log files.
- **Depends On:** Step 07, Step 08.
- **Files Touched:** `apps/backend/src/main.ts`, `apps/backend/src/app.module.ts`
- **Instructions:**
  1. Configure `helmet()` in `main.ts`.
  2. Configure `app.enableCors({ origin: [env.FRONTEND_ORIGIN], credentials: true })`—never use `origin: '*'`.
  3. Configure `cookieParser()` and `nestjs-pino` logger with `redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.password', 'req.body.phone', 'req.body.email', 'req.body.message']`.
  4. Configure `@nestjs/throttler` global rate limiting.
- **How to Check It Worked:** Start backend and send a test request with `curl -I http://localhost:4000/api/v1/health`—response contains `X-Content-Type-Options: nosniff` and no crashes.

---

### Step 17 — Build Standard API Response Wrapper, Zod Validation & Error Handler
- **Goal:** Make every backend API reply follow one predictable JSON format whether it succeeds or fails, and hide messy technical crash details from users.
- **Depends On:** Step 07 (Independent of Step 16).
- **Files Touched:** `apps/backend/src/common/interceptors/response-envelope.interceptor.ts`, `apps/backend/src/common/filters/global-exception.filter.ts`, `apps/backend/src/common/pipes/zod-validation.pipe.ts`
- **Instructions:**
  1. Create `ResponseEnvelopeInterceptor` wrapping responses into `{ success: true, data, meta? }`.
  2. Create `GlobalExceptionFilter` catching HTTP and Prisma errors (`P2002` unique conflict -> `409`, `P2025` not found -> `404`) and returning `{ success: false, error: { code, message, details? } }`.
  3. Create `ZodValidationPipe` returning `422` with clear field-level messages when input is invalid.
- **How to Check It Worked:** Send an intentionally invalid JSON request or hit an unknown route like `/api/v1/does-not-exist` and verify it returns `{ "success": false, "error": { ... } }`.

---

### Step 18 — Build Health Check Endpoint & Swagger API Documentation
- **Goal:** Create a `/api/v1/health` check that proves the server and database are alive, plus an interactive `/api/docs` webpage listing all API routes.
- **Depends On:** Step 14, Step 16, Step 17.
- **Files Touched:** `apps/backend/src/modules/health/*`, `apps/backend/src/main.ts`
- **Instructions:**
  1. Create `HealthController` (`GET /api/v1/health`) running `SELECT 1` via `PrismaService` and returning `{ status: 'ok', db: 'up', timestamp }`.
  2. Configure `@nestjs/swagger` at `/api/docs` (enabled when `NODE_ENV !== 'production'`).
- **How to Check It Worked:** Open `http://localhost:4000/api/v1/health` (returns `db: "up"`) and `http://localhost:4000/api/docs` (shows Swagger UI).

---

### Step 19 — Build Immutable Audit Logging Service & Interceptor
- **Goal:** Automatically record who logged in, changed an enquiry status, or published/deleted content, with no option to edit or erase the history.
- **Depends On:** Step 13, Step 17.
- **Files Touched:** `apps/backend/src/modules/audit-logs/audit-logs.service.ts`, `apps/backend/src/common/decorators/audit-action.decorator.ts`, `apps/backend/src/common/interceptors/audit-log.interceptor.ts`
- **Instructions:**
  1. Create `AuditLogsService.record(...)` inserting into `audit_logs` (explicitly stripping any passwords/tokens from `metadataJson`).
  2. Create `@AuditAction(actionName, resourceType)` decorator and `AuditLogInterceptor` that automatically logs successful mutations (and sensitive enquiry detail reads).
  3. Expose **no** update or delete methods on `AuditLogsService`.
- **How to Check It Worked:** Call a test decorated endpoint or unit test `AuditLogsService.record()` and verify a new row appears in `audit_logs` in Prisma Studio.

---

### Step 20 — Build Email Notification Adapter & Frontend Cache Revalidation Client
- **Goal:** Create clean helper services so the backend can (a) send password-reset and new-enquiry alert emails, and (b) tell the public website to refresh cached pages immediately when content is published.
- **Depends On:** Step 05, Step 08.
- **Files Touched:** `apps/backend/src/infrastructure/mailer/*` (`mailer.module.ts`, `mailer.service.ts`, `mail-config.service.ts`, `mail-transport.interface.ts`, `resend-mail.provider.ts`, `smtp-mail.provider.ts`), `apps/backend/src/infrastructure/revalidation/revalidation.service.ts`
- **Instructions:**
  1. Build `MailConfigService`, `MailTransportProvider`, `ResendMailProvider` (using the official `resend` HTTPS SDK, logging Resend email IDs cleanly and throwing explicitly on `{ error }`), and `SmtpMailProvider` (preserving Nodemailer for local Mailpit / optional SMTP), selected by `MAIL_PROVIDER` (`resend` | `smtp`) without silently falling back to SMTP when `resend` is selected. Keep `sendPasswordResetEmail(to, resetUrl)` and `sendNewEnquiryAlert(referenceCode, category, visitorReplyTo?)` PII-free and preserving `MAIL_REPLY_TO` fallback.
  2. Create `RevalidationService.revalidateTags(tags: string[])` sending a `POST` request to `REVALIDATE_WEBHOOK_URL` with `x-revalidate-secret`, catching errors gracefully so a temporarily offline frontend never crashes an admin CMS save.
- **How to Check It Worked:** Trigger `sendPasswordResetEmail` in a quick test script and see the email appear in Mailpit at `http://localhost:8025`.

---

# STAGE 4: BACKEND AUTHENTICATION & PERMISSIONS (RBAC)

### Step 21 — Build Admin Login, Logout & Current User Endpoints
- **Goal:** Let authorised staff log in securely with password verification, brute-force lockout protection, and database-tracked sessions.
- **Depends On:** Step 10, Step 15, Step 19.
- **Files Touched:** `apps/backend/src/modules/auth/*`
- **Instructions:**
  1. Build `POST /api/v1/auth/login`:
     - Rate-limit to 5 attempts/minute per IP.
     - Check `isActive` and `lockedUntil`. If `argon2.verify()` fails, increment `failedLoginAttempts`; lock for 15 minutes after 5 failures.
     - On success, reset failure counter, generate a random 32-byte token, save its SHA-256 hash in `auth_sessions`, set `HttpOnly` + `SameSite` + `Secure` cookie (or return token per `DEC-03`), and log `AUTH_LOGIN_SUCCESS`.
  2. Build `POST /api/v1/auth/logout` (sets `revokedAt = NOW()`, clears cookie, logs `AUTH_LOGOUT`).
  3. Build `GET /api/v1/auth/me` (returns user info, role names, and array of permission codes).
- **How to Check It Worked:** Using Swagger UI (`/api/docs`) or `curl`, log in with the seeded Super Admin credentials, call `/auth/me` (returns `200`), then call `/auth/logout` and verify `/auth/me` now returns `401`.

---

### Step 22 — Build Forgot Password, Reset Password & Session Refresh Endpoints
- **Goal:** Allow an admin who forgot their password to safely reset it via email and automatically sign out all old sessions.
- **Depends On:** Step 20, Step 21.
- **Files Touched:** `apps/backend/src/modules/auth/*`
- **Instructions:**
  1. Build `POST /api/v1/auth/forgot-password` (rate-limited; always returns generic `200` message whether email exists or not; creates 20-minute single-use token in `password_reset_tokens` and emails link via `MailerService`).
  2. Build `POST /api/v1/auth/reset-password` (validates token hash, checks not expired/used, updates Argon2id hash, marks token `usedAt`, revokes all active `auth_sessions` for that user, logs `AUTH_PASSWORD_RESET`).
  3. Build `POST /api/v1/auth/refresh` (extends active session or rotates refresh token).
- **How to Check It Worked:** Call `/forgot-password` for the seeded Super Admin, copy the reset token from Mailpit (`http://localhost:8025`), call `/reset-password`, and confirm login works with the new password.

---

### Step 23 — Build Auth Guard, CSRF Guard & Server-Side RBAC Permissions Guard
- **Goal:** Create reusable security locks that protect every `/api/v1/admin/*` route so a user without the right role gets blocked with `403 Forbidden`.
- **Depends On:** Step 21.
- **Files Touched:** `apps/backend/src/common/guards/auth.guard.ts`, `apps/backend/src/common/guards/csrf.guard.ts`, `apps/backend/src/common/guards/rbac.guard.ts`, `apps/backend/src/common/decorators/require-permissions.decorator.ts`
- **Instructions:**
  1. Create `AuthGuard` validating active `auth_sessions` and loading the user's permissions from `user_role_assignments` -> `role_permissions`.
  2. Create `CsrfGuard` (for cookie-auth mode) verifying `Origin`/`Referer` and double-submit CSRF header on non-GET requests.
  3. Create `@RequirePermissions(...codes)` and `RbacPermissionsGuard` returning `403` unless user has the required permission(s).
- **How to Check It Worked:** Decorate a test route with `@RequirePermissions('users:manage')`, call it while logged in as an `ENQUIRY_MANAGER`, and verify it returns `403 Forbidden`.

---

### Step 24 — Build Super Admin User, Role & Audit Log Endpoints
- **Goal:** Allow the Super Admin to create staff admin accounts, assign roles, deactivate accounts, and inspect the audit trail.
- **Depends On:** Step 19, Step 23.
- **Files Touched:** `apps/backend/src/modules/users-rbac/*`, `apps/backend/src/modules/audit-logs/audit-logs.controller.ts`
- **Instructions:**
  1. Create `/api/v1/admin/users` (`GET`, `POST`, `PATCH /:id`, `PATCH /:id/roles`, `DELETE /:id` soft-deactivate) protected by `@RequirePermissions('users:manage')` / `'roles:manage'`. Prevent a Super Admin from accidentally deactivating themselves.
  2. Create `GET /api/v1/admin/roles` returning roles and permissions.
  3. Create `GET /api/v1/admin/audit-logs` (paginated, filterable by `actorId`, `action`, `resourceType`, date range) protected by `@RequirePermissions('audit:read')`.
- **How to Check It Worked:** Log in as Super Admin, create a test `CONTENT_MANAGER` user via Swagger, and verify `audit_logs` records the user creation.

---

# STAGE 5: BACKEND BUSINESS MODULES (APIs)

*(Steps 25–35 can be built in any order or in parallel once Stage 4 is complete.)*

### Step 25 — Build Media Upload & Object Storage Pipeline (`/api/v1/admin/media`)
- **Goal:** Let admins upload images safely—checking real file contents, shrinking oversized images to fast WebP format, stripping hidden camera/GPS data, requiring `alt_text`, and storing them in Object Storage.
- **Depends On:** Step 05, Step 13, Step 23.
- **Files Touched:** `apps/backend/src/infrastructure/storage/object-storage.service.ts`, `apps/backend/src/modules/media/*`
- **Instructions:**
  1. Build `ObjectStorageService` wrapping `@aws-sdk/client-s3` (works with RustFS locally and Cloudflare R2 / Supabase S3 in production).
  2. Build `POST /api/v1/admin/media` (`@RequirePermissions('media:upload')`):
     - Enforce max `5 MB` file size and require `altText` + `category`.
     - Verify real MIME type via `file-type` (`image/jpeg`, `image/png`, `image/webp` only).
     - Process with `sharp` (auto-rotate, strip EXIF metadata, resize max width `1920px`, output optimised WebP/JPEG).
     - Upload to bucket, save record in `media_assets`, and audit-log.
  3. Build `GET /api/v1/admin/media`, `PATCH /api/v1/admin/media/:id`, and `DELETE /api/v1/admin/media/:id` (`media:delete` — block delete if still referenced by published items).
- **How to Check It Worked:** Upload a `.jpg` image via Swagger, verify it converts/uploads to RustFS (`http://localhost:9001`), and verify uploading a `.txt` renamed to `.jpg` is rejected with `400`/`422`.

---

### Step 26 — Build Website Settings API (`/api/v1/settings/public` & `/api/v1/admin/settings`)
- **Goal:** Provide endpoints to read and update global foundation settings (name, address, phone, WhatsApp, social links, SEO defaults, announcement banner).
- **Depends On:** Step 15, Step 20, Step 23.
- **Files Touched:** `apps/backend/src/modules/settings/*`
- **Instructions:**
  1. Build `GET /api/v1/settings/public` returning public settings keys cleanly.
  2. Build `GET /api/v1/admin/settings` and `PATCH /api/v1/admin/settings/:key` (`@RequirePermissions('settings:manage')`) validated by per-key Zod schemas (matching Section 4.3D of `architecturePlan.md`), calling `RevalidationService.revalidateTags(['settings'])` on save.
- **How to Check It Worked:** Call `GET /api/v1/settings/public`—returns seeded settings; update `contact_info` as Admin and confirm the update persists.

---

### Step 27 — Build Public Enquiry Submission API (`POST /api/v1/enquiries`)
- **Goal:** Safely receive admission, counselling, general, and donation enquiries from visitors without exposing them publicly or storing spam.
- **Depends On:** Step 11, Step 17, Step 20.
- **Files Touched:** `apps/backend/src/modules/enquiries/public-enquiries.controller.ts`, `apps/backend/src/modules/enquiries/enquiries.service.ts`, `apps/backend/src/modules/enquiries/dto/*`
- **Instructions:**
  1. Validate payload (`enquirerName`, `relationship`, `phone`, optional `email`, `preferredContactMethod`, `category`, `message`, `consentGiven === true`, `website` honeypot).
  2. Apply strict rate limit (`5 requests / 10 mins / IP`). Reject if `website` honeypot is filled.
  3. Generate unique `referenceCode` (`BSF-YYYY-NNNNNN`), save to `enquiries` with `consentAt = NOW()` and default `retentionExpiresAt`, send internal alert email via `MailerService`, and return `{ referenceCode, submittedAt, message }` (`201`).
- **How to Check It Worked:** Submit valid JSON to `POST /api/v1/enquiries` -> returns `201` with `BSF-2026-...`, row exists in PostgreSQL, and Mailpit receives an alert email. Submitting with `consentGiven: false` returns `422`.

---

### Step 28 — Build Admin Enquiry Management & CSV Export API (`/api/v1/admin/enquiries`)
- **Goal:** Let authorised Enquiry Managers search, filter, assign, update statuses, write follow-up notes, and export enquiries.
- **Depends On:** Step 23, Step 27.
- **Files Touched:** `apps/backend/src/modules/enquiries/admin-enquiries.controller.ts`
- **Instructions:**
  1. `GET /api/v1/admin/enquiries` (`enquiry:read`): paginated search (`enquirerName`, `phone`, `referenceCode`) and filters (`status`, `category`, `assignedTo`, `fromDate`, `toDate`).
  2. `GET /api/v1/admin/enquiries/:id` (`enquiry:read`): returns details + `followUps` timeline (audit-logged).
  3. `PATCH /api/v1/admin/enquiries/:id` (`enquiry:update`): updates `status` or `assignedToId` (audit-logged).
  4. `POST /api/v1/admin/enquiries/:id/follow-ups` (`enquiry:update`): appends follow-up note and optionally transitions status inside a Prisma transaction.
  5. `GET /api/v1/admin/enquiries/export` (`enquiry:export`): streams CSV with formula-injection escaping (`'`, `=`, `+`, `-` prefix protection) and audit log.
- **How to Check It Worked:** Log in as `ENQUIRY_MANAGER`, update an enquiry status from `NEW` to `CONTACTED` with a follow-up note, and confirm `CONTENT_MANAGER` gets `403` on the same route.

---

### Step 29 — Build Pages, Sections & Safe Preview Token API
- **Goal:** Serve editable page sections (Homepage, About, Process, Donate, Contact, Policies) and allow CMS editors to preview unpublished drafts safely.
- **Depends On:** Step 12, Step 20, Step 23.
- **Files Touched:** `apps/backend/src/modules/pages/*`
- **Instructions:**
  1. `GET /api/v1/pages/:slug` (Public): returns only `PUBLISHED` page + visible ordered `page_sections`.
  2. `GET/PATCH /api/v1/admin/pages/:slug`, `PATCH /api/v1/admin/pages/:slug/sections/:sectionKey`, and `POST .../publish` (`content:*` permissions), triggering `RevalidationService`.
  3. `POST /api/v1/admin/preview-token` (`content:read_draft`): signs a 5-minute HMAC-SHA256 token for `{ entityType, slug }`; `GET /api/v1/pages/:slug/preview?token=...` verifies token and returns `DRAFT` content.
- **How to Check It Worked:** Edit a `page_section` as `DRAFT`, confirm `GET /api/v1/pages/about` still shows the old published version, while `/preview` with a valid token shows the draft.

---

### Step 30 — Build Rehabilitation Services API (`/api/v1/services`)
- **Goal:** Serve and manage rehabilitation programmes while ensuring clinical services cannot be published without clinical review confirmation.
- **Depends On:** Step 12, Step 20, Step 23.
- **Files Touched:** `apps/backend/src/modules/services/*`
- **Instructions:**
  1. Public endpoints: `GET /api/v1/services` and `GET /api/v1/services/:slug` (`PUBLISHED` & `deletedAt IS NULL`).
  2. Admin CRUD + `publish`/`unpublish` endpoints (`content:*`): enforce `if (isClinical && !clinicalReviewed) throw BadRequest` before setting `PUBLISHED`. Trigger `RevalidationService.revalidateTags(['services'])`.
- **How to Check It Worked:** Create a service with `isClinical: true, clinicalReviewed: false` and try publishing it—API rejects with `400/422`; mark `clinicalReviewed: true` and publishing succeeds.

---

### Step 31 — Build Staff Management API (`/api/v1/staff`)
- **Goal:** Serve and manage team profiles with a verification flag for qualifications.
- **Depends On:** Step 12, Step 20, Step 23.
- **Files Touched:** `apps/backend/src/modules/staff/*`
- **Instructions:**
  1. Public endpoint: `GET /api/v1/staff` (`PUBLISHED`, ordered by `displayOrder`, hiding unverified `qualifications` unless `qualificationsVerified === true`).
  2. Admin CRUD + reorder + publish endpoints (`@RequirePermissions('staff:manage')`) triggering `RevalidationService.revalidateTags(['staff'])`.
- **How to Check It Worked:** Create a staff profile with `qualificationsVerified: false` and confirm public `GET /api/v1/staff` omits qualifications until verified.

---

### Step 32 — Build Gallery & Testimonials APIs (Consent-Gated)
- **Goal:** Serve and manage photos/videos and testimonials, strictly blocking publication unless informed consent is documented.
- **Depends On:** Step 12, Step 20, Step 23, Step 25.
- **Files Touched:** `apps/backend/src/modules/gallery/*`, `apps/backend/src/modules/testimonials/*`
- **Instructions:**
  1. Public endpoints: `GET /api/v1/gallery` (filterable by `category`, requires `status = 'PUBLISHED' AND consentVerified = true`) and `GET /api/v1/testimonials` (requires `status = 'PUBLISHED' AND consentDocumented = true`).
  2. Admin CRUD + publish endpoints (`content:*`) enforcing consent flags in service code + audit logging + revalidation.
- **How to Check It Worked:** Attempt to publish a gallery item or testimonial with `consentVerified: false`—blocked with `400/422`.

---

### Step 33 — Build Announcements & Blog Awareness APIs
- **Goal:** Serve and manage news/notices and educational recovery articles (enforcing medical review for medical blog topics).
- **Depends On:** Step 12, Step 20, Step 23.
- **Files Touched:** `apps/backend/src/modules/announcements/*`, `apps/backend/src/modules/blog/*`
- **Instructions:**
  1. Public paginated endpoints: `GET /api/v1/announcements` (`/:slug`), `GET /api/v1/blog` (`/:slug`, filter by `topic` & `search`).
  2. Admin CRUD + publish/unpublish (`content:*`): sanitise rich text/markdown safely, enforce `medicallyReviewed === true` when `isMedicalTopic === true` on publish, trigger revalidation.
- **How to Check It Worked:** Create a blog article with `isMedicalTopic: true, medicallyReviewed: false` -> publish blocked; set `medicallyReviewed: true` -> publishes and appears on `GET /api/v1/blog`.

---

### Step 34 — Build FAQs & FAQ Categories API
- **Goal:** Serve and manage categorised frequently asked questions.
- **Depends On:** Step 12, Step 20, Step 23.
- **Files Touched:** `apps/backend/src/modules/faqs/*`
- **Instructions:**
  1. Public endpoint: `GET /api/v1/faqs` returning ordered categories with their ordered `PUBLISHED` FAQs.
  2. Admin CRUD for `/api/v1/admin/faq-categories` and `/api/v1/admin/faqs` (`content:*`), triggering `RevalidationService.revalidateTags(['faqs'])`.
- **How to Check It Worked:** Add a published FAQ under a seeded category and verify `GET /api/v1/faqs` returns it nested inside that category.

---

### Step 35 — Build Real-Time Admin Dashboard Metrics API
- **Goal:** Power the Admin Dashboard with real numbers computed straight from PostgreSQL (never fake or hardcoded numbers).
- **Depends On:** Steps 28–34.
- **Files Touched:** `apps/backend/src/modules/dashboard/*`
- **Instructions:**
  1. Build `GET /api/v1/admin/dashboard` (`@RequirePermissions('dashboard:read')`).
  2. Scope returned sections to user permissions:
     - If user has `enquiry:read`: `totalEnquiries`, `newEnquiries`, `pendingEnquiries`, `countsByCategory` (`ADMISSION`, `DONATION`, etc.).
     - If user has `content:read_draft`: `publishedVsDraftCounts` across pages, services, announcements, blog, FAQs.
     - If user has `audit:read`: `recentAdminActions` (latest 10 audit log entries).
- **How to Check It Worked:** Submit 1 enquiry in Step 27 and call `/api/v1/admin/dashboard`—`newEnquiries` increases by exactly 1.

---

# STAGE 6: BACKEND ADMIN PANEL UI (`/admin`)

*(Can be built with React + Vite + Tailwind + shadcn/ui bundled into `apps/backend/admin-ui` and served at `/admin`—or as Next.js `/admin` pages if Option B was chosen in Step 01.)*

### Step 36 — Build Admin Panel Shell, Auth Context & Login / Password Reset Screens
- **Goal:** Create the visual Admin workspace with a clean sidebar, session check (`/auth/me`), login screen, and forgot/reset password screens.
- **Depends On:** Step 21, Step 22.
- **Files Touched:** `apps/backend/src/admin-ui/*`
- **Instructions:**
  1. Set up React + TypeScript + Tailwind + shadcn/ui inside `admin-ui/` with a typed API fetch client (`credentials: 'include'`).
  2. Build `/admin/login`, `/admin/forgot-password`, and `/admin/reset-password` pages.
  3. Build protected `AdminLayout` sidebar showing only navigation links permitted by `/auth/me` permissions (and responsive drawer for tablet/mobile).
- **How to Check It Worked:** Visit `http://localhost:4000/admin` while logged out -> redirects to `/admin/login`; log in -> enters `/admin/dashboard` with role-filtered menu.

---

### Step 37 — Build Admin Dashboard Screen
- **Goal:** Display live operational counters and quick-action links for staff upon login.
- **Depends On:** Step 35, Step 36.
- **Files Touched:** `apps/backend/src/admin-ui/pages/DashboardPage.tsx`
- **Instructions:**
  1. Fetch `GET /api/v1/admin/dashboard`.
  2. Render metric cards (New Enquiries, Pending Enquiries, Admission Enquiries, Donation Enquiries, Published Content) and Recent Actions table only for permitted sections.
- **How to Check It Worked:** Dashboard cards match exact database counts in Prisma Studio.

---

### Step 38 — Build Admin Enquiry List, Detail, Follow-Up & Export Screens
- **Goal:** Give staff an easy-to-use inbox to review enquiries, change statuses, write follow-up notes, and export CSVs.
- **Depends On:** Step 28, Step 36.
- **Files Touched:** `apps/backend/src/admin-ui/pages/EnquiriesListPage.tsx`, `EnquiryDetailPage.tsx`
- **Instructions:**
  1. Build searchable, filterable enquiries table (`status` badge, `category`, date, assigned staff, pagination) usable on mobile & desktop.
  2. Build Enquiry Detail page with status dropdown (`NEW` -> `CONTACTED` -> `FOLLOW_UP_REQUIRED` -> `IN_PROGRESS` -> `RESOLVED` -> `CLOSED`), assignee picker, and follow-up note timeline form.
  3. Add permission-gated **Export CSV** button calling `/api/v1/admin/enquiries/export`.
- **How to Check It Worked:** Open a test enquiry in the UI, add a follow-up note, change status to `IN_PROGRESS`, reload page, and confirm changes persist.

---

### Step 39 — Build Admin Media Library Screen
- **Goal:** Let staff upload, preview, search, and tag images with mandatory `alt_text` and consent checkboxes, and adjust saved focal position and zoom so public crops keep the intended subject in frame.
- **Depends On:** Step 25, Step 36.
- **Files Touched:** `apps/backend/src/admin-ui/pages/MediaLibraryPage.tsx`, `components/MediaPickerModal.tsx`
- **Instructions:**
  1. Build drag-and-drop upload modal requiring `alt_text` and category before upload button enables.
  2. Build grid preview with copy-URL / select-media modal (`MediaPickerModal`) reusable by Services, Staff, Gallery, Blog, and Settings editors.
  3. Provide a focus editor with a draggable preview, horizontal/vertical position controls, zoom, reset, and save-and-select; persist `focusX`, `focusY`, and `zoom` on `MediaAsset` and apply them to public image surfaces.
- **How to Check It Worked:** Upload or select an image via `/admin/media`, adjust its focus and zoom, save it, and verify those values persist and the intended subject stays in frame on the public page.

---

### Step 40 — Build Admin CMS Screens for Pages, Services & Staff
- **Goal:** Give editors intuitive forms to edit page sections, preview drafts on the real frontend, manage services, and manage team profiles.
- **Depends On:** Step 29, Step 30, Step 31, Step 36, Step 39.
- **Files Touched:** `apps/backend/src/admin-ui/pages/PagesEditorPage.tsx`, `ServicesAdminPage.tsx`, `StaffAdminPage.tsx`
- **Instructions:**
  1. Build Page & Section editor with **Save Draft**, **Preview** (calls `/preview-token` and opens frontend preview in new tab), and **Publish** buttons.
  2. Build Services CRUD table/form showing clear warning if `isClinical` is checked without `clinicalReviewed`.
  3. Build Staff CRUD table/form with photo picker and `qualificationsVerified` toggle.
- **How to Check It Worked:** Edit a service summary in the Admin UI and publish it; verify its status switches to `PUBLISHED`.

---

### Step 41 — Build Admin CMS Screens for Gallery, Testimonials, Announcements, Blog & FAQs
- **Goal:** Provide clean admin editors for the remaining public content modules with consent and review guardrails built into the UI.
- **Depends On:** Step 32, Step 33, Step 34, Step 36, Step 39.
- **Files Touched:** `apps/backend/src/admin-ui/pages/GalleryAdminPage.tsx`, `TestimonialsAdminPage.tsx`, `AnnouncementsAdminPage.tsx`, `BlogAdminPage.tsx`, `FaqsAdminPage.tsx`
- **Instructions:**
  1. Disable the **Publish** button with a helpful explanation message on Gallery/Testimonials unless the consent verification checkbox is ticked, and on Medical Blog posts unless `medicallyReviewed` is ticked.
  2. Include category management and ordering controls on FAQs.
- **How to Check It Worked:** Create one draft item in each module, tick required consent/review boxes, and publish successfully.

---

### Step 42 — Build Admin Settings, User/Role Management & Audit Log Viewer Screens
- **Goal:** Let Admins update global foundation contacts/settings and let Super Admins manage staff accounts and inspect audit logs.
- **Depends On:** Step 24, Step 26, Step 36, Step 39.
- **Files Touched:** `apps/backend/src/admin-ui/pages/SettingsPage.tsx`, `UsersPage.tsx`, `AuditLogsPage.tsx`
- **Instructions:**
  1. Build tabbed Website Settings form (`Identity & Logo`, `Bolpur Contact & Map`, `Social Links`, `SEO Defaults`, `Donation Display`, `Announcement Banner`).
  2. Build Users & Roles screen (visible only to `SUPER_ADMIN`).
  3. Build read-only Audit Log table with filters by actor, action, and date.
- **How to Check It Worked:** Update the announcement banner in `/admin/settings` and verify it is saved and recorded in `/admin/audit-logs`.

---

# STAGE 7: PUBLIC FRONTEND WEBSITE (`apps/frontend`)

*(Steps 43–45 set up shared Frontend foundations; Steps 46–53 can then be built independently in any order!)*

### Step 43 — Build Frontend Design System, Calm Theme & Global Layout
- **Goal:** Create the visual look and feel (calm sage/teal colours, readable fonts, mobile-first header, footer, skip-to-content link, and global announcement banner).
- **Depends On:** Step 06.
- **Files Touched:** `apps/frontend/src/app/layout.tsx`, `apps/frontend/src/app/globals.css`, `apps/frontend/src/components/layout/*`
- **Instructions:**
  1. Configure `Plus Jakarta Sans` / `Inter` via `next/font/google`, calm sage/teal & warm off-white CSS variables with >= 4.5:1 text contrast, and `prefers-reduced-motion` support in `globals.css`.
  2. Configure `next.config.ts` `images.remotePatterns` for your Object Storage domain.
  3. Build `SkipLink`, `SiteHeader` (desktop nav + accessible mobile drawer + prominent `Enquire Now` CTA), `AnnouncementBanner`, and `SiteFooter` (reading public settings with safe fallback).
- **How to Check It Worked:** Open `http://localhost:3000` on desktop (`1440px`) and mobile (`375px` in browser DevTools)—header menu opens smoothly via keyboard (`Tab`/`Enter`/`Escape`) with no horizontal overflow.

---

### Step 44 — Build Typed Frontend API Client, Graceful Fallbacks & SEO Helpers
- **Goal:** Create a single clean helper file that fetches data from the Backend API safely and shows a helpful fallback message (instead of crashing) if the Backend is temporarily offline.
- **Depends On:** Step 08, Step 43.
- **Files Touched:** `apps/frontend/src/lib/api-client.ts`, `apps/frontend/src/lib/seo.ts`, `apps/frontend/src/types/api.ts`, `apps/frontend/src/app/error.tsx`, `apps/frontend/src/app/not-found.tsx`
- **Instructions:**
  1. Create `apiFetch<T>(path, { tags, revalidate })` using `API_BASE_URL` with timeout handling (`AbortController`) and typed responses.
  2. Create `seo.ts` helpers to build Next.js `Metadata` (title, description, canonical, Open Graph) and JSON-LD (`Organization` / `LocalBusiness` only using verified `contact_info`).
  3. Build friendly `error.tsx` and `not-found.tsx` pages.
- **How to Check It Worked:** Temporarily stop the backend and load a page—frontend renders a calm fallback state with contact options instead of an unhandled server crash.

---

### Step 45 — Build On-Demand Cache Revalidation & Draft Preview API Routes
- **Goal:** Allow the frontend to refresh pages immediately when an admin hits Publish, and allow admins with a preview link to inspect Draft pages safely.
- **Depends On:** Step 44 (works with Step 29).
- **Files Touched:** `apps/frontend/src/app/api/revalidate/route.ts`, `apps/frontend/src/app/api/preview/route.ts`, `apps/frontend/src/app/api/exit-preview/route.ts`
- **Instructions:**
  1. `POST /api/revalidate`: check `x-revalidate-secret === env.REVALIDATE_SECRET`, call Next.js `revalidateTag()` for each tag sent by backend.
  2. `GET /api/preview?token=...`: verify HMAC signature or forward to backend preview endpoint, enable Next.js `draftMode().enable()`, and redirect to target page with a visible **"Draft Preview Mode — Exit"** banner.
- **How to Check It Worked:** Publish a change in Admin UI -> verify public page updates on next reload without restarting the frontend server.

---

### Step 46 — Build the Homepage (`/`)
- **Goal:** Create an inviting, clear homepage introducing Bolpur Shanti Foundation and guiding visitors to services, process, or enquiries.
- **Depends On:** Step 43, Step 44.
- **Files Touched:** `apps/frontend/src/app/page.tsx`, `apps/frontend/src/components/sections/*`
- **Instructions:**
  1. Build all 14 sections from Section 6.1 of `problemStatement.txt` pulling from `/api/v1/pages/home`, `/services`, `/testimonials`, `/announcements`, and `/settings/public`:
     - Navbar, Hero, Foundation Intro, Mission & Vision, Rehabilitation Services Overview, Why Choose Us, Recovery & Awareness Info, Facilities & Infrastructure, Activities & Programmes, Consent-Verified Testimonials (hide section cleanly if 0 published), Latest Announcements, Contact Summary, Call-to-Action, Footer.
- **How to Check It Worked:** Visit `http://localhost:3000`—all sections render cleanly with zero fabricated claims and responsive layout on mobile and desktop.

---

### Step 47 — Build About Us (`/about`) & Rehabilitation Process (`/process`) Pages
- **Goal:** Explain the foundation's history since 2018, values, and the 8-step rehabilitation journey with the mandatory medical assessment disclaimer.
- **Depends On:** Step 43, Step 44.
- **Files Touched:** `apps/frontend/src/app/about/page.tsx`, `apps/frontend/src/app/process/page.tsx`
- **Instructions:**
  1. Build `/about` displaying foundation history since 2018, vision, mission, core values, objectives, and management overview from `/api/v1/pages/about`.
  2. Build `/process` rendering the 8 numbered stages (`Initial enquiry` through `Discharge planning & follow-up`) plus a clearly styled **Informational Disclaimer** stating it does not substitute for an individual medical assessment.
- **How to Check It Worked:** Both `/about` and `/process` load with proper `<h1>` headings, metadata, and visible disclaimer.

---

### Step 48 — Build Rehabilitation Services Pages (`/services` & `/services/[slug]`)
- **Goal:** Let visitors browse verified rehabilitation programmes and read full programme details.
- **Depends On:** Step 43, Step 44.
- **Files Touched:** `apps/frontend/src/app/services/page.tsx`, `apps/frontend/src/app/services/[slug]/page.tsx`
- **Instructions:**
  1. Build `/services` grid fetching `GET /api/v1/services` with links to detail pages and an enquiry CTA.
  2. Build `/services/[slug]` fetching `GET /api/v1/services/:slug` (calling `notFound()` if `404`).
- **How to Check It Worked:** Clicking any service card opens its `/services/[slug]` detail page; visiting an unknown slug shows the friendly 404 page.

---

### Step 49 — Build Admission Enquiry (`/enquire`) & Contact Us (`/contact`) Pages
- **Goal:** Give visitors and families simple, private, accessible forms to contact the foundation, plus direct telephone, WhatsApp, and Bolpur map links.
- **Depends On:** Step 27 (for live submit), Step 43, Step 44.
- **Files Touched:** `apps/frontend/src/app/enquire/page.tsx`, `apps/frontend/src/app/contact/page.tsx`, `apps/frontend/src/components/forms/EnquiryForm.tsx`
- **Instructions:**
  1. Build reusable `EnquiryForm` with React Hook Form + Zod:
     - Fields: `enquirerName`, `relationship`, `phone`, `email` (optional), `preferredContactMethod`, `category`, `message`, mandatory `consentGiven` checkbox linking to `/privacy-policy`, and hidden `website` honeypot field.
     - Explicitly note above the form: *"Please do not share sensitive medical records or ID numbers here."*
     - Submit via `POST {NEXT_PUBLIC_API_URL}/api/v1/enquiries`; show confirmed `referenceCode` only after a `201` response.
  2. Build `/contact` showing verified Bolpur address, office phone link (`tel:`), official email (`mailto:`), WhatsApp link (`https://wa.me/...`), office hours, Google Maps embed/link, and the contact form.
- **How to Check It Worked:** Submit the form on `/enquire` with consent checked -> shows `BSF-2026-...` confirmation and appears in `/admin/enquiries`.

---

### Step 50 — Build Our Team (`/team`) & Gallery (`/gallery`) Pages
- **Goal:** Showcase authorised team members and consent-approved foundation photos/events with category filtering.
- **Depends On:** Step 43, Step 44.
- **Files Touched:** `apps/frontend/src/app/team/page.tsx`, `apps/frontend/src/app/gallery/page.tsx`
- **Instructions:**
  1. Build `/team` fetching `GET /api/v1/staff`—render verified qualifications only when present, and use accessible `alt` text on photos.
  2. Build `/gallery` fetching `GET /api/v1/gallery` with accessible category filter tabs (`All`, `Activities`, `Awareness`, `Events`, `Celebrations`, `Infrastructure`) and keyboard-accessible lightbox modal.
- **How to Check It Worked:** Gallery filters work via mouse and keyboard (`Enter`/`Space`), and `Escape` closes the image lightbox cleanly.

---

### Step 51 — Build Announcements (`/announcements`) & Blog Awareness (`/blog`) Pages
- **Goal:** Share foundation news/events and educational addiction-recovery articles with topic filtering and medical-review badges.
- **Depends On:** Step 43, Step 44.
- **Files Touched:** `apps/frontend/src/app/announcements/page.tsx`, `apps/frontend/src/app/announcements/[slug]/page.tsx`, `apps/frontend/src/app/blog/page.tsx`, `apps/frontend/src/app/blog/[slug]/page.tsx`
- **Instructions:**
  1. Build paginated `/announcements` and `/announcements/[slug]` detail views.
  2. Build `/blog` with topic filter & search, and `/blog/[slug]` sanitising rendered article HTML and displaying a `"Professionally Reviewed"` note when `medicallyReviewed === true`.
- **How to Check It Worked:** Published announcements and blog posts render cleanly with shareable URLs and proper page titles.

---

### Step 52 — Build Donation (`/donate`), FAQs (`/faq`), Privacy Policy & Terms Pages
- **Goal:** Provide authorised support/donation enquiry info (without an unverified payment gateway), searchable FAQs, and legal/privacy disclosures.
- **Depends On:** Step 43, Step 44, Step 49 (reuses `EnquiryForm`).
- **Files Touched:** `apps/frontend/src/app/donate/page.tsx`, `apps/frontend/src/app/faq/page.tsx`, `apps/frontend/src/app/privacy-policy/page.tsx`, `apps/frontend/src/app/terms/page.tsx`
- **Instructions:**
  1. Build `/donate` rendering verified support details from `website_settings.donation_info` (hiding bank info automatically if `bankDetailsAuthorized === false`) plus `EnquiryForm` pre-selected to `DONATION`.
  2. Build `/faq` with accessible accordion components grouped by category and client-side keyword search.
  3. Build `/privacy-policy` (covering enquiry consent, minimal data, retention, and contact for deletion) and `/terms`.
- **How to Check It Worked:** FAQs expand/collapse via keyboard, and `/donate` shows no unauthorised bank details when disabled in settings.

---

### Step 53 — Add Dynamic `sitemap.ts`, `robots.ts` & Verify SEO Metadata
- **Goal:** Help Google and Bing discover all published public pages automatically while keeping `/api` and `/preview` out of search results.
- **Depends On:** Steps 46–52.
- **Files Touched:** `apps/frontend/src/app/sitemap.ts`, `apps/frontend/src/app/robots.ts`
- **Instructions:**
  1. Build `sitemap.ts` fetching published slugs from `/services`, `/announcements`, and `/blog` combined with static routes (`/`, `/about`, `/process`, `/enquire`, `/team`, `/gallery`, `/donate`, `/contact`, `/faq`).
  2. Build `robots.ts` allowing `/` and disallowing `/api/`.
- **How to Check It Worked:** Open `http://localhost:3000/sitemap.xml` and `http://localhost:3000/robots.txt`—both return valid XML/text.

---

# STAGE 8: TESTING, ACCESSIBILITY & SECURITY QA

> **Note on Step 42B:** [Step 42B](#step-42b--internal-admin-portal-admissions-and-patient-finance--implemented) is implemented inside `apps/backend` with its own unit/integration/regression tests alongside Steps 54–56.

### Step 54 — Write Backend Unit & Supertest RBAC/Consent Integration Tests
- **Goal:** Automatically test every security lock, role permission, enquiry rule, and consent guardrail in the backend.
- **Depends On:** Stage 4, Stage 5.
- **Files Touched:** `apps/backend/test/unit/*.spec.ts`, `apps/backend/test/integration/*.e2e-spec.ts`
- **Instructions:**
  1. Run unit tests for validators, RBAC resolver, CSV formula escaping, and password lockout logic.
  2. Write Supertest integration tests against a dedicated test PostgreSQL DB verifying:
     - Unauthenticated requests to `/api/v1/admin/*` return `401`.
     - Wrong-role requests (e.g., `CONTENT_MANAGER` calling `/admin/enquiries`) return `403`.
     - Publishing unconsented gallery items/testimonials or unreviewed clinical services fails (`400`/`422`).
     - Public enquiry `POST` enforces consent, rejects honeypot spam, and rate-limits.
- **How to Check It Worked:** Run `npm test` and `npm run test:e2e` inside `apps/backend`—100% of test cases pass.

---

### Step 55 — Write Frontend Unit & Playwright End-to-End Tests
- **Goal:** Simulate a real person using a browser to navigate the website, submit an enquiry, and publish content from the Admin Panel.
- **Depends On:** Stage 6, Stage 7.
- **Files Touched:** `apps/frontend/tests/unit/*.test.ts`, `apps/frontend/tests/e2e/*.spec.ts`
- **Instructions:**
  1. Install Playwright (`npm init playwright@latest` inside `apps/frontend`).
  2. Write E2E tests covering:
     - Public visitor browses `/`, `/services`, `/process`, submits `/enquire`, and sees `BSF-...` confirmation.
     - Admin logs in at `/admin/login`, verifies new enquiry appears in `/admin/enquiries`, updates status, and adds a follow-up note.
     - Admin publishes an announcement and confirms it appears on `/announcements`.
- **How to Check It Worked:** Run `npx playwright test` inside `apps/frontend`—all browser journeys pass on desktop and mobile viewports.

---

### Step 56 — Run Automated Accessibility (WCAG 2.2 AA) & Performance Audits
- **Goal:** Verify the website is usable with keyboards and screen readers and loads fast on mobile connections.
- **Depends On:** Step 55.
- **Files Touched:** `apps/frontend/tests/e2e/accessibility.spec.ts`
- **Instructions:**
  1. Install `@axe-core/playwright` and run automated WCAG 2.2 AA scans across `/`, `/about`, `/services`, `/process`, `/enquire`, `/contact`, `/faq`.
  2. Run Lighthouse (in Chrome DevTools or CLI) on production build (`npm run build && npm run start`) checking Core Web Vitals (`LCP <= 2.5s`, `CLS <= 0.1`, Accessibility >= 95, SEO >= 95).
- **How to Check It Worked:** Zero critical/serious Axe accessibility violations and strong Lighthouse scores across tested routes.

---

# STAGE 9: CI/CD, DEPLOYMENT & PRODUCTION GO-LIVE

> **Note on Step 42B:** [Step 42B](#step-42b--internal-admin-portal-admissions-and-patient-finance--implemented) is already implemented inside `apps/backend` using additive database tables (`patient_admissions`, `patient_financial_transactions`) and deploys cleanly alongside `apps/backend` in Phase 1 (Vercel + Railway) and Phase 2 (Hostinger KVM 1 VPS) without touching `apps/frontend`.

> **ISOLATED DEPLOYMENT SPECIFICATION:** All detailed, step-by-step deployment instructions have been isolated into the living document **[deploymentPlan.md](file:///d:/BSF%20Website/docs/deploymentPlan.md)**, structured into two gated phases:
> 1. **Phase 1 — Pre-Production:** Frontend on **Vercel** + Backend/Admin UI/PostgreSQL on **Railway** (ending in stakeholder verification & sign-off).
> 2. **Phase 2 — Production:** Full production rollout on **Hostinger KVM 1 Virtual Private Server (VPS)** after Phase 1 sign-off.

### Step 57 — Create Independent CI Workflows for Frontend & Backend
- **Goal:** Automatically check code quality and run tests whenever code changes in either `apps/frontend` or `apps/backend`, without forcing the other app to rebuild.
- **Depends On:** Step 54, Step 55.
- **Files Touched:** `.github/workflows/frontend-ci.yml`, `.github/workflows/backend-ci.yml`
- **Instructions:**
  1. Create `frontend-ci.yml` triggered only on `paths: ['apps/frontend/**']` (runs lint, typecheck, unit tests, `next build`).
  2. Create `backend-ci.yml` triggered only on `paths: ['apps/backend/**']` (starts Postgres service, runs Prisma validate, lint, typecheck, unit + integration tests, build).
- **How to Check It Worked:** Push a test commit modifying a file in `apps/frontend`—only `frontend-ci.yml` runs and turns green.

---

### Steps 58–61 — Execute the Two-Phase Deployment Plan (`docs/deploymentPlan.md`)
- **Goal:** Safely launch and verify the platform in Pre-Production first, obtain stakeholder sign-off, and then deploy to Production on Hostinger KVM 1 VPS.
- **Depends On:** Step 57 and Stage 8 verification.
- **Files Touched:** [deploymentPlan.md](file:///d:/BSF%20Website/docs/deploymentPlan.md), [context.md](file:///d:/BSF%20Website/docs/context.md)
- **Milestones (follow full instructions in [deploymentPlan.md](file:///d:/BSF%20Website/docs/deploymentPlan.md)):**
  - **Step 58 (Pre-Prod Infra):** Provision Pre-Production Object Storage (`bsf-preprod-media` + private `bsf-preprod-invoices` in `ap-northeast-1`), **Resend HTTPS Email API** (`MAIL_PROVIDER=resend` + `RESEND_API_KEY` + `onboarding@resend.dev`), and an isolated **Pre-Production** Free Managed PostgreSQL project (`bsf-preprod` on Supabase Free Tier **`ap-northeast-1`** via IPv4 Session Pooler `:5432`, or Prisma Postgres `ap-southeast-1` — no credit card required; `deploymentPlan.md` §4.2–§4.3).
  - **Step 59 (Pre-Prod Backend):** Deploy `apps/backend` (API + Admin UI) to **Railway** connected to the separate Phase 1 Managed PostgreSQL (`DATABASE_URL` + optional `DIRECT_URL`), run `prisma migrate deploy` and one-time `prisma db seed`, and rotate Super Admin credentials (`deploymentPlan.md` §4.3).
  - **Step 60 (Pre-Prod Frontend + Sign-Off):** Deploy `apps/frontend` to **Vercel**, cross-link CORS/revalidation URLs, complete the Phase 1 Verification Checklist, and record Stakeholder Sign-Off (`deploymentPlan.md` §4.4–§4.5).
  - **Step 61 (Production VPS Go-Live & Handover):** Provision & harden **Hostinger KVM 1 (Paris, France; 1 vCPU / 4 GB RAM / 50 GB NVMe; Mumbai/Asia regions unavailable in hPanel)** for the apps only (sequential builds, single-vCPU PM2 fork mode, loopback `API_BASE_URL=http://127.0.0.1:4000`), provision **Supabase `bsf-prod` (`eu-west-3` Paris)** and a **new Backblaze B2 EU Central (`eu-central-003`) account**, configure **Cloudflare Free (`Option A2`)** + `bolpurshantifoundation.in` (Orange-cloud public w/ Origin CA 15-yr cert, Grey-cloud `admin.*` w/ Let's Encrypt) + Resend root apex (`eu-west-1` send, `MAIL_REPLY_TO` monitored inbox), replace `[PLACEHOLDER]` copy (`INF-01`–`INF-05`), verify backup/archive/rollback drills, and update [context.md](file:///d:/BSF%20Website/docs/context.md) (`deploymentPlan.md` §5).

---

### Step 62 — Free-Cost Database Keepalive Polling (Implemented — Pending Live `BACKEND_HEALTH_URL` Config)
- **Goal:** Prevent free-tier managed PostgreSQL instances (e.g. Supabase 7-day inactivity pause) from sleeping when Next.js cache absorbs public website reads, at **\$0/month** and minimal compute usage.
- **Depends On:** Step 18 (`HealthController`), Step 59 (`apps/backend` deployed for live workflow target).
- **Implemented Files:**
  - `apps/backend/src/modules/health/health.controller.ts` (`@Header('Cache-Control', 'no-store, no-cache, must-revalidate')` so CDN/proxy caches never short-circuit the `SELECT 1` probe)
  - `apps/backend/src/config/env.schema.ts` & `apps/backend/.env.example` (optional `DB_KEEPALIVE_INTERVAL_MINUTES`, `0` disabled by default)
  - `apps/backend/src/infrastructure/prisma/db-keepalive.service.ts` & `prisma.module.ts` (optional in-process `OnModuleInit`/`OnModuleDestroy` timer when `DB_KEEPALIVE_INTERVAL_MINUTES > 0`)
  - `.github/workflows/db-keepalive.yml` (scheduled every 12h `0 2,14 * * *` UTC + `workflow_dispatch`, calling `curl -fsS --retry 3 --retry-delay 5 --max-time 20 "$HEALTH_URL"` via GitHub `BACKEND_HEALTH_URL`)
  - `apps/backend/test/unit/db-keepalive.spec.ts` (unit tests for `HealthController` & `DbKeepaliveService`)
- **Design Notes:**
  1. External HTTP polling every 6–12 hours (~10 GitHub Actions minutes/month on private repos, unlimited on public repos; or \$0 via `cron-job.org` / UptimeRobot Free) wakes and verifies both the backend and PostgreSQL (`SELECT 1`) with zero DB write/WAL growth.
  2. Avoid 1–5 minute continuous DB polling if using Neon Free Tier (where continuous queries exhaust monthly compute-hour limits); 12-hour polling keeps Supabase Free Tier permanently active.
- **How to Check It Works:** Set `BACKEND_HEALTH_URL` in GitHub Repository Secrets/Variables after Phase 1 backend deploy, trigger `.github/workflows/db-keepalive.yml` via `workflow_dispatch`, and confirm `200 OK` (`{ "status": "ok", "db": "up" }`) with `Cache-Control: no-store`.

---

### Step 63 — Free-Cost, No-Credit-Card Encrypted Database Backup & Restore Service (Implemented — Pending Live B2 Secrets & Test Run)
- **Goal:** Provide automated, PII-safe, encrypted PostgreSQL backups and tested restore tooling on **100% free, no-credit-card infrastructure** (GitHub Actions running `pg_dump` against the separate Asia Managed PostgreSQL DB -> private **Backblaze B2** bucket `10 GB` always-free, no credit card required; with private Supabase Storage `1 GB` free or GitHub Actions artifacts `500 MB` free as zero-card alternatives), keeping zero backup CPU/RAM load on the Hostinger KVM 1 VPS while protecting CMS, enquiries, and Step 42B `patient_admissions` / `patient_financial_transactions` records.
- **Depends On:** Step 25 (S3 SDK setup), Step 58–61 (for live cloud secrets).
- **Implemented Files:**
  - `apps/backend/src/config/backup-env.ts` & `apps/backend/.env.example` (Zod validation for `BACKUP_DATABASE_URL` / `DIRECT_URL` / `DATABASE_URL`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_*`, `BACKUP_RETENTION_*`, `PG_DUMP_BIN`, `PG_RESTORE_BIN`)
  - `apps/backend/src/infrastructure/backup/backup-crypto.util.ts` (streaming AES-256-GCM encryption/decryption with magic header `BSFBKP01`, random 12-byte IV, trailing 16-byte auth tag, and SHA-256 digest via `stream.pipeline`)
  - `apps/backend/src/infrastructure/backup/backup-retention.util.ts` (current GFS selector: 14 daily / 4 weekly / 3 monthly + preserve newest; `Phase G` `#8` updates to `5` daily + `1` monthly = `6` max)
  - `apps/backend/src/infrastructure/backup/backup-storage.service.ts` (`@aws-sdk/client-s3` adapter strictly scoped to private `BACKUP_S3_BUCKET` — zero public-read policy)
  - `apps/backend/src/infrastructure/backup/backup.service.ts` (`pg_dump --format=custom --no-owner --no-acl`, credential-redacted spawn, `.dump.enc` + `.meta.json` upload, GFS pruning, SHA-256 + auth-tag verified `pg_restore` with `--confirm-target=<db_name>` guard)
  - `apps/backend/src/scripts/db-backup.ts`, `db-restore.ts`, `db-backups-list.ts` + `apps/backend/package.json` scripts (`db:backup`, `db:restore`, `db:backups:list`)
  - `apps/backend/test/unit/backup-crypto-retention.spec.ts` (unit tests for AES-256-GCM roundtrip, tamper/wrong-key rejection, GFS retention, and restore safety guards)
  - `.github/workflows/db-backup.yml` & `.github/workflows/db-restore-drill.yml`
- **Security & Single-vCPU / Low-Overhead Safeguards:**
  - Zero unencrypted `.sql`/`.dump` files leave the host or enter object storage.
  - Streaming cipher/decipher prevents V8 heap spikes on `1 vCPU / 4 GB RAM` VPS.
  - Destructive `db:restore` remains CLI/CI-only (no public or web-exposed restore endpoint).
- **How to Check It Works:** Run `npm run db:backup`, inspect `.dump.enc` + `.meta.json` in the private Backblaze B2 bucket, and run `.github/workflows/db-restore-drill.yml` to verify decryption, `pg_restore`, and `prisma migrate status` pass cleanly.

---

### Step 64 — Financial Statement Generation, Background Worker Queue & Automated Guardian Email Delivery (Milestones 1–10 Implemented & Unit-Verified; Milestones 11–12 Pending Rollout)

> **Full Architecture & Discovery Pack:** All 12 specification documents live in [`docs/financial-automation/`](file:///d:/BSF%20Website/docs/financial-automation/discovery-report.md) (`discovery-report.md`, `architecture.md`, `database-design.md`, `financial-calculation-rules.md`, `pdf-generation.md`, `background-worker.md`, `github-actions-setup.md`, `email-delivery.md`, `security-and-privacy.md`, `testing-report.md`, `deployment-runbook.md`, `troubleshooting.md`). **Milestones 1–10 are IMPLEMENTED, BUILT & UNIT-VERIFIED (`31/31` backend unit suites / `177` tests + `7/7` frontend unit suites / `24` tests + `oxlint` `0` warnings/errors on `244` files); Milestone 11 Pre-Prod rollout is next.**

- **Goal:** Build a reliable, idempotent, auditable monthly/manual/discharge financial statement pipeline matching Stitch template `SF-REP-04` (`docs/ui-mocks/admin/stitch_patient_expense_report_template/code.html`) with **Playwright HTML-to-PDF executing strictly off-VPS inside GitHub Actions (`CONCURRENCY=1`, public repo unlimited minutes, strict zero-PII logs)**, **Option A Wallet math + all 6 transaction types (`BigInt` paise in IST)**, **private Supabase S3 archive storage (`bsf-preprod-invoices` in `ap-northeast-1` / `bsf-prod-invoices`) accessed via `60–300s` presigned URLs**, **unstored instant HTML Preview/Print for ad-hoc Finance periods**, **PostgreSQL `FOR UPDATE SKIP LOCKED` job queues**, **Admin-verified guardian emails + exclusion controls**, and **1st-of-month IST workflows (`10:30 AM` & `12:00 PM IST`)** using the existing **Resend** integration (`RESEND_DAILY_SEND_LIMIT=90` rollover + direct `< 5 MB` PDF attachments).
- **12-Milestone Incremental Execution Roadmap (`Phase 13`):**
  1. **Milestone 1 (`COMPLETE`):** Repository discovery & gap analysis -> [`discovery-report.md`](file:///d:/BSF%20Website/docs/financial-automation/discovery-report.md).
  2. **Milestone 2 (`COMPLETE — DEC-07 Approved`):** Architecture, accounting formula (`Option A` + 6 types), Admin-only verification, Resend `90/day` + direct PDF attachment, hybrid archival, and `ap-northeast-1` Pre-Prod decisions locked -> [`architecture.md`](file:///d:/BSF%20Website/docs/financial-automation/architecture.md), [`financial-calculation-rules.md`](file:///d:/BSF%20Website/docs/financial-automation/financial-calculation-rules.md).
  3. **Milestone 3 (`COMPLETE — Squashed in 20261222000000_init_schema`):** Additive Prisma 7 schema (`schema.prisma`), versioned SQL consolidated into `20261222000000_init_schema`, 10 colon-style RBAC permissions in `seed.ts`, transaction types (`[BILL, PAYMENT, ADVANCE, ADJUSTMENT, REFUND]` in current DTO create per `f0f0861`, with legacy `EXPENSE` retained in enum/calculators), atomic `guardianEmailVerified` reset in `AdmissionsService`, PII redaction updates, and `milestone3-schema-finance-dto.spec.ts`.
  4. **Milestone 4 (`COMPLETE`):** Decimal-safe `BigInt` paise calculator (`financial-statement-calculator.util.ts` + float-free `parseInrToPaise` in `finance-summary.util.ts`), IST period bounds (`statement-period.util.ts`), bundled offline `Inter` WOFF2 subsets (with `₹` `U+20B9`), `SF-REP-04` HTML compiler (`statement-template.util.ts` w/ Favicon logo, conditional admission photo, Invoice Signatory (Authority) signature block with designation on its own line below the name and above `Authorised by`, `Current Total Expenses` & `REFUNDED` totals without redundant `Breakdown` or `Opening Balance`), sequential off-VPS `PlaywrightPdfRendererService` (`CONCURRENCY=1`, SSRF/XSS lock, SHA-256), and `financial-statement-pdf.spec.ts`.
  5. **Milestone 5 (`COMPLETE`):** Standalone NestJS worker CLI (`apps/backend/src/workers/`: `WorkerModule` w/ `@nestjs/common` runtime imports, `worker-main.ts`, `worker-env.ts`, `WorkerPrismaService`, `InvoiceBatchProcessor` supporting `reissueExisting` versioning, `StatementJobProcessor`, `ReconciliationProcessor`) + PostgreSQL `FOR UPDATE SKIP LOCKED` job queue, lock expiry recovery, `UPLOADING` `HeadObject` checksum recovery, exponential backoff retries, zero-PII stdout logs (plus clean JSON line parsing in workflows), and `worker-queue-processor.spec.ts` / `financial-worker-queue.e2e-spec.ts`.
  6. **Milestone 6 (`COMPLETE`):** Private Supabase S3 `ObjectStorageService` & `SupabaseStatementArtifactStorage` (`invoice-s3.util.ts`, `@aws-sdk/s3-request-presigner`, strict `bsf-*-invoices` isolation from public media buckets, `<PATIENT_NAME>_<PATIENT_ID>_<YYYY-MM>_v<VERSION>.pdf` private archive keys, `HeadObject` SHA-256 verification, `UPLOADING -> READY` recovery, `[60, 300]s` presigned download URLs, patient photo S3 `GetObject` base64 hydration, and `invoice-storage-adapter.spec.ts` / `invoice-storage.e2e-spec.ts`.
  7. **Milestone 7 (`COMPLETE`):** Guardian email verification & opt-out endpoints (`AdmissionsController`), attachment-capable `MailerModule` (`ResendMailProvider` / `SmtpMailProvider` w/ Guardian-addressed greetings), fail-closed `evaluateBatchJobsEligibility`, `EmailCampaignProcessor` (supporting fresh re-sends on existing recipients + **Send Again** overrides), `EmailDeliveryProcessor` (`RESEND_DAILY_SEND_LIMIT=90` next-UTC-day deferral), `FinanceEmailController`, signature-verified `ResendWebhookController` (`rawBody: true`, Svix HMAC-SHA256), audited manual resends, and `guardian-email-delivery.spec.ts` / `email-delivery-pipeline.e2e-spec.ts`.
  8. **Milestone 8 (`COMPLETE`):** 4 GitHub Actions workflows (`.github/workflows/financial-statement-scheduler.yml` at `10:30 AM IST` on 1st of month / `0 5 1 * *` w/ `reissue_existing` + `billing_month` inputs, `financial-statement-worker.yml` w/ Playwright cache, `financial-email-scheduler.yml` at `12:00 PM IST` on 1st of month / `30 6 1 * *`, `financial-email-worker.yml`), `email-reconcile` worker CLI subcommand, shared `statement-queue.util.ts`, server-side `GithubActionsDispatchService`, `FinanceStatementsController` (paginated ledger + issued statement delete), `FinanceEmailController` (campaign & batch delete + unambiguous labels), `AdmissionsController` discharge settlement trigger, and `github-actions-dispatch.spec.ts` / `financial-statements-dispatch.e2e-spec.ts`.
  9. **Milestone 9 (`COMPLETE`):** Admin UI & public UX integration: Finance navigation (`FinanceSubNav`, `StatementHtmlPreviewModal`, 5 active create types + legacy `EXPENSE` support + ad-hoc SF-REP-04 preview in `PatientFinancePage`, `FinanceStatementsPage` w/ presigned downloads & 5-per-page paginated/deletable ledger, `InvoiceBatchesPage` w/ non-`COMPLETED` delete, 5-latest `COMPLETED` window & Batch Details modal, `EmailCampaignsPage` w/ unambiguous batch labels + `[Latest]` badges + `Send Again`, `EmailDeliveryLogsPage`, `StatementSettingsPage`, and Invoice Signatory (Authority) fields in `SettingsPage` (**Name of Authority**, **Designation**, **Signature of the Authority**; designation appears directly below the name on invoices), cross-UI `Guardian Email Unverified` badges, `PasswordInput` eye toggles on Login/Users/Reset), plus public frontend responsive UI polish (`SiteHeader`, `/donate`, `EnquiryForm`, `AnnouncementBanner`) and cross-platform Git LF normalization (`.gitattributes` + `.editorconfig`).
  10. **Milestone 10 (`COMPLETE` — Unit-Verified; Synthetic E2E Matrix Authored):** Added [`milestone10-edge-cases.spec.ts`](file:///d:/BSF%20Website/apps/backend/test/unit/milestone10-edge-cases.spec.ts) and [`financial-automation-12-scenarios.e2e-spec.ts`](file:///d:/BSF%20Website/apps/backend/test/integration/financial-automation-12-scenarios.e2e-spec.ts), updated [`testing-report.md`](file:///d:/BSF%20Website/docs/financial-automation/testing-report.md), and verified `oxlint` (`0` warnings/errors across `244` files), `tsc --noEmit`, `nest build`, `admin-ui` Vite build, backend unit tests (`31/31` files, `177/177` passed), and frontend unit tests (`7/7` files, `24/24` passed).
  11. **Milestone 11 (`IN PROGRESS — Pre-Prod Active`):** Pre-Production deployment (`bsf-preprod-invoices`, `bsf-db-backups-preprod`, `preprod` GitHub Environment, `20261222000000_init_schema`, synthetic smoke verification).
  12. **Milestone 12 (`APPROVAL GATED`):** Production deployment preparation & runbook verification (`docs/financial-automation/deployment-runbook.md` + `docs/deploymentPlan.md`).

---

# EXPANSION ROADMAP: PHASES A–L (ARCHITECTURE SYNC, DATA LIFECYCLE, OPTIMISATION & MONITORING)

> **Execution Status (`PHASES B–J IMPLEMENTED & LOCALLY VERIFIED — PHASE K IN PROGRESS`):** `Phases A–J` code, schema (`20261223000000_phase_b_finance_profile_and_archive_schema`), Admin UI, frontend banner, and GitHub Actions workflows are implemented and verified locally (`36/36` backend unit files / `196` tests, `26/26` backend E2E files / `111` tests, `7/7` frontend unit files / `24` tests, `oxlint`, `tsc`, and production builds). Pre-Production `DRY_RUN=true` rollout (`Phase K`) and VPS Production sign-off (`Phase L`) remain pending. **VPS public media migration stays DEFERRED (`DEC-08`).**

### Phase A — Architecture and Data-Model Decisions *(COMPLETE — Locked `2026-12-22`)*
- **Status:** Complete (`DEC-08`, `DEC-09`, `#1–#11`).
- **Confirmed Contracts:** Keep `patientMobileNumber` + `guardianPhoneNumber` (`#11`, Emergency Contact retired); keep sibling `monthly-statement.pdf` & `discharge-settlement.pdf` (`#1`); Approach A Zstd `.sql.zst` (`#2`) + dedicated `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (`#3`) + paired encrypted JSON sidecar (`#4`); move patient photos to private `STORAGE_INVOICE_BUCKET` `patient-photos/` (`#5`); export & encrypt settled ledgers to B2 before 3-month DB cleanup (`#6`); validate new dates & flag legacy anomalies `NEEDS_REVIEW` (`#7`); keep `5 daily + 1 monthly` backups (`#8`); use `500 MB` / `1000 MB` configurable limits (`#9`); permit `SUPER_ADMIN` & `ADMIN` (`finance:read` / assignable permission) for `Outstanding Dues` email (`#10`).

### Phase B — Additive Database Changes (Expand-and-Contract) *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phase A (`#1–#11`).
- **Files Touched:** `apps/backend/prisma/schema.prisma`, `apps/backend/prisma/migrations/20261223000000_phase_b_finance_profile_and_archive_schema/migration.sql`, `apps/backend/prisma/seed.ts` (`33` permissions including `admission:archive:read`, `admission:archive:restore`).
- **Tasks:**
  1. Introduce `patient_finance_profiles` (`patientAccountId`, `patientId`, `patientName`, mirrored `admissionStatus`, `admissionDate`, `dischargeDate`, `guardianName`, verified guardian email/phone, `lastSettledCutoffAt`) and `admission_episodes` / `patient_archive_index` tables via additive expand migrations (preserving `patient_financial_transactions` & `patient_statements`).
  2. Backfill `patient_finance_profiles` from existing `patient_admissions`, then re-point FKs (`patient_financial_transactions`, `patient_statements`, `email_delivery_jobs`) away from active `patient_admissions(patient_name)` so active admission archival/deletion never hits `ON DELETE RESTRICT`.
  3. Add `StatementArtifactStatus.PURGED` and `system_storage_alert_states` table. *(Note: no phone column rename needed per `#11`.)*
- **Rollback:** Expand migrations remain forward/backward compatible with previous backend release; restore pre-migration encrypted B2 snapshot if needed.

### Phase C — Outstanding Dues Report & Export/Label Consistency *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phase B (`patient_finance_profiles` & existing `guardianPhoneNumber` retained per `#11`).
- **Files Touched:**
  - *Backend:* `apps/backend/src/modules/finance/finance.controller.ts`, `finance.service.ts`, `apps/backend/src/modules/admissions/admission-export.util.ts`.
  - *Admin UI:* `apps/backend/admin-ui/src/pages/finance/PatientFinanceOverviewPage.tsx`, `PatientFinancePage.tsx`.
  - *Tests:* `patient-discharge-overview.spec.ts`, `step42b-admissions-finance.spec.ts`, `admissions-finance.e2e-spec.ts`.
- **Tasks:** Refined `/admin/finance/overview` into strict **`Outstanding Dues`** (`outstandingAmount > 0` using `finance-summary.util.ts` paise math, zero double-counting, independent of active admission row via `PatientFinanceProfile`, active + discharged counts, patient drilldown, empty/error states, displaying `guardianPhoneNumber` cleanly); retained `SUPER_ADMIN` & `ADMIN` (`finance:read` or assignable permission per `#10`) authorisation on `POST /admin/finance/overview/email-super-admin` with live DB-computed `due > 0` HTML table formatting, duplicate-send cooldown, and audit logging.

### Phase D — Announcement Banner Redesign & Image/PDF Optimisation *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phase A (`#5`).
- **Files Touched:** `apps/frontend/src/components/layout/AnnouncementBanner.tsx`, `apps/frontend/tests/e2e/announcement-banner.spec.ts`, `apps/backend/src/modules/admissions/admissions.service.ts`, `admissions.controller.ts`, `apps/backend/src/scripts/migrate-patient-photos.ts`, `apps/backend/src/modules/finance/playwright-pdf-renderer.service.ts`, `apps/backend/test/`.
- **Tasks:**
  1. Redesigned `AnnouncementBanner.tsx` as a responsive image-backed banner with translucent background imagery, adjustable opacity, a designed colour treatment when no image is set, and content-driven mobile sizing.
  2. Separated patient photos into private `STORAGE_INVOICE_BUCKET` (`patient-photos/`), added RBAC `GET /api/v1/admin/admissions/:patientName/photo` proxy + `npm run migrate:patient-photos` backfill script (`#5`).
  3. Extended `PlaywrightPdfRendererService` pipeline (`Temp PDF -> qpdf non-rasterised optimisation -> PDF structural validation -> final SHA-256 & byte size -> S3 upload -> HeadObject verify -> READY`) strictly off-VPS with `/tmp` cleanup.

### Phase E — Invoice Storage Lifecycle (`3-Calendar-Month` Purge & 1 PDF/Patient/Month) *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phase B (`PURGED` enum), Phase A (`#1`).
- **Files Touched:** `apps/backend/src/infrastructure/storage/invoice-s3.util.ts`, `apps/backend/src/workers/`, `apps/backend/src/modules/finance/`, `.github/workflows/invoice-retention-purge.yml`.
- **Tasks:** Adopted `invoices/<env>/<YYYY>/<MM>/<PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf` (plus coexistence rule `#1` for `discharge-settlement.pdf`) with backwards-compatible reads for existing S3 keys; implemented post-verify single-version pruning (`Upload New -> Verify -> Mark Old PURGED -> Delete Old`); built monthly `DRY_RUN=true`-default retention workflow (`npm run worker:invoice-retention-purge`) purging objects with `generatedAt` older than 3 calendar months (IST) via Supabase Storage API while keeping DB audit snapshots (`PURGED` UI badge, disabled download URL).

### Phase F — Daily Supabase DB & Storage Monitoring *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phase B (`system_storage_alert_states`), Phase A (`#9`).
- **Files Touched:** `apps/backend/src/workers/storage-usage-monitor.processor.ts`, `.github/workflows/storage-usage-monitor.yml`.
- **Tasks:** Scheduled at **`37 2 * * *`** (`08:07 AM IST`) + `workflow_dispatch`; measures `pg_database_size(current_database())` (`DATABASE_STORAGE_LIMIT_MB=500`, `70/80/90%`) and read-only deduplicated Supabase Storage totals by category (`Public Media`, `Patient Photographs`, `Invoices`, `Other Documents`, `Total`; `OBJECT_STORAGE_LIMIT_MB=1000`, `60/70/80%`); emails `SUPER_ADMIN` via Resend; persists alert severity & cooldown (`STORAGE_MONITOR_COOLDOWN_HOURS=24`) + recovery state in PostgreSQL; fails loudly on DB/S3 errors.

### Phase G — Backup Retention Update (5 Daily + 1 Monthly Snapshot) *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phase A (`#8`).
- **Files Touched:** `.github/workflows/db-backup.yml`, `apps/backend/src/infrastructure/backup/backup-retention.util.ts`, `backup.service.ts`, `test/unit/backup-crypto-retention.spec.ts`.
- **Tasks:** Set `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1`; verified `selectBackupsToPrune` retains max `5` newest verified daily backups plus `1` monthly snapshot (`<= 6` objects max) and deletes paired `.meta.json` objects; hardened `db:restore -- --latest` to verify manifest completeness before selecting newest candidate while retaining `--key` emergency fallback.

### Phase H — Automatic Patient Admission Archiving (Private Backblaze B2) *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phases B (`patient_finance_profiles` FK decoupling + `patient_archive_index`), A (`#2`, `#3`, `#7`).
- **Files Touched:** `apps/backend/src/modules/admissions/`, `apps/backend/src/workers/admission-archive-reconcile.processor.ts`, `apps/backend/admin-ui/src/pages/admissions/`, `.github/workflows/admission-archive-reconcile.yml`.
- **Tasks:** Implemented **Discharged confirmation modal** in UI -> validated discharge rules & `Asia/Kolkata` date checks (`#7` + `NEEDS_REVIEW`) -> settled finance/discharge statement & synced `PatientFinanceProfile` -> generated patient-scoped `.sql.zst.enc` + encrypted JSON sidecar -> uploaded to `bsf-patient-admission-archive-preprod` / `-prod` (`ADMISSION_ARCHIVE_S3_*`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY`) -> verified checksum & `patient_archive_index` (`ARCHIVED`) -> deleted active `patient_admissions` row **only after verification** -> added weekly `admission-archive-reconcile.yml` (`0 22 * * 6`).

### Phase I — Read-Only Admission Archive Viewer, Episode History, Finance Merge & Verified Restore *(UPDATED `2026-12-23`)*
- **Depends On:** Phase H.
- **Files Touched:** `apps/backend/prisma/schema.prisma`, `apps/backend/prisma/migrations/20261226000000_archive_operations_and_name_ws_guard/`, `apps/backend/src/modules/admissions/`, `apps/backend/src/modules/users-rbac/`, `apps/backend/admin-ui/src/pages/admissions/`, `apps/backend/admin-ui/src/pages/audit-logs/`, `navigation.ts`.
- **Tasks:**
  - **One archive record per episode (`§3.1`):** `patient_archive_index` keyed strictly by `episode_id` (never overwriting prior episode archives).
  - **Explicit restore choice & manual readmission date (`§3.2–§3.3`):** Radio selection starting unselected; confirmation modal displays Name, Patient ID, Episode, Original Admission Date, Previous Discharge Date, Archive Date, and Restore Type; `readmissionDate` manual picker (historical allowed, future rejected, `>= previousDischargeDate` IST); allergy confirmation & fresh `currentMedications` (previous medications preserved historically in `medicationRecords`).
  - **Whitespace + case-insensitive name uniqueness (`§3.4`):** Functional unique index collapsing repeated internal whitespace across active admissions & finance profiles.
  - **SQL ↔ Sidecar cross-validation (`§14`):** Verify identity & episode parity across SQL, JSON sidecar, and DB index before any write.
  - **Finance restoration merge & verified B2 cleanup (`§8`, Option 5B `2026-12-26`):** Idempotently retrieve & merge all matching encrypted `finance-archives/` ledgers with live PostgreSQL rows by immutable `id`, verify every valid merged transaction ID exists in live PostgreSQL post-commit, and then permanently delete & verify `finance-ledger.json.enc` (queuing failures into `orphanedB2Keys` / `CLEANUP_PENDING` for reconcile retry). Added strict **Restore → Edit → Re-archive** lock returning `409 Conflict` on finance create/update/delete and episode date changes for archived patients (plus read-only amber banner & hidden controls in `PatientFinancePage.tsx`).
  - **5-attempt retry schedule (`§11`):** `0`, `1m`, `5m`, `15m`, `30m` across recoverable upload, restore, and B2 deletion failures; `FAILED` state preserved after 5 attempts with orphan key tracking.
  - **Archive & Restore Operation History (`§12`):** Dedicated `admission_archive_operations` table, `/api/v1/admin/admissions/archive-operations` APIs, and **Archive & Restore Operation History** menu item (`/admissions/archive-history`) with search, filters, date range, pagination & detail view.
  - **Admin Portal Defect Fixes (`§15`):** Last active `SUPER_ADMIN` global lockout guard in `users-rbac.service.ts`; missing admission/archive/finance resource types in `AuditLogsPage.tsx`; clear read-only viewer error mapping & audit logging for `RESTORED` archives.
  - **Viewable & Editable Admission Episodes (`2026-12-23` — Migration `20261227000000_admission_episode_history_details`):** Extended `admission_episodes` with typed summary columns, `is_historical`, `source`, and `clinical_snapshot_json`; added `admission-episodes.util.ts`, `admission-episodes.service.ts`, `dto/admission-episodes.dto.ts`, and `/api/v1/admin/admissions/episodes*` + `/patients/:patientId/episodes*` routes (declared before `:patientName`); wired automatic syncing on admission create/update, archive creation, and readmission/exact restore (including post-trigger summary sync on new readmission episode); added `EpisodeEditorModal.tsx`, `PatientEpisodesPanel.tsx` (embedded in `AdmissionsPage.tsx` & `AdmissionArchivesPage.tsx`), and `AdmissionEpisodesPage.tsx` (`/admin/admissions/episodes` with **Sync All History & Archives**); added unit (`admission-episodes.spec.ts`) and E2E (`admission-episodes.e2e-spec.ts`) tests.
  - **GitHub Actions Workflow Audit & Fixes (`2026-12-23`):** Fixed `invoice-retention-purge.yml` scheduled dry-run bug (now executes on schedule by default, paused via `vars.INVOICE_RETENTION_DRY_RUN=true`); added missing `BSF_SUPABASE_S3_*` invoice credentials + full B2 check to `finance-retention-cleanup.yml`; passed `BSF_ACTIVE_TARGET_ENVIRONMENT` (+ bucket vars on reconcile) to `admission-archive-reconcile.yml` & `storage-usage-monitor.yml`; added `vars.BSF_MAIL_FROM` fallback in `financial-email-worker.yml`; replaced unquoted scheduler flags with bash arrays + `YYYY-MM` validation in `financial-email-scheduler.yml` & `financial-statement-scheduler.yml`; added `permissions: contents: read` to `db-keepalive.yml`.
  - **Public Website Background Visibility Fix (`2026-12-23`):** Lightened custom backdrop scrim in `SiteBackgroundLayer.tsx`, added `priority` preload and `failedUrl` reset, replaced default-art flash in `LayoutShellFallback` (`layout.tsx`), softened homepage section overlays (`HomeHeroAndIntro`, `HomeServicesAndApproach`, `HomeFacilitiesAndCommunity`, `HomeContactAndCta`), raised `backgroundOpacity` max from `35%` to `60%` and expanded its minimum from `5%` to `0%` (`settings.schemas.ts`, `SettingsPage.tsx`, `SiteBackgroundLayer.tsx`), and mirrored the scrim in the Admin Settings Live Readability Preview.

### Phase J — Post-Discharge Financial Retention & Cleanup *(COMPLETE — Implemented `2026-12-22`)*
- **Depends On:** Phases B, E, H (`#6`).
- **Files Touched:** `apps/backend/src/workers/finance-retention-cleanup.util.ts`, `apps/backend/src/workers/invoice-retention-purge.util.ts`, `apps/backend/src/workers/worker-main.ts`, `.github/workflows/finance-retention-cleanup.yml`.
- **Tasks:** Monthly GHA (`45 21 2 * *`, `DRY_RUN=true` default, strict environment verification) targeting `admissionStatus = Discharged`, `dischargeDate < 3 calendar months ago (IST)`, and **zero pending dues** (`advanceInr > 0` permitted): exports & encrypts each eligible patient's ledger to `finance-archives/<env>/<YYYY>/<MM>/<PATIENT_NAME>_<PATIENT_ID>/finance-ledger.json.enc` in private B2 **first**, automatically clears remaining/in-flight statement PDFs from private object storage, cleans PostgreSQL ledger rows & cascading jobs transactionally while preserving `patient_finance_profiles` & immutable `audit_logs`, and runs **Step B** (`purgeExpiredFinanceB2Archives`) purging `finance-archives/<env>/` older than `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default, readmission skip guard, `archives/` untouched).

### Phase K — Full Regression & Pre-Production Validation *(IN PROGRESS — Codebase & Local Backend E2E Verified)*
- **Depends On:** Phases B–J deployed on isolated Pre-Production (`Vercel + Railway + ap-northeast-1 Supabase + bsf-*-preprod`).
- **Scope:** Local verification passed (`apps/backend`: `36/36` unit files / `196` tests, `26/26` E2E files / `111` tests, `oxlint`, `nest build` + `admin-ui`; `apps/frontend`: `7/7` unit files / `24` tests, `tsc`, `eslint`, `next build`). Remaining Pre-Prod steps: apply migration `20261223000000_phase_b_finance_profile_and_archive_schema`, run `npm run migrate:patient-photos`, run Playwright suite in `apps/frontend`, execute `DRY_RUN=true` dry-run checks across retention/cleanup/reconcile workflows, and verify B2 restore drills & archive round-trip recovery.

### Phase L — Production Release Readiness & Sign-Off
- **Depends On:** Phase K green on Pre-Production + signed checklist.
- **Scope:** Verify isolated Prod secrets, Supabase `bsf-prod` plan quotas (`#9`), encryption keys (`BACKUP_ENCRYPTION_KEY`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY`), `bsf-db-backups-prod` (max 6: 5 daily + 1 monthly) & `bsf-patient-admission-archive-prod`, monitoring alerts, Hostinger KVM 1 `1 vCPU / 4 GB` VPS off-VPS worker isolation; single-vCPU builds and archive operations must be controlled/sequential, and final stakeholder go-live sign-off.

---

## PROVISIONAL DEVELOPMENT & QA EFFORT ESTIMATES (`Phases A–L`)

> **Disclaimer:** Preliminary engineering, testing, and Pre-Prod validation ranges (not fixed delivery guarantees). **Public media VPS migration is explicitly excluded (`DEC-08` Deferred).**

| Feature / Workstream | Target Phase | Estimated Hours |
| :--- | :---: | ---: |
| Guardian mobile phone continuity verification (`#11` kept `patientMobileNumber` + `guardianPhoneNumber` — zero rename migration needed) | Phases B–C | 0–2 *(verification only)* |
| Outstanding dues report refinements, UI & email cooldown (`#10` `SUPER_ADMIN` & `ADMIN` enabled) | Phase C | 12–20 |
| Announcement banner image-background redesign and opacity controls | Phase D | 4–8 |
| Audit remaining image upload paths & private patient-photo separation (`#5`) | Phase D | 4–8 |
| PDF optimisation (`qpdf`/`Ghostscript`) integration & quality/size checks | Phase D | 6–10 |
| Invoice retention (`3` cal. months, `PURGED`) & sibling monthly/discharge pruning (`#1`) | Phase E | 12–20 |
| Patient-scoped invoice path migration & legacy key compatibility | Phase E | 4–8 |
| Daily Supabase DB & S3 category usage monitoring + Resend alerts (`#9`) | Phase F | 12–20 |
| Backup retention update (`5` daily + `1` monthly) & verified `--latest` restore tests (`#8`) | Phase G | 4–8 |
| Patient finance / admission identity & profile database refactor | Phase B | 12–20 |
| Automatic B2 patient admission archive workflow & confirmation modal (`#2`, `#3`) | Phase H | 12–20 |
| Admission Archive search & read-only encrypted JSON sidecar viewer (`#4`) | Phase I | 8–12 |
| Verified B2 admission archive restore & cleanup reconciliation | Phase I | 8–12 |
| Discharge & historical/previously discharged patient validation rules (`#7`) | Phase H | 8–12 |
| B2-backed post-discharge 3-month finance cleanup workflow (`DRY_RUN` + live, `#6`) | Phase J | 8–14 |
| **Subtotal (Feature Engineering + Unit/Integration Work)** | **Phases B–J** | **114–186 hrs** |
| Full Pre-Prod Regression QA, `DRY_RUN` Verification & Rollback Drills | Phases K–L | **16–28 hrs** |
| **Combined Provisional Range (Excludes Deferred VPS Media Migration)** | **Phases B–L** | **130–214 hrs** |

*(Overlap note: Patient Identity/Finance Profile refactoring in Phase B directly unblocks Phase H & Phase J, and shared `DRY_RUN`/Supabase S3 audit helpers across Phases E, F, and J reduce duplicate scaffolding when implemented sequentially.)*

---

# STEP 42B — INTERNAL ADMIN PORTAL: ADMISSIONS AND PATIENT FINANCE (IMPLEMENTED)

> **Implemented & Isolated in Backend:** Step 42B is implemented and verified inside `apps/backend` (`/api/v1/admin/*` and `/admin`), keeping `apps/frontend` strictly decoupled from patient intake and INR financial records.

### Step 42B — Internal Admin Portal Expansion (Admission Details, Text/Word Export & Patient Finance Management)
- **Goal:** Provide internal patient admission (6-section intake & dashboard), Simple Text (`.txt`) / Word (`.docx`) export, S3-optimized patient photo upload (excluded from Media Library), and Patient Account / Finance Management (INR transactions, `BILL`/`PAYMENT`/`EXPENSE`/`ADVANCE`/`ADJUSTMENT`/`REFUND`, and Excel `.xlsx` export) strictly inside the backend Admin UI (`/admin`).
- **Depends On:** Step 42. All functional specifications for Admission Details and Patient Account / Finance Management are documented and verified in [todoList.txt](file:///d:/BSF%20Website/docs/todoList.txt) (`PART 0`).
- **Scope Boundary:** Backend (`apps/backend`) + Admin UI (`/admin`) + `/api/v1/admin/*` ONLY — zero routes, components, or rebuilds needed in `apps/frontend`.
- **RBAC Access:** **`SUPER_ADMIN` and `ADMIN`** roles for both Admission Details & Patient Finance Management (plus any custom roles configured by `SUPER_ADMIN` via RBAC).
- **Implemented Capabilities:**
  1. **Schema & Validations (`PART 0.1`–`0.4` in [todoList.txt](file:///d:/BSF%20Website/docs/todoList.txt)):** Implemented in Prisma (`patient_admissions`, `patient_financial_transactions`) per `architecturePlan.md` §4.3.
  2. **Admission Details (Entry, S3 Photo, Autocomplete Search & Dashboard Display):** Admin UI form & dashboard (`SUPER_ADMIN` & `ADMIN`) with **Patient Name (`PATIENT_NAME`) prefilled/auto-complete search suggestions** queried from existing DB records, persisting into PostgreSQL `patient_admissions` with **`PATIENT_NAME`** (`patient_name`) as the Primary Key across all 6 structured sections:
     - *Patient Personal Information:* `Patient ID`, `Patient Full Name` (`PATIENT_NAME` PK), `Patient Photograph` (uploaded/resized/EXIF-stripped WebP currently in `STORAGE_BUCKET` — moving to private `STORAGE_INVOICE_BUCKET` `patient-photos/` in `Phase D` per Decision `#5`), `Father's Name`, `Age`, `Gender` (`Male`/`Female`/`Others`), `Date of Birth`, **`Patient Mobile Number`** (`patient_mobile_number`), `Full Address`, `Occupation`, `Marital Status`, **`Guardian Name`**, **`Guardian Phone Number`** (`guardian_phone_number`), **`Guardian Email Address`** *(Decision `#11` confirmed keeping `patientMobileNumber` + `guardianPhoneNumber` and keeping `emergencyContactNumber` retired)*.
     - *Admission Information:* `Admission Date`, `Admission Time`, `Referred By`, `Admission Type` (`Voluntary`/`Family-Assisted`/`Medical Detox`/`Outpatient`), `Admission Status` *(mandatory)* (`Admitted`/`Active`/`Follow-Up`/`Discharged`), `Main Addiction`, `Duration of Addiction`, `Previous Rehabilitation History`, `Reason for Admission`, `Assigned Counsellor`, `Assigned Room / Bed No.`.
     - *Addiction History:* Alcohol consumption history, Drug consumption history, Type of substance used, Daily consumption quantity (if known), Frequency of consumption, Age at first use, Last consumption date, Withdrawal symptoms, Previous relapse history, Family history of addiction.
     - *Medical and Psychological History:* Previous medical illness, Current medical problems, Previous surgery, Current medications, Allergies, Psychiatric history, Sleep pattern, Appetite, Mental health assessment, Doctor's observations, Emergency medical notes.
     - *Treatment and Counselling Records:* Initial assessment date, Individual counselling sessions, Family counselling sessions, Psychiatrist consultation, General physician consultation, Daily progress report, Behavioural observations, Treatment plan, Medication records, Recovery progress.
     - *Discharge Information:* Discharge Date, Total Treatment Days, Reason for Discharge, Counsellor's Final Remarks, Doctor's Final Remarks, Follow-up Appointment Date, Aftercare Plan, Family Handover Details. *(Discharge Status removed from Section 6 and moved as mandatory Admission Status in Section 2.)*
  3. **Document Export from Queried Dashboard:** Once queried and displayed on the Admission Details dashboard, exports all inputted patient fields cleanly into **Simple Text (`.txt`) or Word (`.docx`)** named `<PATIENT_NAME>_<PATIENT_ID>.<ext>`.
  4. **Patient Account / Finance Management Portal:** Dedicated Admin UI ledger & per-patient dashboard (`/admin/finance` & `/admin/admissions/:patientName/finance`) linked via Foreign Key to the patient account (`patient_admissions.patient_name` / `PATIENT_NAME` PK, with `Patient ID` visible):
     - **INR Currency & Transaction Fields:** All amounts stored and rendered in **INR (`₹`)** (`NUMERIC(12, 2)`), supporting 5 active creation types (`BILL`, `PAYMENT`, `ADVANCE`, `ADJUSTMENT`, `REFUND`; legacy `EXPENSE` rows retained in DB enum & calculator math), plus category, transaction date, amount, reason, payment method, reference no., status (`PENDING` / `COMPLETED` / `REFUNDED` — **UI-locked** from Transaction Type on create and when type changes on edit; `Mark transaction made / completed` checkbox removed `2026-12-26`), and status note. All displayed UI dates use Indian **`DD-MM-YYYY`** format (`formatIstDate`, while `<input type="date">` & comparisons use `formatIstDateInput`).
     - **Dashboard Search, Summary & Excel `.xlsx` Export:** Includes **Patient Name (`PATIENT_NAME`) prefilled/auto-complete DB search**, delete/update support, Advance & Net Balance Due & Refunded tiles (adjusting advance/due automatically on refunds), and formatted `.xlsx` workbook export with an `Episode` column (`<PATIENT_NAME>_Finance_<YYYY-MM-DD>.xlsx` for full history; `Export Excel ▾` dropdown for 2+ episodes offering `?scope=current_episode` with carried-over due/advance summary + `B/F` row as `<PATIENT_NAME>_Episode<N>_Finance_<YYYY-MM-DD>.xlsx`). Single top-header export button on `/admin/admissions/:patientName/finance` (retaining `Selected Transaction Details` export only on `/admin/finance` search).
- **Verification & Ship Path:**
  - Verified inside `apps/backend` via `tsc`, `oxlint`, `npm run build` (NestJS + Admin UI), unit tests, and PostgreSQL integration E2E tests (`deploymentPlan.md` §6.2).


---

## Milestone — Production-Readiness Hardening & Global Archive Concurrency (2026-12-25)

- **Data Integrity (Phase 2):**
  - B2 permanent deletion fails closed on `ListObjectVersionsCommand` errors, handles paginated listings, and re-enumerates to verify `0` versions/markers remain (`admission-archive-storage.service.ts`).
  - Streaming SHA-256 read-back verification (`verifyUploadedS3ObjectIntegrity`) added for both admission and finance archive uploads (`admission-archive-storage.service.ts`, `worker-main.ts`).
  - Configurable archive max-byte limits (`ADMISSION_ARCHIVE_MAX_OBJECT_BYTES`, `FINANCE_ARCHIVE_MAX_OBJECT_BYTES`, default `64 MiB`) and `zstdDecompressSync` `128 MiB` cap (`admission-archive-crypto.util.ts`).
  - Fail-closed finance restoration with environment/identity checks and `RESTORE_PENDING → ARCHIVED` revert on verification failure (`admission-archive.service.ts`).
  - Finance retention cleanup revalidates exact snapshotted row IDs/`updatedAt` inside `prisma.$transaction`, deletes only verified IDs, and deletes statement PDFs **after** DB commit (`finance-retention-cleanup.util.ts`).
  - Finance B2 archive purge re-checks active non-discharged admissions by `patientAccountId` and legacy `patientId` immediately before each deletion.
  - Durable snapshot rebuild failure/stale tracking (`SNAPSHOT_REBUILD_FAILED`), restore block on stale snapshots, lock-held reconciliation guard, durable orphan-key cleanup, and `patientId` rename guard when archives exist.
- **Global Concurrency & Admin Portal (Phase 3):**
  - Added `AdmissionArchiveLockService` (dedicated `pg.Client` advisory lock `(20261224, 1)`), `ArchiveOperationBusyFilter` (HTTP `409` + `Retry-After: 30`), `GET /api/v1/admin/admissions/archives/lock-status`, bounded `0/30s/60s/120s` contention backoff, per-patient reconciliation locking with `150 ms` yield, consistent manual `B2_CLEANUP` operation history, and `ArchiveOperationBusyModal` + distinct `Status: RESTORED` / `Archive cleanup: PENDING | COMPLETED | FAILED` UI copy.
- **Security & Worker Hardening (Phase 4):**
  - Fail-closed `RbacPermissionsGuard` + `@AllowAuthenticated()`.
  - PII & patient-bearing B2/invoice object-key redaction in `sanitizeWorkerError()` and archive logs.
  - Strict Production `ADMISSION_ARCHIVE_*` config (no fallback to `BACKUP_*` / `STORAGE_*`), backup-bucket rejection, and token-boundary `hasProductionBucketToken()` / `hasPreprodBucketToken()` guards.
  - Additive `webhook_events` Prisma model/migration for Resend `svix-id` replay protection + monotonic delivery status ordering.
  - Worker lease-renewal heartbeats + `worker_id` ownership fencing in `StatementJobProcessor` and `EmailDeliveryProcessor`.
- **Recovery & Verification (Phase 5):**
  - Remote/non-test DB hard-abort guard in `test/integration/setup-env.ts`.
  - Fail-loud secret checks in `db-backup.yml`, `db-restore-drill.yml`, and `admission-archive-reconcile.yml` (opt-in `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=true` only).
  - Synthetic application-level recovery drill (`archive-recovery-drill.util.ts` + `.github/workflows/archive-recovery-drill.yml`).
  - PostgreSQL advisory lock integration suite (`admission-archive-concurrency.e2e-spec.ts`).

---

## Milestone — Immutable Patient IDs, Retired ID Registry & Strict Episode-Linked Transactions (2026-12-26)

- **Patient ID Immutability & Permanent Non-Reuse:**
  - Squashed migration `20261231100000_episode_lifecycle_and_patient_id_hardening` adds zero-PII `retired_patient_ids` (`patient_id_hash CHAR(64) UNIQUE`, `id_year`, `id_seq`, `retired_at`), attaches `BEFORE UPDATE OF "patient_id"` immutability triggers (`bsf_reject_patient_id_change`, `ERRCODE = '23514'`) across all 5 patient-bearing tables (`patient_admissions`, `patient_finance_profiles`, `admission_episodes`, `patient_archive_index`, `admission_archive_operations`), hardens `bsf_sync_admission_to_finance_profile()` to reject retired hashes on `INSERT` (`ERRCODE = '23505'`) and reject `patient_id` changes on `UPDATE`, adds `patient_statements.episode_id`, and enforces `ON DELETE RESTRICT` + `bsf_enforce_transaction_episode_id()` trigger on `patient_financial_transactions`.
  - `patient-id.util.ts` provides `hashPatientId`, `parsePatientIdYearSeq`, and `formatPatientId`.
  - `PatientDeletionService.permanentlyDeletePatient` retires every deleted ID hash + `(id_year, id_seq)` atomically before removing patient records (zero raw ID/PII retained).
  - `AdmissionsService` rejects any `patientId` modification (`409`), checks `retired_patient_ids` during manual ID validation (`409`), and incorporates `MAX(id_seq)` from `retired_patient_ids` during auto-generation.
  - Admin UI (`AdmissionsPage.tsx`, `AdmissionFieldConfig.ts`) disables `Patient ID` in edit mode and omits it from `PATCH` payloads.
- **Strict Episode-Linked Financial Transactions:**
  - `resolveEpisodeIdForTransactionDate` matches strictly within `[admissionDate, dischargeDate]` inclusive for discharged/archived episodes and `[admissionDate, today IST]` inclusive for active/ongoing episodes (rejecting pre-admission, inter-episode, post-discharge, and future dates with `400 Bad Request` listing valid ranges).
  - `FinanceService` enforces this on both `createTransaction` and `updateTransaction` (when `transactionDate` changes), works across active, discharged, and archived patients, and returns `todayIst`, `episodes`, and per-transaction episode metadata (`episodeSequence`, `episodeAdmissionDate`, `episodeDischargeDate`).
  - `findTransactionsOrphanedByEpisodeChange` blocks `AdmissionEpisodesService.updateEpisodeById` (active & archived) and `AdmissionsService.updateAdmissionByName` date edits when existing linked transactions would fall outside all valid episode windows.
  - `relinkPatientTransactionsToEpisodes` only links transactions strictly inside a valid window and preserves pre-existing legacy out-of-range DB rows untouched.
  - Admin UI (`PatientFinancePage.tsx`) displays valid episode ranges, live auto-matched episode previews, client-side range validation, and `Ep #N` badges across ledger tables and mobile cards.
- **Episode Deletion Warning Modal & No Silent Pruning:**
  - `AdmissionEpisodeView` now returns `linkedTransactionsCount`, `linkedTransactionsTotalInr`, and `overlappingStatementsCount` (`admission-episodes.service.ts`, `admission-episodes.dto.ts`).
  - Added shared `DeleteEpisodeConfirmModal` (using `ExpensiveActionConfirmModal` with `closeOnConfirm={false}`) displaying exact linked transaction count + formatted INR total, overlapping issued statement/invoice notice, and a mandatory acknowledgment checkbox before deletion; success banners report `deletedTransactionsCount`.
  - Disabled silent pruning of existing historical episodes via `Edit Dossier` (`previousTreatmentPeriods`) in both `AdmissionsPage.tsx` (saved rows cannot be removed or date-changed directly) and `AdmissionsService.updateAdmissionByName` (`400 Bad Request` directing admins to `Admission Episodes & Prior History` or `/admin/admissions/episodes`).
- **Complete Episode Deletion Cascade & Episode-Scoped Statements (`2026-12-26` — Squashed Migration `20261231100000_episode_lifecycle_and_patient_id_hardening`):**
  - Added nullable `patient_statements.episode_id` FK (`ON DELETE SET NULL`) and episode-scoped S3 keys (`invoices/{env}/{YYYY}/{MM}/{NAME}_{ID}/ep{N}/monthly-statement.pdf | discharge-settlement.pdf | custom-{start}_{end}.pdf`).
  - `AdmissionEpisodesService.deleteEpisodeById` now performs storage-first fail-closed deletion of episode-linked S3 PDFs, prunes/rewrites matching B2 `finance-ledger.json.enc` archives (deleting the object if emptied), atomically deletes episode transactions (incl. legacy date-matched `NULL` rows) + episode-linked statements/versions/jobs/deliveries/webhooks, updates batches/campaigns, and recomputes `last_settled_cutoff_at` (preserving patient-level photo & immutable `audit_logs`).
  - Updated `statement-queue.util.ts`, `finance-statements.service.ts`, `financial-statement-calculator.util.ts`, `statement-snapshot-json.util.ts`, `statement-template.util.ts`, and `statement-job.processor.ts` so: same-month readmission monthly invoices (initial & `reissueExisting: true`), `overall`/`previous_month`/`current_month` statements/previews, and Final Discharge Settlements (incl. regeneration) always select the chronologically latest episode (`allEpisodes[allEpisodes.length - 1]` / `overlapping[overlapping.length - 1]`, ignoring stale `currentEpisodeId`), strictly exclude prior-episode entries (pending + completed), and carry forward prior-episode balances (`computePriorEpisodeCarryOverPaise` for **both** dues & advances across all episode-scoped statements: Monthly initial/reissue, Custom split, Overall, Ad-hoc Preview, Final Discharge Settlement, and Regeneration incl. legacy episode-less fallback) cleanly inside the compact top `info-table-sub` strip (reconciled against `openingBalancePaise` / `previousOutstandingPaise` so multi-month statements never show stale red due or contradictory green advance cells, with no duplicate full-width banners); active episodes with zero current-episode tx still receive monthly statements when `priorEpisodeDuePaise > 0n`; version pruning never deletes sibling episodes' PDFs; and custom date ranges spanning 2+ episodes split automatically into independent per-episode statements/previews (rendered with Episode tabs in `StatementHtmlPreviewModal`).
