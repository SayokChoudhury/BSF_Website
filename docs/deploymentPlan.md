# DEPLOYMENT PLAN — BOLPUR SHANTI FOUNDATION DIGITAL PLATFORM

> **Living Document:** This file is the single source of truth for deploying the **Bolpur Shanti Foundation Digital Platform**. Update this document whenever hosting configurations, domains, DNS records, environment variables, verification results, or sign-off statuses change.

---

## DOCUMENT SNAPSHOT & STATUS

| Attribute | Value / Current State |
| :--- | :--- |
| **Project Name** | Bolpur Shanti Foundation Digital Platform |
| **Organisation** | Bolpur Shanti Foundation (Estd. 2018 — Bolpur, Birbhum, West Bengal, India) |
| **Deployment Strategy** | **2-Phase Rollout:** Phase 1 Pre-Production (Vercel + Railway) → Sign-Off → Phase 2 Production (Hostinger KVM 1 VPS) |
| **Phase 1 Status** | `[~] Pre-Production Deployed & Phase K Verification Active` (`https://bsf-website-woad.vercel.app/` Frontend, `https://bsf-api-preprod.up.railway.app/` Backend + Admin UI, Supabase `ap-northeast-1`, Backblaze B2 `bsf-db-backups-preprod` + `bsf-patient-admission-archive-preprod`; Phases B–J implemented & local E2E passed `26/26`) |
| **Phase 1 Sign-Off** | `[ ] Pending Live Pre-Prod Migration, DRY_RUN Workflows & Stakeholder Approval` |
| **Phase 2 Status** | `[ ] Locked Until Phase 1 Sign-Off` (Production: Hostinger KVM 1 VPS (1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth) for Frontend + Backend + Admin UI + Separate Free Asia Managed PostgreSQL + GitHub Actions Backups, Quotas & Archives) |
| **Document Version** | `1.23` |
| **Last Updated** | `2026-12-25` |
| **Source Specifications** | [problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt), [context.md](file:///d:/BSF%20Website/docs/context.md), [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md), [implementationPlan.md](file:///d:/BSF%20Website/docs/implementationPlan.md), [todoList.txt](file:///d:/BSF%20Website/docs/todoList.txt) |

> **Production hosting decision (2026-12-24):** Production is targeted at **Hostinger KVM 1 (1 vCPU / 4 GB RAM / 50 GB NVMe)**, not GoDaddy VPS. GoDaddy may remain the domain registrar/DNS provider only if its nameservers remain authoritative. The application architecture, managed PostgreSQL, Supabase Storage, Backblaze B2, Resend, and GitHub Actions workers remain provider-independent.

---

## 1. PLAIN-ENGLISH OVERVIEW (FOR NON-EXPERTS)

This project is split into **two independent applications** inside one folder (`apps/frontend` and `apps/backend`), plus **three supporting cloud services**:

1. **Public Website (`apps/frontend`):** The public Next.js website visitors open in their browser (Homepage, About, Services, Rehabilitation Process, Admission Enquiry, Team, Gallery, Blog, FAQs, Contact). It has **no direct database access** and **no admin pages**.
2. **Backend API + Admin Portal (`apps/backend`):** The NestJS backend server that validates data, enforces security and login permissions, and also serves the private **Admin Portal** at `/admin` (including the React/Vite UI in `apps/backend/admin-ui`).
3. **PostgreSQL 16 Database:** The structured digital filing cabinet storing website pages, services, staff profiles, enquiries, admin users, roles, sessions, and audit logs.
4. **S3-Compatible Object Storage (Cloudflare R2 or Supabase Storage):** A separate cloud media bucket for uploaded photos. Images are **never** stored permanently on the backend server disk because cloud servers reset their local disks on updates.
5. **Transactional Email (`MAIL_PROVIDER=resend` HTTPS API / Optional SMTP):** Sends admin password-reset links and PII-free internal enquiry alerts over **Resend's HTTPS Email API** (`onboarding@resend.dev` during pre-production testing, switching to `@<YOUR_VERIFIED_DOMAIN>` after domain verification). Local Docker dev uses **Mailpit** (`MAIL_PROVIDER=smtp`).

### Why Two Deployment Phases?

- **Phase 1 — Pre-Production (Vercel + Railway):**
  We deploy first to cloud platforms (**Vercel** for the Public Website, **Railway** for the Backend + Admin Portal, and a **separate free Asia Managed PostgreSQL** service for the database). These platforms handle HTTPS certificates, Node.js runtime, and deployments automatically in minutes so the foundation team can review the live site, test enquiry workflows, upload media, and replace `[PLACEHOLDER]` text safely before public launch.
- **Phase 2 — Production (Hostinger KVM 1 Virtual Private Server):**
  Only **after Phase 1 is verified and signed off**, we deploy the final production system onto a **Hostinger KVM 1 VPS** using the foundation's official domain (`https://<foundation-domain>`) and admin subdomain (`https://admin.<foundation-domain>`), with automated HTTPS (Let's Encrypt SSL), firewall rules, process monitoring, and tested backups.

---

## 2. QUICK GLOSSARY OF DEPLOYMENT TERMS

- **Environment Variables (`.env`):** Private settings (passwords, database links, website addresses) stored in hosting dashboards or private `.env` files on the server. **Never upload `.env` files to GitHub.**
- **Migration (`npx --no-install prisma migrate deploy`):** A safe command that creates or updates database tables in PostgreSQL without erasing existing data.
- **Seed Script (`npx --no-install prisma db seed`):** A **one-time** setup command run on a brand-new database to create the 4 admin roles, 15 permissions, initial Super Admin account, and starter placeholder pages.
- **CORS (`FRONTEND_ORIGIN`):** A security lock on the Backend ensuring only your exact Public Website address can talk to the Backend API from a browser.
- **ISR Revalidation (`REVALIDATE_SECRET`):** A private "refresh now" signal sent from the Backend to the Public Website whenever an admin clicks **Publish** or **Unpublish**, updating public pages within seconds.
- **Draft Preview (`PREVIEW_SECRET`):** A shared secret that lets an admin click **Preview** in the Admin Portal to view unpublished drafts safely without normal visitors seeing them.
- **Reverse Proxy (Nginx):** Used on a VPS (Phase 2) as the secure front door of the server—it handles HTTPS encryption (`https://`) and quietly forwards public web visitors to port `3000` and admin visitors to port `4000`.
- **PM2:** A lightweight manager on the VPS that keeps both Node.js apps running 24/7 and restarts them automatically if the server reboots or an app crashes.

---

## 3. SHARED PRE-DEPLOYMENT GATES (COMPLETE BEFORE PHASE 1 & PHASE 2)

Before deploying to either Vercel/Railway or Hostinger KVM 1 VPS, verify every item below:

### 3.1 Code, Testing & Security Gate (Stage 8)
- [ ] All backend unit and PostgreSQL integration tests pass (`npm test` and `npm run test:e2e` inside `apps/backend`).
- [ ] Frontend typecheck, lint, unit tests, Playwright E2E, and Axe WCAG 2.2 AA accessibility checks pass (Stage 8 Steps 54–56).
- [ ] `npm audit --omit=dev` shows no unresolved high/critical vulnerabilities in `apps/frontend` or `apps/backend`.
- [ ] `apps/frontend/package.json` contains **zero** database packages (`prisma`, `pg`, etc.).
- [ ] CI workflows (`.github/workflows/frontend-ci.yml` and `.github/workflows/backend-ci.yml` from Step 57) are active and green on the target release branch (`master`).
- [ ] **Core Platform & Step 42B Scope Confirmed:** Core public website + Admin CMS/Enquiries + Step 42B Admissions & Patient Finance modules ([todoList.txt PART 0](file:///d:/BSF%20Website/docs/todoList.txt)) are implemented in `apps/backend` and deploy cleanly across Phase 1 and Phase 2.

### 3.2 Pre-Deploy Application Readiness Notes (Verify in Code Before Deploying)
1. **Reverse Proxy IP Forwarding (`trust proxy`):** Both Railway (Phase 1) and Nginx on Hostinger KVM 1 VPS (Phase 2) act as reverse proxies in front of NestJS (`apps/backend/src/main.ts`). `main.ts` enables Express `trust proxy` (`TRUST_PROXY_HOPS=1` by default) so IP rate-limiting and audit log IPs record the visitor's real IP rather than `127.0.0.1`.
2. **Single-vCPU VPS Tuning Built Into the Codebase:** `apps/backend` caps `PrismaPg` pool size (`PG_POOL_MAX=5`) and `sharp` libvips threads (`SHARP_CONCURRENCY=1`), `ecosystem.config.cjs` sets 4 GB-friendly PM2 caps (`bsf-backend`: `--max-old-space-size=768`, `max_memory_restart: '900M'`, `SHARP_MEMORY_CACHE_MB=50`; `bsf-frontend`: `--max-old-space-size=512`, `max_memory_restart: '640M'`), and `apps/frontend/next.config.ts` supports `NEXT_IMAGE_UNOPTIMIZED=true` to avoid CPU/RAM spikes on `1 vCPU / 4 GB RAM` hosts.
3. **`INITIAL_SUPER_ADMIN_PASSWORD` Startup Check:** `apps/backend/src/config/env.schema.ts` requires `INITIAL_SUPER_ADMIN_PASSWORD` (minimum 12 characters) on server boot. After you run `npx --no-install prisma db seed` once and change the Super Admin password inside `/admin`, keep a non-functional placeholder value (never used after seeding) in that env var unless you also make it optional in `env.schema.ts` — deleting it would trigger `[Startup Blocked]` on restart.
4. **Custom Storage Domain in Next.js (`next.config.ts`):** `apps/frontend/next.config.ts` already allows `*.r2.dev` and `*.supabase.co` public image URLs. If you connect a custom media CDN domain (e.g., `https://media.bolpurshantifoundation.org`), set `NEXT_PUBLIC_STORAGE_BASE_URL` in the frontend environment so Next.js `<Image>` displays and optimises images from that domain.

### 3.3 How to Generate Strong Random Secrets
You need **five** separate 64-character random secrets: `SESSION_SECRET`, `PREVIEW_SECRET`, `REVALIDATE_SECRET`, **`BACKUP_ENCRYPTION_KEY`** (Step 63 GitHub Actions encrypted DB backups), and **`ADMISSION_ARCHIVE_ENCRYPTION_KEY`** (Phases H–J encrypted patient admission & finance archives in Backblaze B2). **Never reuse Phase 1 secrets in Phase 2, and never reuse `BACKUP_ENCRYPTION_KEY` as `ADMISSION_ARCHIVE_ENCRYPTION_KEY`.**

Run this command in Windows PowerShell once per key to generate unique random strings (and save them safely in a password manager, never in Git):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 4. PHASE 1: PRE-PRODUCTION DEPLOYMENT (VERCEL + RAILWAY)

> **Goal:** Run a real, HTTPS-secured pre-production environment in the cloud so stakeholders can test every public page, submit test enquiries, review CMS workflows, and replace placeholders before paying for or cutting over to the Hostinger KVM 1 production server.

### 4.1 Phase 1 Architecture Diagram

```mermaid
flowchart LR
    V["Stakeholders & Testers (HTTPS)"] -->|Public Pages| Vercel["Vercel (apps/frontend Next.js)"]
    A["Admins & Staff (HTTPS)"] -->|"/admin Portal (Same-Origin Cookies)"| Railway["Railway (apps/backend NestJS + Admin UI)"]

    Vercel -->|"Public GET & POST /api/v1/*"| Railway
    Railway -->|"ISR Revalidate & Signed Preview"| Vercel

    Railway --> PG["Separate Free Asia Managed PostgreSQL (Supabase / Prisma Postgres — Pre-Prod Project)"]
    Railway --> R2["Cloudflare R2 / Supabase Storage (Pre-Prod Bucket)"]
    Railway --> Resend["Resend HTTPS Email API (Port 443)"]
```

> **Why `/admin` Login Works Easily in Phase 1:** Because `apps/backend` serves the Admin Portal (`/admin`) directly from the **same** Railway URL as the API (`/api/v1/*`), login cookies (`bsf_session` and `bsf_csrf` with `SameSite=Lax; Secure`) stay **same-origin**. You do **not** need a custom root domain to test `/admin` in Phase 1!

---

### 4.2 Step 1.1 — Create Pre-Production Object Storage (Supabase S3), Archived Storage (Backblaze B2) & Resend HTTPS Email Account

1. **Object Storage (Supabase Storage S3-Compatible — `$0`, No Card Required):**
   - Log in to [Supabase](https://supabase.com/dashboard) → open your **Pre-Production** project (`bsf-preprod` in **`ap-northeast-1`** Tokyo).
   - **Create Two Separate Buckets (Left Sidebar → *Storage* → *Files* → *New bucket*):**
     1. Public media bucket: Name = **`bsf-preprod-media`** → turn **Public bucket = ON** → click **Create bucket**.
     2. Private invoice PDF bucket: Name = **`bsf-preprod-invoices`** → keep **Public bucket = OFF** *(strictly private!)* → click **Create bucket**.
   - **Generate S3 Credentials (Left Sidebar → *Project Settings* → *Storage* → *S3 Access Keys*):**
     1. Click **New access key** → give it a description (e.g. `bsf-preprod-backend`) → copy **Access Key ID** and **Secret Access Key** right away.
     2. On the same page under **S3 Connection**, copy the **Endpoint URL** (`https://<PREPROD_REF>.storage.supabase.co/storage/v1/s3` or `https://<PREPROD_REF>.supabase.co/storage/v1/s3`) and **Region** (`ap-northeast-1`).
   - Note down these 7 values for Railway:
     - `STORAGE_ENDPOINT` (`https://<PREPROD_REF>.storage.supabase.co/storage/v1/s3` — use the exact **Endpoint URL** shown under *S3 Connection*)
     - `STORAGE_REGION` (`ap-northeast-1` for your Tokyo Pre-Prod Supabase project)
     - `STORAGE_BUCKET` (`bsf-preprod-media`)
     - `STORAGE_INVOICE_BUCKET` (`bsf-preprod-invoices` — **must stay private / different from `STORAGE_BUCKET`**)
     - `STORAGE_ACCESS_KEY` (S3 Access Key ID)
     - `STORAGE_SECRET_KEY` (S3 Secret Access Key)
     - `STORAGE_PUBLIC_BASE_URL` (`https://<PREPROD_REF>.supabase.co/storage/v1/object/public/bsf-preprod-media` — standard CDN public object URL **without** `.storage`, no trailing `/`)
2. **Transactional Email via Resend HTTPS API (`MAIL_PROVIDER=resend`):**
   - **Why SMTP Is Not Used on Railway:** Railway **Free**, **Trial**, and **Hobby** plans block outbound SMTP ports (`25`, `465`, and `587`) per Railway outbound networking limits (`https://docs.railway.com/networking/outbound-networking`). The backend integrates the official **`resend` Node.js SDK**, which communicates exclusively over **HTTPS (port `443`)** instead of SMTP. Do **not** configure `smtp.resend.com` or `SMTP_*` variables on Railway.
   - **Resend Account & API Key Setup:**
     1. Register/sign in at `https://resend.com` (free tier covers pre-production testing).
     2. Go to **API Keys → Create API Key** → choose **Sending access** → copy the generated key (`re_...`).
     3. **API Key Security:** Keep `RESEND_API_KEY` strictly in Railway / VPS backend environment variables. **Never** commit it to Git or add it to `apps/frontend` / Vercel.
   - **Pre-Production Testing Sender & Recipient Restriction (No Custom Domain Needed Yet):**
     - Because no custom domain is purchased yet, use Resend's built-in testing sender:
       `MAIL_FROM=Bolpur Shanti Foundation <onboarding@resend.dev>`
     - **Important Restriction:** Resend restricts `onboarding@resend.dev` so it can deliver **only** to the **permitted test recipient (your Resend account owner email address)**. It **cannot** send emails to arbitrary external visitors, random team members, or other Gmail addresses until a custom domain is verified.
     - Do **not** set a `@gmail.com` address as `MAIL_FROM` (Gmail domains cannot be verified on Resend). You **may** set your Resend account owner `@gmail.com` address as `ADMIN_NOTIFICATION_EMAIL` (and optional `MAIL_REPLY_TO`).
     - Set `MAIL_PROVIDER=resend` — the backend validates `RESEND_API_KEY`, `MAIL_FROM`, and `ADMIN_NOTIFICATION_EMAIL` at boot and skips mandatory `SMTP_*` checks. It will never silently fall back to SMTP when `MAIL_PROVIDER=resend`.
   - **Optional — Resend Delivery Webhook (`RESEND_WEBHOOK_SECRET` for `ACCEPTED` → `DELIVERED` / `BOUNCED` Tracking):**
     - After Railway assigns your backend URL (Step 1.2), open **Resend Dashboard → Webhooks → Add Webhook**.
     - Endpoint URL: `https://<your-railway-domain>/api/v1/webhooks/email/resend`
     - Subscribe to `email.delivered`, `email.bounced`, `email.complained`, and `email.delivery_delayed`.
     - Copy the Signing Secret (`whsec_...`) and add it to Railway Variables as `RESEND_WEBHOOK_SECRET`.
3. **Backblaze B2 Private Buckets — Database Backups & Archived Storage (`$0`, No Card Required):**
   - Sign in to [Backblaze B2](https://secure.backblaze.com/b2_buckets.htm) (free `10 GB` combined across all buckets, **no credit card required**). US/EU/CA regions are completely fine because backups and archives run off-path and never touch live visitor page loads.
   - **Important Isolation Rule:** Create **two separate private Backblaze B2 buckets** for Pre-Production — keep them strictly separate from each other, from Supabase media/invoice buckets (`bsf-preprod-media` / `bsf-preprod-invoices`), and from Phase 2 Production buckets (`*-prod`).
   - **3a. Pre-Prod Database Backup Bucket (`bsf-db-backups-preprod` — used by `db-backup.yml` & `db-restore-drill.yml`):**
     1. Click **Buckets → Create a Bucket** → Name = **`bsf-db-backups-preprod`** → **Files in Bucket are:** select **Private** → leave **Object Lock** **Disabled** *(required so `db-backup.yml` can prune expired snapshots)* → click **Create a Bucket**.
     2. Under the bucket's **Lifecycle Settings**, select **Keep only the last version of the file** *(prevents hidden deleted versions from consuming your 10 GB free cap)*.
     3. Copy the bucket's **Endpoint** host (`s3.<region>.backblazeb2.com` — prepend `https://`, **no bucket name in hostname, no trailing `/`**; code uses `forcePathStyle: true`) and **Region** (e.g. `us-east-005` or `us-west-004`).
     4. Go to **Application Keys → Add a New Application Key** → Name = `bsf-preprod-db-backups` → **Allow access to Bucket(s):** select **`bsf-db-backups-preprod` only** → **Type of Access:** select **Read and Write** → click **Create New Key**. Copy **`keyID`** and **`applicationKey`** immediately (the secret is shown only once).
     5. Run the PowerShell command from **§3.3** to generate a 64-character hex string for **`BACKUP_ENCRYPTION_KEY` (Secret #4)** — save it in your password manager (without it, `.dump.enc` backups **cannot** be decrypted).
     6. Note down these 6 values for **GitHub Repository Secrets** in **Step 1.3b** *(alongside `BACKUP_DATABASE_URL`, your Pre-Prod Supabase IPv4 Session Pooler `:5432` URL from Step 1.2)*:
        - `BACKUP_S3_ENDPOINT` (`https://s3.<region>.backblazeb2.com`)
        - `BACKUP_S3_REGION` (e.g. `us-east-005`)
        - `BACKUP_S3_BUCKET` (`bsf-db-backups-preprod`)
        - `BACKUP_S3_ACCESS_KEY` (B2 `keyID`)
        - `BACKUP_S3_SECRET_KEY` (B2 `applicationKey`)
        - `BACKUP_ENCRYPTION_KEY` (fresh 64-char hex key #4)
     *(For backup architecture, retention details, and emergency manual restore commands, see **§6.2.6**.)*
   - **3b. Pre-Prod Patient Admission & Finance Archive Bucket (`bsf-patient-admission-archive-preprod` — Phases H–J):**
     1. Click **Buckets → Create a Bucket** → Name = **`bsf-patient-admission-archive-preprod`** → **Files in Bucket are:** select **Private** → leave **Object Lock** **Disabled** *(required so **Restore** can delete B2 archive objects post-verify)* → click **Create a Bucket**.
     2. Under the bucket's **Lifecycle Settings**, select **Keep only the last version of the file** *(prevents hidden deleted versions from consuming your 10 GB free cap)*.
     3. Copy the bucket's **Endpoint** (`s3.<region>.backblazeb2.com` — prepend `https://`, **no bucket name in hostname, no trailing `/`**; code uses `forcePathStyle: true`) and **Region** (e.g. `us-west-004` or `us-east-005`).
     4. Go to **Application Keys → Add a New Application Key** → Name = `bsf-preprod-admission-archive` → **Allow access to Bucket(s):** select **`bsf-patient-admission-archive-preprod` only** → **Type of Access:** select **Read and Write** → click **Create New Key**. Copy **`keyID`** and **`applicationKey`** immediately.
     5. Run the PowerShell command from **§3.3** to generate a **separate** 64-character hex string for **`ADMISSION_ARCHIVE_ENCRYPTION_KEY` (Secret #5)** — save it in your password manager (**never** reuse `BACKUP_ENCRYPTION_KEY`, otherwise `.sql.zst.enc` / `.json.enc` archives cannot be decrypted).
     6. Note down these 6 values for **both** Railway Variables (Step 1.2) **and** GitHub `preprod` Environment Secrets (Step 1.3b):
        - `ADMISSION_ARCHIVE_S3_ENDPOINT` (`https://s3.<region>.backblazeb2.com`)
        - `ADMISSION_ARCHIVE_S3_REGION` (e.g. `us-west-004` — must match the bucket endpoint)
        - `ADMISSION_ARCHIVE_S3_BUCKET` (`bsf-patient-admission-archive-preprod`)
        - `ADMISSION_ARCHIVE_S3_ACCESS_KEY` (B2 `keyID`)
        - `ADMISSION_ARCHIVE_S3_SECRET_KEY` (B2 `applicationKey`)
        - `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (fresh 64-char hex key #5)
     - > **Why You Must Set All 6 Explicitly:** `admission-archive-storage.service.ts` and `worker-main.ts` silently fall back to `BACKUP_S3_*` / `BACKUP_ENCRYPTION_KEY` (and `STORAGE_*` on the backend API) if `ADMISSION_ARCHIVE_*` variables are left empty — which would accidentally mix patient archives with database backups. Always set all 6 explicitly!

---

### 4.3 Step 1.2 — Provision Separate Free Pre-Prod PostgreSQL (Asia, No Card) & Deploy Backend on Railway

1. **Create a Free, No-Credit-Card Pre-Production Database in Asia (Separate from Railway & Separate from Production):**
   - **Recommended Option 1 — Supabase Free Tier (Your Pre-Prod project in `ap-northeast-1` Tokyo, or `ap-south-1`/`ap-southeast-1`, No Credit Card Required):**
     - Use your Pre-Production project `bsf-preprod` in **`ap-northeast-1`** (Tokyo).
     - Open **Connect → Connection String → Method: Session Pooler (IPv4, Port `5432`)** *(do **not** use Direct `db.<ref>.supabase.co` because it is IPv6-only on the free tier and fails in IPv4 GitHub Actions/VPS environments; do **not** use Transaction Pooler `:6543` for migrations or `pg_dump`)*.
     - Copy the Session Pooler URL and append `?sslmode=require&uselibpqcompat=true` (URL-encode any special password characters such as `@`, `#`, `$`, `%`, `/`):
       `postgresql://postgres.<PREPROD_REF>:<URL_ENCODED_PASS>@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true`
   - **Recommended Option 2 — Prisma Postgres Free Tier (Singapore `ap-southeast-1`, No Credit Card Required):**
     - Create a `bsf-preprod` database in `ap-southeast-1` via Prisma Console / `npx create-db --region ap-southeast-1`.
     - Set `DATABASE_URL` to the pooled connection string (`pooled.db.prisma.io`) and `DIRECT_URL` to the direct connection string (`db.prisma.io` with `?sslmode=require`) for `prisma migrate deploy` and `pg_dump`.
2. Log in to **Railway** (`https://railway.app`) and click **New Project** → **Deploy from GitHub repo** → choose your `BSF_Website` repository (`master` branch) — **do not** provision PostgreSQL inside Railway.
3. Configure the **Backend Service** settings on Railway:
   - **Root Directory:** `apps/backend`
   - **Watch Paths:** `apps/backend/**` (prevents frontend-only commits from rebuilding the backend)
   - **Custom Build Command:**
     ```bash
     npm ci && npm --prefix admin-ui ci && npx --no-install prisma generate && npm run build
     ```
   - **Custom Start Command:**
     ```bash
     npx --no-install prisma migrate deploy && npm run start:prod
     ```
   - **Node.js Runtime Version (`zstd` Requirement for Phases H–I Archiving):** Patient admission archiving calls Node's built-in `zlib.zstdCompressSync` / `zstdDecompressSync` (**requires Node `22.15+` or `24 LTS`**). `apps/backend/package.json` declares `"engines": { "node": ">=22.15.0" }`, and for production parity we still recommend setting `NIXPACKS_NODE_VERSION=24` in Railway Variables (or confirming Railway's build/runtime logs report Node `>= 22.15` / `24.x`) before testing **Archive Dossier to B2** or **Restore**.
   - **Healthcheck Path:** `/api/v1/health`
4. Generate a public HTTPS domain for the Backend service in Railway (**Settings → Networking → Generate Domain**, e.g. `https://bsf-api-preprod.up.railway.app`).
5. Add **all** required Backend environment variables in Railway (**Variables** tab):

| Variable | What to Put (Phase 1 Pre-Production) | Notes |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Disables `/api/docs` Swagger & enables secure cookies |
| `PORT` | `4000` | Or leave Railway's injected `PORT` if `PORT` matches Networking port |
| `APP_URL` | `https://<your-railway-domain>` | Exact Railway HTTPS URL (no trailing `/`) |
| `DATABASE_URL` | External Free Asia Managed Postgres URL (from Step 1.2) | Supabase IPv4 Session Pooler (`:5432`, `?sslmode=require&uselibpqcompat=true`) or Prisma Postgres pooled URL |
| `DIRECT_URL` | *(Optional)* Direct / Session URL for Prisma CLI | Required if `DATABASE_URL` uses Prisma Postgres `pooled.db.prisma.io` (`DIRECT_URL` = `db.prisma.io`) or Supabase Transaction Pooler `:6543` |
| `FRONTEND_ORIGIN` | `https://<your-vercel-domain>` | Placeholder first (`http://localhost:3000`), update immediately after Step 1.3! |
| `SESSION_SECRET` | `<64-char hex key #1>` | Generated in Section 3.3 |
| `PREVIEW_SECRET` | `<64-char hex key #2>` | Must match Vercel `PREVIEW_SECRET` exactly |
| `REVALIDATE_WEBHOOK_URL` | `https://<your-vercel-domain>/api/revalidate` | Update immediately after Step 1.3! |
| `REVALIDATE_SECRET` | `<64-char hex key #3>` | Must match Vercel `REVALIDATE_SECRET` exactly |
| `STORAGE_ENDPOINT` | From Step 1.1 | S3 API endpoint URL |
| `STORAGE_REGION` | From Step 1.1 | `ap-northeast-1` (Tokyo Pre-Prod Supabase) or `auto` |
| `STORAGE_BUCKET` | `bsf-preprod-media` | Pre-Prod **public** CMS media bucket name |
| `STORAGE_INVOICE_BUCKET` *(Step 64 + #5)* | `bsf-preprod-invoices` | Strictly **private** Pre-Prod invoice PDF & `patient-photos/` bucket |
| `STORAGE_INVOICE_PRESIGN_TTL_SECONDS` *(Optional)* | `180` | Presigned URL TTL in seconds (valid `60–300`; defaults to `180`) |
| `ADMISSION_ARCHIVE_S3_BUCKET` *(Phases H–J)* | `bsf-patient-admission-archive-preprod` | Strictly **private** Backblaze B2 bucket for encrypted `.sql.zst.enc` admission archives & finance cleanups |
| `ADMISSION_ARCHIVE_S3_ENDPOINT` *(Phases H–J)* | `https://s3.<region>.backblazeb2.com` *(from §4.2 item 3b — **do not omit**, or falls back to `BACKUP_S3_ENDPOINT` / `STORAGE_ENDPOINT`)* | B2 S3 API endpoint for `bsf-patient-admission-archive-preprod` |
| `ADMISSION_ARCHIVE_S3_REGION` *(Phases H–J)* | e.g. `us-west-004` *(**do not omit**)* | B2 region shown on your `bsf-patient-admission-archive-preprod` bucket |
| `ADMISSION_ARCHIVE_S3_ACCESS_KEY` / `ADMISSION_ARCHIVE_S3_SECRET_KEY` *(Phases H–J)* | B2 App Key scoped strictly to `bsf-patient-admission-archive-preprod` *(**do not omit**)* | Dedicated isolated B2 archive key shared across Railway + GitHub `preprod` Environment |
| `ADMISSION_ARCHIVE_ENCRYPTION_KEY` *(Phases H–J)* | `<64-char hex key #5>` *(separate from `BACKUP_ENCRYPTION_KEY` — **do not omit**)* | Client-side AES-256-GCM key (`BSFARC01`) encrypting patient admission & finance archives |
| `BSF_ACTIVE_TARGET_ENVIRONMENT` *(Strict)* | `preprod` | Explicitly pins backend archive/finance storage checks to `preprod` (never rely on bucket substring matching) |
| `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` *(Optional)* | Direct or Supabase Session Pooler **`:5432`** URI | Dedicated session-capable PostgreSQL connection for global advisory lock `(20261224, 1)` (**never `:6543` / `pgbouncer=true`**; falls back to `DIRECT_URL` → `DATABASE_URL`) |
| `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES` / `FINANCE_ARCHIVE_MAX_OBJECT_BYTES` *(Optional)* | `67108864` (`64 MiB`) | Per-category encrypted archive byte ceiling (valid `1 MiB–512 MiB`; separate from 15 MiB PDF cap) |
| `STORAGE_ACCESS_KEY` | From Step 1.1 | Storage key ID |
| `STORAGE_SECRET_KEY` | From Step 1.1 | Storage secret key |
| `STORAGE_PUBLIC_BASE_URL` | From Step 1.1 | Public CDN URL for `bsf-preprod-media` (no trailing `/`) |
| `GITHUB_ACTIONS_DISPATCH_TOKEN` *(Step 64)* | Fine-grained PAT (`Actions: Read & Write` on this repo only) | Lets Railway Admin UI trigger GitHub Actions statement/email workers cleanly without exposing token to browser |
| `GITHUB_REPOSITORY_OWNER` *(Step 64)* | `SayokChoudhury` | Required GitHub username/org so backend `workflow_dispatch` does not report unconfigured |
| `GITHUB_REPOSITORY_NAME` *(Step 64)* | `BSF_Website` | Target GitHub repository name |
| `GITHUB_WORKFLOW_REF` *(Step 64)* | `master` | Branch containing `.github/workflows/financial-*.yml` |
| `GITHUB_TARGET_ENVIRONMENT` *(Step 64)* | `preprod` | **CRITICAL:** Explicitly set `preprod` on Railway so `NODE_ENV=production` does not default worker dispatches to `production`! |
| `GITHUB_STATEMENT_WORKFLOW_FILE` *(Step 64)* | `financial-statement-worker.yml` | Default statement PDF worker workflow filename |
| `GITHUB_EMAIL_WORKFLOW_FILE` *(Step 64)* | `financial-email-worker.yml` | Default email delivery worker workflow filename |
| `RESEND_DAILY_SEND_LIMIT` *(Step 64)* | `90` | Auto-defers recipients #91+ across UTC midnight within Resend Free's `100/day` limit |
| `RESEND_WEBHOOK_SECRET` *(Optional)* | `whsec_...` *(from Resend Webhooks)* | Optional Svix HMAC secret for `/api/v1/webhooks/email/resend` (`ACCEPTED` → `DELIVERED` / `BOUNCED` tracking) |
| `MAIL_PROVIDER` | `resend` | Required in production; routes all mail over HTTPS API |
| `RESEND_API_KEY` | `re_your_actual_api_key` | Resend Sending API key (server-side only; never in Git) |
| `MAIL_FROM` | `Bolpur Shanti Foundation <onboarding@resend.dev>` | Temporary pre-prod testing sender (do **not** use `@gmail.com`) |
| `ADMIN_NOTIFICATION_EMAIL` | `<your_resend_account_email@gmail.com>` | Must match your Resend account email while using `onboarding@resend.dev` |
| `MAIL_REPLY_TO` | *(Optional)* `<your_resend_account_email@gmail.com>` | Optional reply-to fallback (visitor `replyTo` takes precedence if set) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | *(Omitted / Not Required)* | Not needed when `MAIL_PROVIDER=resend` (Railway blocks SMTP ports) |

   **Example Railway Email Environment Block (Pre-Production, No Custom Domain Required):**
   ```env
   MAIL_PROVIDER=resend
   RESEND_API_KEY=re_your_actual_api_key
   MAIL_FROM=Bolpur Shanti Foundation <onboarding@resend.dev>
   ADMIN_NOTIFICATION_EMAIL=my_resend_account_email@gmail.com
   ```
| `INITIAL_SUPER_ADMIN_EMAIL` | e.g. `superadmin@<domain>` | Used for first seed only |
| `INITIAL_SUPER_ADMIN_PASSWORD` | Temporary strong 12+ char password | Change inside `/admin` immediately after seeding! |
| `NIXPACKS_NODE_VERSION` *(Optional — Railway Platform)* | `24` | Ensures Node `22.15+` / `24 LTS` for native `zlib.zstdCompressSync` archiving |
| `TRUST_PROXY_HOPS` / `PG_POOL_MAX` / `SHARP_MEMORY_CACHE_MB` / `SHARP_CONCURRENCY` / `DB_KEEPALIVE_INTERVAL_MINUTES` *(Optional)* | Defaults: `1` / `5` / `20` / `1` / `0` | Safe defaults built into `env.schema.ts`; set explicitly only if tuning Railway runtime |
| `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` *(Optional)* | *(Unset unless using `@nestjs/observe`)* | Optional NestJS Observe telemetry keys (`app.module.ts`); omit if unused |

6. Deploy the Backend on Railway and wait for the green **Healthy** badge (`GET https://<your-railway-domain>/api/v1/health` returns `200 OK` with `"db": "up"`).
7. **Apply Migrations (If Needed) & Run One-Time Database Seed:**
   - Using the Railway CLI (`railway login`, `railway link` inside `apps/backend`; on Windows PowerShell use `railway.cmd` if `railway.ps1` is blocked by execution policy), first confirm all migrations have been applied to the active `DATABASE_URL` (especially after switching `DATABASE_URL` to a brand-new Supabase database before Railway finishes redeploying):
     ```bash
     railway.cmd run npx --no-install prisma migrate status
     railway.cmd run npx --no-install prisma migrate deploy
     railway.cmd run npx --no-install prisma db seed
     ```
   - *(Running `prisma db seed` before `prisma migrate deploy` on an empty database fails with `P2021: The table public.permissions does not exist in the current database`.)*
   - *(Upgrading an existing Pre-Prod DB with legacy `admissions/patients/*` photos `#5`)* Run a one-time dry-run first, then execute to copy existing patient portraits into private `bsf-preprod-invoices/patient-photos/`:
     ```bash
     railway.cmd run npm run migrate:patient-photos -- --dry-run
     railway.cmd run npm run migrate:patient-photos -- --execute
     ```
     *(Once confirmed working in `/admin/admissions`, add `--delete-legacy` to remove old unmigrated copies from `bsf-preprod-media`.)*
   - Open `https://<your-railway-domain>/admin/login` in your browser, log in with `INITIAL_SUPER_ADMIN_EMAIL` and `INITIAL_SUPER_ADMIN_PASSWORD`, and **immediately change/rotate the Super Admin password** via user settings or password reset.

---

### 4.4 Step 1.3 — Deploy Public Website on Vercel & Cross-Link URLs

1. Log in to **Vercel** (`https://vercel.com`) → **Add New Project** → import the same GitHub repository (`BSF_Website`).
2. Configure Project Settings:
   - **Root Directory:** `apps/frontend`
   - **Framework Preset:** `Next.js` (keep default build/install commands `npm install` and `npm run build`).
   - *(Optional Ignored Build Step)*: Only build when `apps/frontend` changes (`git diff HEAD^ HEAD --quiet -- .` inside `apps/frontend`).
3. Add **all** Frontend environment variables in Vercel (**Settings → Environment Variables**, apply to Production/Preview):

| Variable | What to Put (Phase 1 Pre-Production) | Notes |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SITE_URL` | `https://<your-vercel-app>.vercel.app` | Update to exact Vercel URL once assigned |
| `API_BASE_URL` | `https://<your-railway-domain>` | Exact Railway URL (no trailing `/`) |
| `NEXT_PUBLIC_API_URL` | `https://<your-railway-domain>` | Exact Railway URL (no trailing `/`) |
| `REVALIDATE_SECRET` | `<64-char hex key #3>` | **Exact match** with Railway `REVALIDATE_SECRET` |
| `PREVIEW_SECRET` | `<64-char hex key #2>` | **Exact match** with Railway `PREVIEW_SECRET` |
| `NEXT_PUBLIC_STORAGE_BASE_URL` | *(Optional)* Same as `STORAGE_PUBLIC_BASE_URL` | Required only if using a custom media CDN domain outside `*.r2.dev` / `*.supabase.co` |

4. Click **Deploy**. Copy the live Vercel URL (`https://<your-vercel-app>.vercel.app`).
5. **Important Cross-Link Step:**
   - In **Vercel**, confirm `NEXT_PUBLIC_SITE_URL` matches the exact assigned `.vercel.app` URL (redeploy if you edited it after the first deploy).
   - Go back to **Railway → Backend Variables** and set:
     - `FRONTEND_ORIGIN=https://<your-vercel-app>.vercel.app` *(exact match, HTTPS, no trailing slash)*
     - `REVALIDATE_WEBHOOK_URL=https://<your-vercel-app>.vercel.app/api/revalidate`
   - Trigger a **Redeploy** on Railway so CORS and revalidation use the live Vercel URL.

6. **Step 1.3b — Create Fine-Grained GitHub PAT & Configure GitHub Actions Secrets (Keepalive, Backups & Financial Workers):**
   1. **Create `GITHUB_ACTIONS_DISPATCH_TOKEN` (lets Admin UI buttons trigger GitHub Actions workers automatically):**
      - Open GitHub → top-right profile icon → **Settings** → left sidebar bottom **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
      - Token name: `bsf-workflow-dispatch` | **Expiration:** e.g. 90 days or 1 year *(mark a calendar reminder to renew before expiry!)*.
      - **Repository access:** select **Only select repositories** → pick **`SayokChoudhury/BSF_Website`**.
      - Expand **Repository permissions** → set **Actions** to **Read and write** *(leave everything else No access)* → click **Generate token** → paste into Railway Variable `GITHUB_ACTIONS_DISPATCH_TOKEN` (and later VPS `.env`).
   2. **Add Secrets & Variables in GitHub (`github.com/SayokChoudhury/BSF_Website` → *Settings* → *Secrets and variables* → *Actions*):**
      - **Under *Repository secrets* & *Repository variables*** *(used by `db-keepalive.yml`, `db-backup.yml`, and `db-restore-drill.yml`, which do not scope by `environment:`)*:
        - Secret `BACKEND_HEALTH_URL`: `https://<your-railway-domain>/api/v1/health` *(or set under Repository Variables)*
        - Variable `BSF_ACTIVE_TARGET_ENVIRONMENT`: `preprod` *(routes scheduled financial crons to `preprod` during Phase 1)*
        - Secrets `BACKUP_DATABASE_URL` *(Pre-Prod Supabase IPv4 Session Pooler `:5432` URL during Phase 1 testing — switch to Prod DB in Phase 2)*, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET` (`bsf-db-backups-preprod` for Phase 1 Pre-Prod — create a separate `bsf-db-backups-prod` bucket in Phase 2), `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY` *(created in **§4.2 item 3a** for Pre-Prod and **§5.4** for Prod)*
        - *(Optional Repository Variables for `db-backup.yml` — defaults shown):* `BACKUP_KEY_PREFIX=backups/postgres`, `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1`
      - **Under *Settings* → *Environments* → click *New environment* → name it `preprod`** *(used by `financial-*.yml`, `storage-usage-monitor.yml`, `invoice-retention-purge.yml`, `admission-archive-reconcile.yml`, and `finance-retention-cleanup.yml`)*:
        - Secret `BSF_DATABASE_URL`: Pre-Prod Supabase IPv4 Session Pooler `:5432` URL (`?sslmode=require&uselibpqcompat=true`)
        - Secret `BSF_SUPABASE_S3_ENDPOINT`: Pre-Prod `https://<PREPROD_REF>.storage.supabase.co/storage/v1/s3`
        - Secret `BSF_SUPABASE_S3_REGION`: `ap-northeast-1`
        - Secret `BSF_SUPABASE_S3_ACCESS_KEY_ID` & `BSF_SUPABASE_S3_SECRET_ACCESS_KEY`
        - Secret `BSF_SUPABASE_INVOICE_BUCKET`: `bsf-preprod-invoices` *(private bucket — also stores `patient-photos/`)*
        - Secret `BSF_SUPABASE_MEDIA_BUCKET`: `bsf-preprod-media`
        - Secret `BSF_EMAIL_PROVIDER`: `resend`
        - Secret `BSF_RESEND_API_KEY`: `re_...`
        - Secret `BSF_MAIL_FROM`: `Bolpur Shanti Foundation <onboarding@resend.dev>` *(stored as an Environment **Secret** — read by both `financial-email-worker.yml` and `storage-usage-monitor.yml`; Phase 1 testing sender — see §4.2)*
        - Secrets for **Phases H & J (`bsf-patient-admission-archive-preprod` B2 bucket — set all 6 explicitly to avoid `BACKUP_*` fallback!)**: `ADMISSION_ARCHIVE_ENCRYPTION_KEY`, `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET=bsf-patient-admission-archive-preprod`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`
        - *(Optional Environment Variables / Secrets)* `DIRECT_URL` & `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` *(session-capable `:5432` URI for global advisory lock — never `:6543`)*, `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `FINANCE_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=false` *(keep `false` so missing secrets fail loudly instead of silently skipping)*, `BSF_MAIL_REPLY_TO` *(optional reply-to address for statement emails)*, `RESEND_DAILY_SEND_LIMIT=90`, `DATABASE_STORAGE_LIMIT_MB=500`, `OBJECT_STORAGE_LIMIT_MB=1000`, `STORAGE_MONITOR_COOLDOWN_HOURS=24`, `FINANCE_B2_ARCHIVE_RETENTION_MONTHS=24` *(set `72`/`84` for 6–7 yr statutory accounting retention)*, `FINANCE_CLEANUP_DRY_RUN=true` *(set `false` only when ready for scheduled live monthly finance archiving & cleanup)*

---

### 4.5 Step 1.4 — Phase 1 Verification Checklist & Sign-Off Gate

> **Rule:** Do **not** move to Phase 2 (Hostinger KVM 1 VPS) until every checkbox below passes and stakeholders sign off.

#### Automated & Live Pre-Production Checks
- [ ] **Backend Health & Security:**
  - `GET https://<railway-domain>/api/v1/health` returns `200 OK` with `db: "up"`.
  - `https://<railway-domain>/api/docs` is **not** publicly accessible (`404` because `NODE_ENV=production`).
- [ ] **Public Pages & Navigation (on Vercel URL):**
  - All core pages load with HTTPS padlock and zero browser Console/CORS errors: `/`, `/about`, `/services`, `/process`, `/enquire`, `/team`, `/gallery`, `/announcements`, `/donate`, `/blog`, `/contact`, `/faq`, `/privacy-policy`, `/terms`.
  - `/process` displays the medical assessment disclaimer.
  - `/donate` hides bank details when `bankDetailsAuthorized` is `false`.
  - `/sitemap.xml` and `/robots.txt` load cleanly with the Vercel domain URLs.
- [ ] **End-to-End Enquiry & Password-Reset Email Testing (Resend Pre-Production):**
  - **Admission Enquiry Alert:** Submit a test enquiry on `/enquire` with consent checked → confirmation code (`BSF-2026-...`) displays, PostgreSQL saves the row, and the PII-free notification email arrives in `ADMIN_NOTIFICATION_EMAIL` (your Resend account owner inbox).
  - **Administrator Password Reset:** Seed or create a test admin user whose email matches your **Resend account owner email** (remember `onboarding@resend.dev` rejects arbitrary external addresses before domain verification). Request a reset at `/admin/forgot-password` → verify the email arrives with a working 20-minute link and old sessions are revoked after reset. *(Testing password-reset delivery to arbitrary external emails is deferred until custom domain verification in Production; mocked SDK unit tests cover arbitrary recipients in CI.)*
  - **Resend API Acceptance & Logs:** Inspect Railway backend logs (`Password reset email accepted by provider=resend id=<resend_email_id>` / `New enquiry alert accepted ... provider=resend id=<resend_email_id>`) and the Resend Dashboard **Emails** log to distinguish API acceptance (`data.id`) from actual inbox delivery/bounce status.
  - **Resend Error Resilience:** Confirm that if Resend rejects a request (e.g. intentionally testing a temporary bad recipient or simulated error), `POST /api/v1/enquiries` still saves to PostgreSQL and returns `201 Created`, and `/admin/auth/forgot-password` still logs diagnostics safely without leaking `RESEND_API_KEY` or reset tokens.
  - Log in at `https://<railway-domain>/admin/login`, find the test enquiry in `/admin/enquiries`, add a follow-up note, change status, verify persistence, and mark/close the test enquiry cleanly.
- [ ] **CMS Publish, Preview & Media Upload:**
  - Upload a test image in `/admin/media` with `altText` → verify it converts to WebP, loads from `STORAGE_PUBLIC_BASE_URL`, and appears on the Vercel public site cleanly.
  - Create a draft page/announcement update → click **Preview** → opens `/api/preview?token=...` on Vercel and shows draft safely.
  - Click **Publish** → verify the public Vercel page reflects the change within seconds (on-demand `/api/revalidate` worked), then clean up test data.
- [ ] **RBAC Verification:**
  - Test login permissions across `SUPER_ADMIN`, `ADMIN`, `CONTENT_MANAGER`, and `ENQUIRY_MANAGER` (confirm `CONTENT_MANAGER` cannot access `/admin/enquiries` or `/admin/users`, etc.).
- [ ] **GitHub Actions Keepalive, Backblaze B2 Backup & Financial Statement/Email Pipeline (Pre-Production):**
  - **Keepalive Poller:** Manually run `.github/workflows/db-keepalive.yml` (`workflow_dispatch`) → confirm it calls `https://<railway-domain>/api/v1/health` and sees `"db":"up"`.
  - **Encrypted Database Backup & Restore Drill:** Manually run `.github/workflows/db-backup.yml` → confirm encrypted `.dump.enc` + `.meta.json` appear in private Backblaze B2 bucket `bsf-db-backups-preprod`; then run `.github/workflows/db-restore-drill.yml` → confirm clean restore into ephemeral Postgres and `prisma migrate status`.
  - **Statement PDF Worker & Supabase Private Storage (`bsf-preprod-invoices`):** Set **Invoice Signatory (Authority)** under `/admin/settings` → **Identity & Logo** using the **Name of Authority**, **Designation**, and **Signature of the Authority** fields (for the `SF-REP-04` PDF footer); verify that the designation appears on its own line directly below the name. Add a synthetic test patient in `https://<railway-domain>/admin/admissions` with `guardianEmail` set to your **Resend account owner email** (required while using `onboarding@resend.dev`) and click **Verify Guardian Email**. Record a sample bill/advance in `/admin/finance`, trigger **Queue Archived PDF** in `/admin/finance/statements` → confirm `financial-statement-worker.yml` runs on GitHub Actions, PDF uploads to private `bsf-preprod-invoices`, and **PDF** download returns a `60–300s` presigned URL.
  - **Email Campaign Delivery (& Optional Webhook):** In `/admin/finance/campaigns`, create & send a campaign from the completed Pre-Prod batch → confirm `financial-email-worker.yml` dispatches, your Resend owner inbox receives the attached PDF, and `/admin/finance/delivery-logs` updates cleanly. *(If `RESEND_WEBHOOK_SECRET` is configured, verify `/api/v1/webhooks/email/resend` updates `ACCEPTED` → `DELIVERED`.)*
  - **Manual Monthly Scheduler Pipeline (`financial-statement-scheduler.yml` & `financial-email-scheduler.yml`):** Follow **§6.2.7 F** to verify end-to-end auto-chaining before Phase 1 Sign-Off:
    1. Ensure `BSF_ACTIVE_TARGET_ENVIRONMENT=preprod` in GitHub Repository Variables, confirm your synthetic verified-guardian test patient has previous IST calendar month activity, and ensure no existing active `MONTHLY:<prevYearMonth>` batch exists in `/admin/finance/batches`.
    2. In GitHub **Actions** → **Financial Statement Monthly Scheduler (IST)** (`financial-statement-scheduler.yml`) → **Run workflow** (`target_environment=preprod`) → confirm `worker:monthly-reconcile` creates the batch and automatically triggers `financial-statement-worker.yml` when `pending_jobs != '0'` (uploading `<PATIENT_NAME>_<PATIENT_ID>_<YYYY-MM>_v1.pdf` to `bsf-preprod-invoices`).
    3. Once the batch is `COMPLETED`, run **Financial Email Monthly Dispatcher (IST)** (`financial-email-scheduler.yml`, `target_environment=preprod`) → confirm `worker:email-reconcile` auto-triggers `financial-email-worker.yml` when `pending_emails != '0'`, delivers the Guardian-addressed email to your Resend owner inbox, and clean up the synthetic batch/campaign from `/admin/finance/batches` & `/admin/finance/campaigns`.
- [ ] **Phases C–J New Feature & Dry-Run Verification (Phase K Gate on Pre-Production):**
  - **Announcement Banner (`Phase D.1`):** Enable a test banner with an uploaded image in `/admin/settings` → verify the crisp right-aligned thumbnail renders on the Vercel homepage without opacity wash obscuring it, then restore the banner setting.
  - **Private Patient Photo & Date Validation (`Phases D.2 & H`):** Upload a patient portrait in `/admin/admissions` → confirm browser loads via `/api/v1/admin/admissions/<name>/photo` behind login and unauthenticated requests return `401`. Try saving `Discharged` without `Discharge Date` or with `Discharge Date < Admission Date` → confirm clear validation error; resolve any `NEEDS_REVIEW` banner if flagged on older test records.
  - **Outstanding Dues Report (`Phase C`):** Open `/admin/finance/overview` → verify `Total Outstanding (> ₹0)` tab filters strictly positive dues, test **Email Report to Super Admin**, and confirm a second click within 5 minutes returns the polite cooldown warning (`409`).
  - **B2 Admission Archive Viewer & Restore (`Phases H–I`):** First confirm Railway runtime logs show Node `>= 22.15` (ideally `24.x` for native `zlib.zstdCompressSync`). On a synthetic `Discharged` patient (0 pending dues, valid `dischargeDate`), click **Archive Dossier to B2** → confirm it disappears from `/admin/admissions`, appears in `/admin/admissions/archives`, decrypts read-only on **View Dossier**, and restores cleanly back to `/admin/admissions` on **Restore** (deleting B2 files post-verify).
  - **Safe `DRY_RUN=true` GitHub Actions Checks (`Phases E, F, G, H, J`):** Manually dispatch `storage-usage-monitor.yml`, `invoice-retention-purge.yml` (`dry_run=true`), `admission-archive-reconcile.yml` (`dry_run=true`), `finance-retention-cleanup.yml` (`dry_run=true`), and `db-backup.yml` (`5` daily + `1` monthly retention) targeting `preprod`, confirming zero-PII JSON logs and green exit codes. *(Note: `storage-usage-monitor.yml` sends quota alert emails to all active `SUPER_ADMIN` user emails in the DB — while using `onboarding@resend.dev` in Pre-Prod, ensure the test `SUPER_ADMIN` email matches your Resend account owner email if testing alert delivery.)*
- [ ] **Production-Hardening & Archive Concurrency Sign-Off Gate (`2026-12-25`):**
  - Complete **all** applicable Pre-Production checkboxes in **Additional Manual Verification & Sign-Off Flows (Pre-Production → Production)** at the end of this runbook before marking Phase 1 `Approved` (includes live `bsf_test_db` advisory-lock tests, migration `20261228000000_add_webhook_events`, real B2 versioned deletion proof, two-tab HTTP `409` busy modal, Resend webhook replay test, `archive-recovery-drill.yml`, and fail-loud CI checks).
- [ ] **Stakeholder Content Review:**
  - Stakeholders reviewed layout, mobile responsiveness, calming design, ethical disclaimers, and placeholder vs verified foundation copy (`INF-01`–`INF-05`).

#### Phase 1 Sign-Off Record

| Role | Name | Verification Date | Status (`Approved` / `Changes Needed`) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Technical Lead / Developer** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |
| **Bolpur Shanti Foundation Reviewer** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |

---

## 5. PHASE 2: PRODUCTION DEPLOYMENT (HOSTINGER KVM 1 VIRTUAL PRIVATE SERVER)

> **Entry Gate:** Start Phase 2 **only after Phase 1 Sign-Off is marked `Approved`** and verified foundation content/policies (`INF-01`–`INF-05`) are ready or approved for CMS entry.

### 5.1 Hostinger KVM 1 Production Deployment Profile (1 vCPU / 4 GB RAM)

In Phase 1, Vercel and Railway managed Node.js, routing, and SSL automatically. In Phase 2, **Hostinger KVM 1** provides one Ubuntu virtual server for the public frontend, backend API, and Admin Portal. The selected target is **1 vCPU, 4 GB RAM, 50 GB NVMe storage, 4 TB monthly bandwidth, 1 Gbps port speed, and 1 dedicated IPv4 + 1 IPv6 address**. Select the **India (Mumbai)** server location during Hostinger checkout/hPanel provisioning if it is available for the selected KVM 1 offer. Confirm the final plan specifications and location in checkout before payment; provider offers can change.

- **Target Host Specification:** Ubuntu 24.04 LTS (64-bit) on Hostinger KVM 1 — **1 vCPU, 4 GB RAM, 50 GB NVMe, 4 TB bandwidth**. Hostinger includes free automated **weekly VPS backups** (retaining the **2 most recent weekly backups**; each new backup overwrites the oldest) and manual **Snapshots** in hPanel (**Backups & Monitoring**). Treat those as supplementary convenience copies only — not a replacement for the encrypted PostgreSQL backups and object-storage recovery procedures in this runbook. Hostinger also offers optional **Monarx** malware detection in hPanel (**Security → Malware Scanner**; detection is included, while automated cleanup may require an upgrade). See the [official Hostinger India VPS plan](https://www.hostinger.com/in/vps/linux-hosting) for the current KVM 1 offer and confirm specifications, location, and billing at checkout.
- **Expected Live RAM Budget (documented estimate, not a live measurement):**

  | Component | Estimated Steady RAM | How We Keep It Small |
  | :--- | :--- | :--- |
  | **Ubuntu OS + Nginx + Certbot** | ~220–300 MB | Single Nginx worker (`worker_processes 1;`) + gzip enabled (enable `gzip_types` in `/etc/nginx/nginx.conf` for JSON/CSS/JS/SVG) |
  | **`bsf-backend` (NestJS + `/admin`)** | ~160–240 MB | Direct `node dist/main.js`, `--max-old-space-size=768`, `PG_POOL_MAX=5`, `SHARP_CONCURRENCY=1`, `SHARP_MEMORY_CACHE_MB=50` |
  | **`bsf-frontend` (Next.js SSR/ISR)** | ~150–250 MB | Direct `next start` binary, `--max-old-space-size=512`, optional `NEXT_IMAGE_UNOPTIMIZED=true` |
  | **Database (Managed PostgreSQL)** | **0 MB on VPS** | Hosted externally on Free Asia Managed Postgres; no local PostgreSQL or backup load on VPS |
  | **Total Running Footprint** | **~530–790 MB** | Leaves roughly **3 GB physical RAM headroom** before transient spikes and OS cache |

- **Critical CPU Rule for 1 vCPU:** RAM is improved over the former GoDaddy 2 GB target, but the VPS still has only one vCPU. Keep PM2 at one fork-mode instance per app, keep Sharp concurrency at 1, run builds and maintenance jobs sequentially, and do not run large archive/restore batches concurrently with peak traffic. A 1–2 GB swap file is optional emergency protection, not additional usable RAM and not a substitute for capacity planning.

- **Web Front Door (Nginx + Certbot):** Nginx listens on HTTPS (`443`) and HTTP (`80`), automatically renews free **Let's Encrypt SSL** certificates, and routes traffic cleanly by domain name:
  - `https://<foundation-domain>` and `https://www.<foundation-domain>` → Public Frontend (`127.0.0.1:3000`)
  - `https://admin.<foundation-domain>` → Backend API + Admin Portal (`127.0.0.1:4000`)
- **24/7 App Manager (PM2):** Runs both Node.js apps directly (without extra `npm` wrapper processes) using the root [`ecosystem.config.cjs`](file:///d:/BSF%20Website/ecosystem.config.cjs) file and auto-starts them on reboot.
- **Database & Media Safety:**
  - **Media** stays in a dedicated **Production Object Storage bucket** (`bsf-prod-media` on **Supabase Storage** in Mumbai/Singapore — `$0`, **no credit card required** — or Cloudflare R2 if a card is used later) so images are CDN-cached and safe even if the VPS disk is rebuilt.
  - **PostgreSQL Database (External Managed Asia Service — Retain This Architecture):** Use a dedicated **Production** database project (separate from Phase 1) on **Supabase Free Tier** (Mumbai `ap-south-1` or Singapore `ap-southeast-1`, **no credit card**) or **Prisma Postgres Free Tier** (Singapore `ap-southeast-1`, **no credit card**). Local PostgreSQL is **not** installed on the VPS — saving ~200–300 MB RAM/CPU and offloading automated backups to GitHub Actions (§6.2.6).

```mermaid
flowchart LR
    Visitors["Public Visitors (HTTPS)"] -->|"https://foundation-domain"| Nginx["Nginx Reverse Proxy + SSL (Ports 80/443)"]
    Staff["Foundation Admins (HTTPS)"] -->|"https://admin.foundation-domain"| Nginx

    subgraph VPS["Hostinger KVM 1 Ubuntu 24.04 VPS (UFW Firewall: 22, 80, 443 only — App Host Only)"]
        Nginx -->|"127.0.0.1:3000"| FE["PM2: bsf-frontend (Next.js)"]
        Nginx -->|"127.0.0.1:4000"| BE["PM2: bsf-backend (NestJS + /admin)"]
        FE <-->|"API & Revalidate"| BE
    end

    BE -->|"IPv4 TLS + PG_POOL_MAX=5"| ManagedDB["Separate Free Asia Managed DB (Supabase / Prisma Postgres — Prod Project)"]
    GH["GitHub Actions (Step 62 Keepalive + Step 63 Nightly pg_dump)"] -->|"IPv4 Session/Direct TLS"| ManagedDB
    GH -->|"AES-256-GCM .dump.enc"| B2["Private Backblaze B2 Bucket (10 GB Free, No Card)"]
    BE --> ProdR2["Production Object Storage (bsf-prod-media)"]
    BE --> ProdResend["Resend HTTPS Email API (Verified Domain: SPF + DKIM + DMARC)"]
```

---

### 5.2 Step 2.1 — Point the Authoritative DNS Zone to Hostinger

Point the authoritative DNS records for `<foundation-domain>` (for example, `bolpurshantifoundation.org`) to the **Hostinger KVM 1 public IPv4 address** (`<VPS_PUBLIC_IP>`). Edit the DNS zone wherever the domain's **current nameservers** are hosted. If the domain still uses GoDaddy nameservers, make the changes in GoDaddy **Domain Control Center → DNS Management**; otherwise use the authoritative DNS provider's dashboard. **The domain does not need to be transferred to Hostinger.**

| Record Type | Name / Host | Value | Purpose |
| :--- | :--- | :--- | :--- |
| `A` | `@` | `<VPS_PUBLIC_IP>` | Main public website (`https://<foundation-domain>`) |
| `CNAME` *(preferred where supported)* | `www` | `@` *(or bare `<foundation-domain>` if `@` is not accepted)* | `www` host follows the apex domain; alternatively use an `A` record to `<VPS_PUBLIC_IP>` |
| `A` | `admin` | `<VPS_PUBLIC_IP>` | Backend API & Admin Portal (`https://admin.<foundation-domain>`) |
| `TXT` / `CNAME` / `MX` | Per Resend domain verification instructions | SPF, DKIM, and DMARC records for transactional email; manage these at the same authoritative DNS provider |

Keep DNS **IPv4-only** (`A` records only — omit `AAAA` records) unless you also add `listen [::]:80;` to the Nginx server blocks in Step 2.5 before running Certbot. Wait for DNS propagation before running SSL setup in Step 2.5. Keep GoDaddy as the registrar if desired; only the A/CNAME records need to point to Hostinger.

---

### 5.3 Step 2.2 — Prepare & Secure Hostinger KVM 1 (Optional Emergency Swap)

In Hostinger hPanel, open the KVM 1 VPS details, copy its public IPv4 address, and optionally add your SSH public key under **VPS → Settings → SSH keys** (you can also confirm **Backups & Monitoring → Weekly Backups** is enabled and create a manual **Snapshot** before major OS upgrades). Connect from Windows PowerShell with `ssh root@<VPS_PUBLIC_IP>` or use the Hostinger browser terminal/console if provided. Run these steps in order:

1. **Update Ubuntu, Set IST Timezone & Create a Non-Root `deploy` User (Safer than using `root`):**
   ```bash
   apt update && apt upgrade -y
   timedatectl set-timezone Asia/Kolkata
   apt install -y fail2ban unattended-upgrades
   adduser deploy
   usermod -aG sudo deploy
   ```
   *(Enter a strong password for `deploy` when asked; press Enter through full name/room prompts. `Asia/Kolkata` keeps OS/Nginx/PM2 logs aligned with IST schedules, `fail2ban` slows SSH brute-force attempts, and `unattended-upgrades` enables automatic security updates.)*
   - Copy your SSH public key into `/home/deploy/.ssh/authorized_keys` (if you added your key in Hostinger hPanel or already have `/root/.ssh/authorized_keys`):
     ```bash
     mkdir -p /home/deploy/.ssh
     cp /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
     chmod 700 /home/deploy/.ssh
     chmod 600 /home/deploy/.ssh/authorized_keys
     chown -R deploy:deploy /home/deploy/.ssh
     ```
     *(If `/root/.ssh/authorized_keys` does not exist yet, generate a key on Windows PowerShell via `ssh-keygen -t ed25519` and paste the `.pub` line into `/home/deploy/.ssh/authorized_keys`.)*
   - Test opening a **second** PowerShell window with `ssh deploy@<VPS_PUBLIC_IP>` to be 100% sure you can log in as `deploy`, and once confirmed, disable root and password SSH login using a **drop-in config** (on Ubuntu 24.04, files under `/etc/ssh/sshd_config.d/` such as `50-cloud-init.conf` can override edits made only to `/etc/ssh/sshd_config`):
     ```bash
     printf 'PermitRootLogin no\nPasswordAuthentication no\n' | sudo tee /etc/ssh/sshd_config.d/01-bsf-hardening.conf
     sudo sshd -t && sudo systemctl restart ssh
     sudo sshd -T | grep -E '^(permitrootlogin|passwordauthentication)'
     ```
     *(Confirm the output prints `permitrootlogin no` and `passwordauthentication no` before closing your original SSH session. From this point onward, stay logged in as `deploy` and prefix admin commands with `sudo`.)*

2. **Optional: Create a 2 GB Emergency Swap File (Not Required; Configure Only as a Safety Buffer):**
   > **Plain-English Why:** Hostinger KVM 1 includes 4 GB physical RAM. Swap is disk-backed emergency breathing room for unusual memory spikes; it is much slower than RAM and does not add CPU capacity. Keep builds sequential even when swap is enabled.
   ```bash
   sudo fallocate -l 2G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   printf 'vm.swappiness=10\nvm.vfs_cache_pressure=50\n' | sudo tee /etc/sysctl.d/99-bsf-swap.conf
   sudo sysctl --system
   sudo swapon --show && free -h
   ```
   *(Optional — recommended 2 GB emergency swap cushion on 4 GB RAM so builds slow down instead of crashing with `exit code 137`:)*
   ```bash
   sudo fallocate -l 2G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```
   *(Confirm `free -h` reports approximately 4 GB of physical memory. If swap was configured, `swapon --show` should list the 2 GB swap file.)*

3. **Turn On Both Firewalls (Hostinger hPanel Firewall + Ubuntu UFW) — Allow Only SSH, HTTP & HTTPS:**
   - **Hostinger hPanel Cloud Firewall (Network Layer):** In hPanel → **VPS → Security → Firewall**, create/attach a firewall profile allowing incoming TCP ports **`22` (SSH)**, **`80` (HTTP)**, and **`443` (HTTPS)**, then activate it. *(Never enable an hPanel firewall without port `22`, `80`, and `443` allowed — doing so blocks SSH and Certbot SSL renewals.)*
   - **Ubuntu UFW (Server Layer):**
     ```bash
     sudo ufw allow OpenSSH
     sudo ufw allow 'Nginx Full'
     sudo ufw enable
     sudo ufw status
     ```
   *(Never open ports `3000`, `4000`, or `5432` to the public internet—only Nginx on `80`/`443` faces visitors.)*

4. **Install Node.js 24 LTS (or 22.15+ LTS), Git, Nginx, Certbot & PM2:**
   > **Plain-English Why Node 24 LTS:** Patient Admission Archiving uses Node's built-in `zlib.zstdCompressSync` Zstandard compression (**added in Node 22.15+ / stable in Node 24**). Installing Node 24 ensures `/admin` archive & restore buttons work natively without compiling extra C++ tools.
   ```bash
   sudo apt install -y ca-certificates curl gnupg
   curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
   sudo apt install -y nodejs git nginx certbot python3-certbot-nginx build-essential
   sudo npm install -g pm2
   node -v && npm -v && nginx -v && pm2 -v
   ```
   *(Confirm `node -v` prints `v24.x` — or at minimum `v22.15+`. `build-essential` provides C/C++ build tools if `sharp` or `argon2` need native fallbacks.)*

5. **Optional (Recommended): Enable Monarx Malware Scanner in Hostinger hPanel:**
   - Open hPanel → **VPS → Security → Malware Scanner** and install the Monarx detect agent for background file-integrity scanning (detection is included on Hostinger VPS plans; automatic removal may require an upgraded license).

---

### 5.4 Step 2.3 — Provision Production Database, Storage & Email

1. **Separate Free Production Managed PostgreSQL in Asia (No Credit Card Required — Never Hosted on VPS):**
   - **Recommended Option A — Supabase Free Tier (Mumbai `ap-south-1` or Singapore `ap-southeast-1`, No Card):**
     - Create a brand-new **Production** project (`bsf-prod`, completely isolated from Phase 1 `bsf-preprod`).
     - Use the **IPv4 Session Pooler (`:5432`)** connection string (`postgresql://postgres.<PROD_REF>:<URL_ENCODED_PASS>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true`) for both `DATABASE_URL` on the VPS (`PG_POOL_MAX=5`) and `BACKUP_DATABASE_URL` in GitHub Secrets.
     - Keep Step 62 keepalive polling (`.github/workflows/db-keepalive.yml` every 12h) active so Supabase never pauses after 7 days of inactivity.
   - **Option B — Prisma Postgres Free Tier (Singapore `ap-southeast-1`, No Card):**
     - Create a dedicated `bsf-prod` database in `ap-southeast-1`.
     - Set `DATABASE_URL` to the pooled string (`pooled.db.prisma.io`) and `DIRECT_URL` (plus GitHub `BACKUP_DATABASE_URL`) to the direct string (`db.prisma.io?sslmode=require`).
   - *(Local PostgreSQL on the Hostinger KVM 1 VPS is intentionally omitted: keep database operations isolated on managed PostgreSQL and reserve the single CPU core and 4 GB RAM for the application processes; backups continue to run off-VPS in GitHub Actions.)*
2. **Dedicated Production Object Storage Buckets & GitHub `production` Environment:**
   - **Public Media Bucket (`bsf-prod-media`):** Inside your **Production** Supabase project → **Storage → Files → New bucket** → Name = `bsf-prod-media` → turn **Public bucket = ON** (**do not** share Phase 1 `bsf-preprod-media`).
   - **Strictly Private Invoice Bucket (`bsf-prod-invoices`):** In the same Production Supabase project → **New bucket** → Name = `bsf-prod-invoices` → keep **Public bucket = OFF** *(strictly private — served only via `60–300s` presigned URLs)*.
   - **Generate Production S3 Credentials:** Go to **Project Settings → Storage → S3 Access Keys → New access key**, copy the Access Key ID / Secret Access Key, and note the S3 Endpoint (`https://<PROD_REF>.supabase.co/storage/v1/s3`) and Region.
   - **GitHub `production` Environment (`Settings → Environments → New environment → production`):** Add the 10 Production Supabase/Resend secrets (`BSF_DATABASE_URL` via IPv4 Session Pooler `:5432` or Prisma Direct `:5432`, `BSF_SUPABASE_S3_ENDPOINT`, `BSF_SUPABASE_S3_REGION`, `BSF_SUPABASE_S3_ACCESS_KEY_ID`, `BSF_SUPABASE_S3_SECRET_ACCESS_KEY`, `BSF_SUPABASE_INVOICE_BUCKET=bsf-prod-invoices`, `BSF_SUPABASE_MEDIA_BUCKET=bsf-prod-media`, `BSF_EMAIL_PROVIDER=resend`, `BSF_RESEND_API_KEY`, `BSF_MAIL_FROM=Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>`), **plus** the 6 Production Admission/Finance Archive B2 secrets (`ADMISSION_ARCHIVE_ENCRYPTION_KEY`, `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET=bsf-patient-admission-archive-prod`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY` — **mandatory in Production with zero fallback**), and Environment Variables `RESEND_DAILY_SEND_LIMIT=90`, `DATABASE_STORAGE_LIMIT_MB=500`, `OBJECT_STORAGE_LIMIT_MB=1000`, `STORAGE_MONITOR_COOLDOWN_HOURS=24`, `FINANCE_B2_ARCHIVE_RETENTION_MONTHS=24` *(set `72`/`84` for 6–7 yr statutory accounting retention; optional: `DIRECT_URL`, `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` on `:5432` never `:6543`, `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `FINANCE_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=false`, `BSF_MAIL_REPLY_TO`; keep `FINANCE_CLEANUP_DRY_RUN=true` until ready for live scheduled finance cleanup)*.
   - **Dedicated Production Backblaze B2 Buckets (`bsf-db-backups-prod` & `bsf-patient-admission-archive-prod`) & Repository Cutover:**
     1. In Backblaze B2 → **Create a Bucket** → Name = **`bsf-db-backups-prod`** → **Files in Bucket are:** select **Private** → leave **Object Lock** **Disabled** *(required so `db-backup.yml` can prune expired snapshots)* → under **Lifecycle Settings**, set **Keep only the last version of the file** (**do not** reuse Phase 1 `bsf-db-backups-preprod`). Copy the **Endpoint** (`https://s3.<region>.backblazeb2.com` — **no bucket name in hostname, no trailing `/`**; code uses `forcePathStyle: true`) and **Region**, generate a dedicated B2 App Key scoped strictly to `bsf-db-backups-prod` (**Read and Write**; `keyID` → `BACKUP_S3_ACCESS_KEY`, `applicationKey` → `BACKUP_S3_SECRET_KEY`), and update GitHub **Repository secrets** (`BACKUP_DATABASE_URL` → Prod DB, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET=bsf-db-backups-prod`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `BACKUP_ENCRYPTION_KEY` fresh 64-hex key #4), `BACKEND_HEALTH_URL` (`https://admin.<foundation-domain>/api/v1/health`), and Repository variable `BSF_ACTIVE_TARGET_ENVIRONMENT=production`. *(Optional Repository variables `BACKUP_KEY_PREFIX=backups/postgres`, `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1` already match `db-backup.yml` defaults.)*
     2. In Backblaze B2 → **Create a Bucket** → Name = **`bsf-patient-admission-archive-prod`** → **Files in Bucket are:** select **Private** → leave **Object Lock** **Disabled** *(required so **Restore** can delete B2 archive objects post-verify)* → under **Lifecycle Settings**, set **Keep only the last version of the file** (**do not** mix with `bsf-db-backups-prod` or reuse Phase 1 `bsf-patient-admission-archive-preprod`). Copy its **Endpoint** (`https://s3.<region>.backblazeb2.com` — **no bucket name in hostname, no trailing `/`**; code uses `forcePathStyle: true`) and **Region**, generate a dedicated B2 App Key scoped strictly to `bsf-patient-admission-archive-prod` (**Read and Write**; `keyID` → `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `applicationKey` → `ADMISSION_ARCHIVE_S3_SECRET_KEY`), generate a fresh `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, secret #5 — never reuse `BACKUP_ENCRYPTION_KEY`), save both in your password manager, and paste all 6 `ADMISSION_ARCHIVE_*` values explicitly into **both** GitHub `production` Environment AND Hostinger KVM 1 VPS `apps/backend/.env`! *(Production **fails fast** if any of the 6 are missing — no fallback to `BACKUP_*` / `STORAGE_*` is allowed.)*
3. **Production Transactional Email (Resend HTTPS API with Verified Custom Domain) & Error Monitoring (Sentry):**
   - The **exact same Resend HTTPS integration (`MAIL_PROVIDER=resend`)** used on Railway runs on Hostinger KVM 1 VPS with zero code changes and no dependency on the VPS provider's outbound SMTP relays.
   - **Step-by-Step Production Domain Migration in Resend:**
     1. Purchase and register your institutional domain (represented below as `YOUR_VERIFIED_DOMAIN`).
     2. In **Resend Dashboard → Domains → Add Domain**, enter your domain (or a dedicated subdomain such as `mail.YOUR_VERIFIED_DOMAIN`).
     3. Copy the DNS records shown by Resend (**DKIM** `TXT` records, **SPF** `TXT`/`MX` records on the sending subdomain) into your domain's authoritative DNS provider (GoDaddy DNS Management only if the domain still uses GoDaddy nameservers).
     4. Add a **DMARC** `TXT` record (`_dmarc.YOUR_VERIFIED_DOMAIN`, e.g. `v=DMARC1; p=quarantine; rua=mailto:YOUR_GMAIL_ADDRESS`) in that same authoritative DNS zone.
     5. Click **Verify DNS Records** in Resend and wait until DKIM + SPF status show **Verified**.
     6. Create a dedicated **Production Sending API Key** (`YOUR_PRODUCTION_RESEND_API_KEY`) scoped to your verified domain.
     7. Replace `onboarding@resend.dev` in `apps/backend/.env` (and GitHub `production` Environment **Secret** `BSF_MAIL_FROM`) with your verified domain sender:
        ```env
        MAIL_PROVIDER=resend
        RESEND_API_KEY=YOUR_PRODUCTION_RESEND_API_KEY
        MAIL_FROM=Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>
        ADMIN_NOTIFICATION_EMAIL=YOUR_GMAIL_ADDRESS
        MAIL_REPLY_TO=YOUR_GMAIL_ADDRESS
        ```
     8. *(Optional — Delivery/Bounce Webhook)* In **Resend Dashboard → Webhooks → Add Webhook**, register `https://admin.<foundation-domain>/api/v1/webhooks/email/resend` for `email.delivered`, `email.bounced`, `email.complained`, and `email.delivery_delayed`, then store the Signing Secret (`whsec_...`) in `apps/backend/.env` as `RESEND_WEBHOOK_SECRET`.
     9. **Test Delivery to External Recipients:** After domain verification, test both an enquiry alert to `ADMIN_NOTIFICATION_EMAIL` and an admin password-reset email to an external staff address (checking Resend **Emails** delivery events).
   - **Optional Legacy SMTP Provider (`MAIL_PROVIDER=smtp`):** If you ever migrate to a self-managed host that explicitly permits outbound SMTP (`465`/`587`) and requires an SMTP relay, set `MAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, and `ADMIN_NOTIFICATION_EMAIL` (`MailerService` preserves Nodemailer with whitespace-stripped Google App Passwords). Do **not** use `MAIL_PROVIDER=smtp` on Railway Free/Hobby.
   - *(Recommended)* Create two Sentry projects (`bsf-frontend`, `bsf-backend`) with PII scrubbing enabled so phone numbers, emails, and enquiry messages are never logged externally.

---

### 5.5 Step 2.4 — Download Code, Configure `.env` & Build Safely on 1 vCPU / 4 GB RAM

Log in as the `deploy` user on the VPS:

1. **Clone the Repository:**
   ```bash
   sudo mkdir -p /var/www/bsf-website
   sudo chown -R deploy:deploy /var/www/bsf-website
   git clone https://github.com/SayokChoudhury/BSF_Website.git /var/www/bsf-website
   cd /var/www/bsf-website
   ```
2. **Create Production `apps/backend/.env`:**
   - Copy the template: `cp apps/backend/.env.example apps/backend/.env`
   - Open with `nano apps/backend/.env` and fill **freshly generated production secrets** (never copy secrets from local dev or Phase 1; use `Ctrl+O`, `Enter`, `Ctrl+X` to save in `nano`):
     - `NODE_ENV=production`
     - `PORT=4000`
     - `APP_URL=https://admin.<foundation-domain>`
     - `DATABASE_URL=<production PostgreSQL URL from Step 2.3>`
     - `DIRECT_URL=<optional — required only if DATABASE_URL uses Prisma Postgres pooled.db.prisma.io so prisma migrate deploy runs cleanly>`
     - `FRONTEND_ORIGIN=https://<foundation-domain>` *(exact canonical URL — no trailing `/`)*
     - `SESSION_SECRET=<fresh 64-char hex>`
     - `PREVIEW_SECRET=<fresh 64-char hex>`
     - `REVALIDATE_WEBHOOK_URL=https://<foundation-domain>/api/revalidate`
     - `REVALIDATE_SECRET=<fresh 64-char hex>`
     - `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET=bsf-prod-media`, `STORAGE_INVOICE_BUCKET=bsf-prod-invoices` *(private Step 64 invoice & patient-photo bucket)*, `STORAGE_INVOICE_PRESIGN_TTL_SECONDS=180` *(valid `60–300`)*, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_PUBLIC_BASE_URL`
     - `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET=bsf-patient-admission-archive-prod`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY=<fresh 64-char hex, separate from BACKUP_ENCRYPTION_KEY>` *(Phases H–I encrypted `.sql.zst.enc` B2 archive viewer & restore inside `/admin/admissions/archives` — **mandatory in Production with zero fallback** to `BACKUP_*` / `STORAGE_*`)*
     - `BSF_ACTIVE_TARGET_ENVIRONMENT=production` *(**strict**: explicitly pins backend archive/finance isolation to Production; token-boundary bucket matching is only used if omitted)*
     - `ADMISSION_ARCHIVE_LOCK_DATABASE_URL=<optional direct or Supabase Session Pooler :5432 URI>` *(dedicated session-capable Postgres URI for global advisory lock `(20261224, 1)` — **never `:6543` / `pgbouncer=true`**; falls back to `DIRECT_URL` → `DATABASE_URL`)*
     - `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `FINANCE_ARCHIVE_MAX_OBJECT_BYTES=67108864` *(optional per-category encrypted archive caps, default `64 MiB`)*
     - `GITHUB_ACTIONS_DISPATCH_TOKEN=<fine-grained PAT for workflow_dispatch>`, `GITHUB_REPOSITORY_OWNER=SayokChoudhury`, `GITHUB_REPOSITORY_NAME=BSF_Website`, `GITHUB_WORKFLOW_REF=master`, `GITHUB_TARGET_ENVIRONMENT=production`, `GITHUB_STATEMENT_WORKFLOW_FILE=financial-statement-worker.yml`, `GITHUB_EMAIL_WORKFLOW_FILE=financial-email-worker.yml`, `RESEND_DAILY_SEND_LIMIT=90` *(Step 64 off-VPS worker triggers; also switch GitHub Repository Variable `BSF_ACTIVE_TARGET_ENVIRONMENT=production`, Repository Secret `BACKEND_HEALTH_URL=https://admin.<foundation-domain>/api/v1/health`, and `BACKUP_DATABASE_URL` to the Production IPv4 Session/Direct `:5432` URL before Phase 2 go-live!)*
     - `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` *(Optional — only if enabling `@nestjs/observe` telemetry in `app.module.ts`)*
     - `MAIL_PROVIDER=resend`, `RESEND_API_KEY=YOUR_PRODUCTION_RESEND_API_KEY`, `MAIL_FROM=Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>`, `ADMIN_NOTIFICATION_EMAIL=YOUR_GMAIL_ADDRESS`, `MAIL_REPLY_TO=YOUR_GMAIL_ADDRESS` *(optional)*, `RESEND_WEBHOOK_SECRET=whsec_...` *(optional — required if Resend delivery webhooks point to `/api/v1/webhooks/email/resend` for `DELIVERED` / `BOUNCED` tracking)*
     - `INITIAL_SUPER_ADMIN_EMAIL` & temporary `INITIAL_SUPER_ADMIN_PASSWORD` *(min 12 chars)*
     - **Conservative single-vCPU VPS settings (retain defaults unless profiling justifies a change):**
       - `TRUST_PROXY_HOPS=1`
       - `PG_POOL_MAX=5`
       - `SHARP_MEMORY_CACHE_MB=50`
       - `SHARP_CONCURRENCY=1`
       - `DB_KEEPALIVE_INTERVAL_MINUTES=0` *(recommended `0` so GitHub Actions `db-keepalive.yml` handles polling externally)*
   - Lock file permissions: `chmod 600 /var/www/bsf-website/apps/backend/.env`
3. **Install, Build, Migrate & Seed the Backend (One App at a Time + Heap Cap):**
   > **Beginner Tip:** On a 4 GB VPS, `NODE_OPTIONS="--max-old-space-size=1024"` is a conservative heap cap for each build process (and can be raised to `1536`–`2048` if a build ever hits heap limits while PM2 is stopped). Because KVM 1 has only 1 vCPU, build the frontend and backend sequentially and do not run both builds at once. Stop PM2 apps during a production rebuild to avoid competing for CPU and memory.
   ```bash
   cd /var/www/bsf-website/apps/backend
   npm ci --no-audit --no-fund
   npm --prefix admin-ui ci --no-audit --no-fund
   npx --no-install prisma generate
   NODE_OPTIONS="--max-old-space-size=1024" npm run build
   npx --no-install prisma migrate deploy
   npx --no-install prisma db seed
   ```
   *(Run `npx --no-install prisma db seed` **ONLY this one time** on first setup!)*
4. **Create Production `apps/frontend/.env.local` & Build Frontend:**
   - Copy template: `cp /var/www/bsf-website/apps/frontend/.env.example /var/www/bsf-website/apps/frontend/.env.local`
   - Edit with `nano /var/www/bsf-website/apps/frontend/.env.local`:
     - `NEXT_PUBLIC_SITE_URL=https://<foundation-domain>`
     - `API_BASE_URL=https://admin.<foundation-domain>`
     - `NEXT_PUBLIC_API_URL=https://admin.<foundation-domain>`
     - `REVALIDATE_SECRET=<exact match with backend REVALIDATE_SECRET>`
     - `PREVIEW_SECRET=<exact match with backend PREVIEW_SECRET>`
     - `NEXT_PUBLIC_STORAGE_BASE_URL=<same as STORAGE_PUBLIC_BASE_URL if custom CDN domain>`
     - `NEXT_IMAGE_UNOPTIMIZED=true` *(Optional on the single-vCPU VPS; enable only if measured image-optimisation CPU use warrants it. Your backend already optimises uploaded images to WebP, but benchmark the effect on public image delivery before enabling.)*
   - Lock permissions and build sequentially:
     ```bash
     chmod 600 /var/www/bsf-website/apps/frontend/.env.local
     cd /var/www/bsf-website/apps/frontend
     npm ci --no-audit --no-fund
     NODE_OPTIONS="--max-old-space-size=1024" npm run build
     ```
   *(Optional Pro Tip: If `next build` on the VPS ever feels slow later as the project grows, you can build `.next`, `dist/`, and `admin-ui/dist/` inside GitHub Actions — which has 7–16 GB RAM — and `rsync` the built folders onto the VPS so the VPS never runs builds at all.)*

---

### 5.6 Step 2.5 — Start Apps with the Single-vCPU PM2 Profile & Configure Nginx + HTTPS SSL

1. **Start Both Apps Using the Pre-Configured Root `ecosystem.config.cjs`:**
   The repository already includes [`ecosystem.config.cjs`](file:///d:/BSF%20Website/ecosystem.config.cjs) tuned for a **1 vCPU / 4 GB RAM VPS**; retain one fork-mode instance per application (direct Node entrypoints with `bsf-backend`: `--max-old-space-size=768`, `max_memory_restart: '900M'`; `bsf-frontend`: `--max-old-space-size=512`, `max_memory_restart: '640M'`; `instances: 1`, `exec_mode: 'fork'`, `TRUST_PROXY_HOPS: '1'`, `PG_POOL_MAX: '5'`, `SHARP_CONCURRENCY: '1'`, `SHARP_MEMORY_CACHE_MB: '50'`).
   ```bash
   cd /var/www/bsf-website
   pm2 start ecosystem.config.cjs
   pm2 install pm2-logrotate
   pm2 save
   pm2 startup
   ```
   *(Installing `pm2-logrotate` upfront keeps logs from filling the 50 GB NVMe disk over time. Copy and run the `sudo env ...` command printed by `pm2 startup` so PM2 launches automatically after VPS reboots.)*
   Verify both apps respond locally and check memory usage:
   ```bash
   curl -i http://127.0.0.1:4000/api/v1/health
   curl -I http://127.0.0.1:3000
   pm2 status
   free -h
   ```
2. **Tune Nginx for a single-vCPU VPS & Add Reverse Proxy Config:**
   - Set Nginx to 1 worker process (matches 1 vCPU cleanly) and confirm gzip is enabled in `/etc/nginx/nginx.conf` *(on Ubuntu 24.04 default Nginx, uncomment `gzip_types` too if you want JSON/CSS/JS/SVG compressed alongside HTML)*:
     ```bash
     sudo sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf
     ```
   - Create `/etc/nginx/sites-available/bsf-website` (`sudo nano /etc/nginx/sites-available/bsf-website`) replacing `<foundation-domain>` with your real domain (e.g. `bolpurshantifoundation.org`):
   ```nginx
   # Redirect www -> apex domain cleanly (prevents duplicate SEO & CORS origin mismatch)
   server {
       listen 80;
       # Add `listen [::]:80;` only if you configure IPv6 AAAA DNS records
       server_name www.<foundation-domain>;
       server_tokens off;
       return 301 https://<foundation-domain>$request_uri;
   }

   # Public Website -> Next.js (127.0.0.1:3000)
   server {
       listen 80;
       # Add `listen [::]:80;` only if you configure IPv6 AAAA DNS records
       server_name <foundation-domain>;
       server_tokens off;

       # Show calm branded static maintenance page if bsf-frontend/bsf-backend crashes (502/503/504)
       error_page 502 503 504 /maintenance.html;
       location = /maintenance.html {
           root /var/www/bsf-website/apps/frontend/public;
           internal;
       }

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection 'upgrade';
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_cache_bypass $http_upgrade;
       }
   }

   # Backend API + Admin Portal -> NestJS (127.0.0.1:4000)
   server {
       listen 80;
       # Add `listen [::]:80;` only if you configure IPv6 AAAA DNS records
       server_name admin.<foundation-domain>;
       server_tokens off;

       # Allow 5 MB media uploads cleanly (Nginx default is 1 MB)
       client_max_body_size 10m;

       location / {
           proxy_pass http://127.0.0.1:4000;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection 'upgrade';
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_cache_bypass $http_upgrade;
       }
   }
   ```
   Enable the config, test syntax, and reload Nginx:
   ```bash
   sudo ln -sf /etc/nginx/sites-available/bsf-website /etc/nginx/sites-enabled/bsf-website
   sudo rm -f /etc/nginx/sites-enabled/default
   sudo nginx -t
   sudo systemctl reload nginx
   ```
3. **Install Free HTTPS SSL Certificates (Let's Encrypt Certbot):**
   ```bash
   sudo certbot --nginx -d <foundation-domain> -d www.<foundation-domain> -d admin.<foundation-domain>
   sudo certbot renew --dry-run
   ```
   Certbot automatically updates Nginx for `https://`, redirects HTTP → HTTPS, and renews certificates every 60–90 days automatically.

---

### 5.7 Step 2.6 — Go-Live Verification, Backup Drill, Content Population & Handover

1. **Immediate Account Security:**
   - Open `https://admin.<foundation-domain>/admin/login`, log in using the seeded `INITIAL_SUPER_ADMIN_EMAIL`, and **immediately rotate the password** to a strong unique passphrase stored in the foundation's password manager.
   - Create individual staff accounts (`ADMIN`, `CONTENT_MANAGER`, `ENQUIRY_MANAGER`) via `/admin/users` so staff do not share the Super Admin account.
2. **Replace `[PLACEHOLDER]` Content (`INF-01`–`INF-05`):**
   - Log into the Admin Portal CMS and populate verified official foundation details:
     - Registered name, establishment story (since 2018), vision, mission, and core values.
     - Verified Bolpur street address, phone numbers, WhatsApp number, email, office hours, and Google Maps coordinates.
     - Verified rehabilitation services (enforcing clinical review flags where applicable), verified team profiles, official brand logo, favicon, Invoice Signatory (Authority) fields—**Name of Authority**, **Designation**, and **Signature of the Authority**—under `/admin/settings` **Identity & Logo** (designation rendered directly below the name on `SF-REP-04` PDF invoice footers), consent-documented photos/testimonials, and approved privacy/terms/donation copy.
3. **Production Smoke Test Checklist:**
   - [ ] `https://<foundation-domain>` and `https://admin.<foundation-domain>` show valid HTTPS padlocks (`www` redirects cleanly to canonical origin).
   - [ ] `https://admin.<foundation-domain>/api/v1/health` returns `200 OK` with `"db": "up"`.
   - [ ] `https://admin.<foundation-domain>/api/docs` is disabled (`404`).
   - [ ] All 12+ public routes load cleanly with zero Console/CORS errors.
   - [ ] `https://<foundation-domain>/sitemap.xml` and `/robots.txt` return valid production URLs.
   - [ ] Submit 1 live test enquiry on `/enquire` → confirm `BSF-...` code displays, alert email arrives in inbox, triage in `/admin/enquiries`, and archive/close the test enquiry.
   - [ ] Publish a test announcement → verify live site updates within seconds via `/api/revalidate` → unpublish/remove the test notice.
   - [ ] Test role permissions across `ADMIN`, `CONTENT_MANAGER`, and `ENQUIRY_MANAGER`.
4. **Backup, Keepalive, Statement PDF & Email Verification (Mandatory Before Final Sign-Off):**
   - [ ] Trigger `.github/workflows/db-keepalive.yml` against `https://admin.<foundation-domain>/api/v1/health` and confirm `"db":"up"`.
   - [ ] Trigger `.github/workflows/db-backup.yml` against the Production `BACKUP_DATABASE_URL` and verify `.dump.enc` + `.meta.json` upload to private Backblaze B2 `bsf-db-backups-prod` *(kept separate from `bsf-db-backups-preprod`)*.
   - [ ] Trigger `.github/workflows/db-restore-drill.yml` and confirm the encrypted Production snapshot restores cleanly into ephemeral `postgres:17-alpine` with `prisma migrate status` passing.
   - [ ] Create 1 synthetic verified-guardian test patient in `https://admin.<foundation-domain>/admin/admissions`, test private portrait upload (`GET /api/v1/admin/admissions/<name>/photo` behind login), test `Discharged` date validation + **Archive Dossier to B2** → verify read-only dossier decryption inside `/admin/admissions/archives` and clean **Restore**, then run **Queue Archived PDF** (`financial-statement-worker.yml` `environment: production` → `bsf-prod-invoices`) and a verified external email campaign test (`financial-email-worker.yml`) before cleaning up the synthetic patient.
   - [ ] Trigger **`storage-usage-monitor.yml`** *(confirm active `SUPER_ADMIN` email receives quota alerts if triggered)*, **`invoice-retention-purge.yml` (`dry_run=true`)**, **`admission-archive-reconcile.yml` (`dry_run=true`)**, and **`finance-retention-cleanup.yml` (`dry_run=true`)** with `target_environment=production`; confirm green exit codes and zero-PII logs.
   - [ ] *(If `RESEND_WEBHOOK_SECRET` is enabled)* Confirm Resend webhook `https://admin.<foundation-domain>/api/v1/webhooks/email/resend` updates test delivery logs from `ACCEPTED` → `DELIVERED`.
   - [ ] Confirm `BSF_ACTIVE_TARGET_ENVIRONMENT=production` in GitHub Repository Variables and manually run both schedulers via GitHub **Actions** → **Run workflow** (`target_environment=production`): first **`Financial Statement Monthly Scheduler (IST)`** (`financial-statement-scheduler.yml`) and, once `COMPLETED`, **`Financial Email Monthly Dispatcher (IST)`** (`financial-email-scheduler.yml`) per **§6.2.7 F**; confirm auto-chaining cleanly executes or skips with `pendingInvoiceJobs=0` / `pendingDueEmailJobs=0`, and delete any synthetic test batch/campaign afterwards.
   - [ ] Verify rollback procedure works (tag every release first, e.g. `git tag -a v1.0.0 -m "Initial production release"`; to roll back, run `git checkout <previous-release-tag>`, rebuild, and `pm2 reload ecosystem.config.cjs --update-env`; keep database migrations forward-compatible / non-destructive).
5. **Documentation, Pre-Deploy Audit & Schema Migration Verification:**
   - [ ] Confirm all 3 committed migrations (`20261230000000_init_squashed_schema`, `20261231000000_episode_finance_link_and_patient_id_hardening`, and `20261231100000_episode_lifecycle_and_patient_id_hardening` — covering `patient_admissions`, `patient_finance_profiles`, `admission_episodes`, `retired_patient_ids`, `patient_archive_index`, `admission_archive_operations`, `system_storage_alert_states`, `patient_financial_transactions`, `invoice_batches`, `patient_statements`, `email_campaigns`, `email_delivery_jobs`, `webhook_events`, `ERRCODE '23505'` hijack/retire guards, non-null `episode_id` trigger, latest-episode active trigger, and `SUPER_ADMIN`-only `admission:delete`) are applied via `npx --no-install prisma migrate deploy`, all `34` RBAC permissions work for `SUPER_ADMIN` and `ADMIN`, and all read-only queries in `apps/backend/prisma/pre-deploy-audit.sql` pass (`0` anomaly rows on queries 1–5). For already-deployed DBs with legacy rows in `_prisma_migrations`, optionally run `apps/backend/prisma/preprod-squash-sync.sql` **after** `migrate deploy` succeeds to clean old history rows without touching application data.
   - [ ] Confirm the **`Website ON / OFF` (`site_availability`)** toggle works for `SUPER_ADMIN` under `/admin/settings`: turning it OFF shows the Maintenance page publicly, pauses `POST /api/v1/enquiries` with HTTP `503`, keeps `/admin` + `/api/v1/health` + signed Draft Preview online, and returns HTTP `403` if called by a non-`SUPER_ADMIN`; turn it back **ON** once smoke tests finish.

#### Phase 2 Production Go-Live Sign-Off Record

| Role | Name | Go-Live Date | Status (`Live & Verified` / `Blocked`) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Technical Lead / Deployer** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |
| **Bolpur Shanti Foundation Representative** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |

---

## 6. ROUTINE UPDATES, BACKUPS & TROUBLESHOOTING

### 6.1 Consolidated Update, Bug-Fix & Database Migration Playbook (Beginner Step-by-Step)

> **One Single Guide for Every Future Change:** Use this section every time you push a bug fix, text/UI tweak, backend feature, or database schema change to Pre-Production or Production. Stop at the steps that match your change.

#### Step 1 — Quick Decision Table (Which Steps Do I Need?)

| What Changed in GitHub | Public Website (`apps/frontend`) | Backend + Admin UI (`apps/backend`) | `prisma generate` | `prisma migrate deploy` | `prisma db seed` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Bug fix / UI change in Public Website only** (`apps/frontend/*`) | Rebuild & restart `bsf-frontend` | Skip | No | No | No |
| **Bug fix / feature in Backend or Admin UI only** (`apps/backend/*`, incl. Step 42B Admissions/Finance — no Prisma changes) | Skip | Rebuild & restart `bsf-backend` | No | No | No |
| **Both Frontend and Backend changed** | Rebuild & restart `bsf-frontend` | Rebuild & restart `bsf-backend` | No | No | No |
| **Database schema changed** (`schema.prisma` + new `migrations/*/migration.sql`) | Only if frontend changed | Rebuild & restart `bsf-backend` | **Yes** | **Yes** (Pre-Prod **then** Prod) | No |
| **New roles/permissions/seed data** (`prisma/seed.ts`) | No | No (unless code changed) | Only if schema changed | Only if schema changed | **Yes** (safe & idempotent) |

> **Two Safety Rules — Never Break These:**
> 1. **Prisma 7 Version Pin:** Always run Prisma commands from **`apps/backend`** using **`npx --no-install prisma ...`** (never plain `npx prisma`). If it ever asks `Need to install prisma@8.x`, press **`n`** to cancel — this project is pinned to **Prisma `7.10.1`**.
> 2. **Never run `migrate dev` or `migrate reset` on Pre-Prod or Production:** Those can erase data. Always use **`npx --no-install prisma migrate deploy`** against a **Session Pooler / Direct `:5432`** URL (never `:6543`).

---

#### Step 2 — Local Machine Check (Before Pushing Any Fix to GitHub)

Run in **Windows PowerShell** from `D:\BSF Website\apps\backend`:

```powershell
cd "D:\BSF Website\apps\backend"

# Only if schema.prisma changed:
npx.cmd --no-install prisma validate
npx.cmd --no-install prisma generate
npx.cmd --no-install prisma migrate deploy

# Apply to local E2E test DB (only if schema changed):
$env:DATABASE_URL="postgresql://bsf:bsf_dev_pass@localhost:5432/bsf_test_db"
npx.cmd --no-install prisma migrate deploy
Remove-Item Env:DATABASE_URL

# Only if prisma/seed.ts changed:
npx.cmd --no-install prisma db seed

# Always verify before committing & pushing:
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
```
*(If `apps/frontend` changed, also run `npm.cmd --prefix "D:\BSF Website\apps\frontend" run build` and check for zero errors.)*

Then commit & push to `master` (remember: tag Production-ready releases so rolling back later is 1 command!):
```powershell
cd "D:\BSF Website"
git add -A
git commit -m "fix(scope): short plain-english summary"
git push origin master
# Optional release tag after a major update:
# git tag -a v1.0.1 -m "Short release note"
# git push origin v1.0.1
```

---

#### Step 3 — Update Phase 1: Pre-Production (Vercel + Railway)

1. **Auto-deploy:** Pushing to `master` automatically triggers **Vercel** (`apps/frontend`) and **Railway** (`apps/backend`). Wait until both show green **Deployed** / **Active**.
2. **If `schema.prisma` or `seed.ts` changed:** Run from Windows PowerShell *(use `railway.cmd` if `railway.ps1` is blocked)*:
   ```powershell
   cd "D:\BSF Website\apps\backend"
   railway.cmd login    # only first time on a computer
   railway.cmd link     # only first time on a computer

   railway.cmd run npx --no-install prisma migrate status
   railway.cmd run npx --no-install prisma migrate deploy
   # Only if prisma/seed.ts changed:
   railway.cmd run npx --no-install prisma db seed
   railway.cmd run npx --no-install prisma migrate status
   ```
   *(If Railway's Start Command already runs `prisma migrate deploy && npm run start:prod`, still run `migrate status` to confirm every migration is green.)*
3. **Quick Pre-Prod test:** Open `https://bsf-website-woad.vercel.app/` and `https://bsf-api-preprod.up.railway.app/admin`, verify the fix works, and confirm `/api/v1/health` returns `"db":"up"`.

---

#### Step 4 — Update Phase 2: Production (Hostinger KVM 1 Ubuntu VPS — Step-by-Step)

1. **Back up the Production database first** (mandatory before any schema change, recommended before any big release):
   - Open GitHub → **Actions** → **Encrypted Database Backup** (`db-backup.yml`) → **Run workflow** → wait for the green checkmark.
2. **Optional — Turn Public Website OFF (Maintenance Mode) for big updates:**
   - Log in to `https://admin.<foundation-domain>/admin` as **`SUPER_ADMIN`** → **Website Settings → Website ON / OFF** → toggle **OFF** → save & confirm. *(Visitors see the calm Maintenance page while you update; `/admin` stays online!)*
3. **SSH into the VPS** (or click **Browser terminal** inside Hostinger hPanel → VPS):
   ```powershell
   ssh deploy@<VPS_PUBLIC_IP>
   ```
4. **Download the latest code & record the current commit (your instant undo point):**
   ```bash
   cd /var/www/bsf-website
   git rev-parse --short HEAD   # <-- WRITE THIS DOWN in case you need to undo!
   git pull origin master
   ```
5. **Run ONLY the matching build block below** *(always stop PM2 first on 1 vCPU / 4 GB RAM so builds don't fight live apps for memory)*:

   - **Option A — Backend or Admin UI Only (e.g. Admissions, Finance, API bug fixes — `apps/frontend` stays untouched!):**
     ```bash
     pm2 stop bsf-backend
     cd /var/www/bsf-website/apps/backend
     npm ci --no-audit --no-fund
     npm --prefix admin-ui ci --no-audit --no-fund
     npx --no-install prisma generate
     NODE_OPTIONS="--max-old-space-size=1024" npm run build

     # Run ONLY if schema.prisma changed:
     npx --no-install prisma migrate status
     npx --no-install prisma migrate deploy
     # Run ONLY if prisma/seed.ts changed:
     npx --no-install prisma db seed
     npx --no-install prisma migrate status

     cd /var/www/bsf-website
     pm2 start ecosystem.config.cjs --only bsf-backend --update-env
     ```

   - **Option B — Public Website Only (`apps/frontend`):**
     ```bash
     pm2 stop bsf-frontend
     cd /var/www/bsf-website/apps/frontend
     npm ci --no-audit --no-fund
     NODE_OPTIONS="--max-old-space-size=1024" npm run build
     cd /var/www/bsf-website
     pm2 start ecosystem.config.cjs --only bsf-frontend --update-env
     ```

   - **Option C — Full Update (Both Backend AND Public Website changed):**
     ```bash
     pm2 stop all

     cd /var/www/bsf-website/apps/backend
     npm ci --no-audit --no-fund && npm --prefix admin-ui ci --no-audit --no-fund
     npx --no-install prisma generate
     NODE_OPTIONS="--max-old-space-size=1024" npm run build
     # Run ONLY if schema.prisma changed (always safe to check status):
     npx --no-install prisma migrate status
     npx --no-install prisma migrate deploy
     # Run ONLY if prisma/seed.ts changed:
     npx --no-install prisma db seed

     cd /var/www/bsf-website/apps/frontend
     npm ci --no-audit --no-fund
     NODE_OPTIONS="--max-old-space-size=1024" npm run build

     cd /var/www/bsf-website
     pm2 start ecosystem.config.cjs --update-env
     ```
   *(If you only edited `apps/backend/.env` with zero code changes, just run `pm2 reload bsf-backend --update-env`.)*

6. **Verify Everything Is Healthy (takes 30 seconds):**
   ```bash
   pm2 status
   free -h
   curl -s http://127.0.0.1:4000/api/v1/health
   curl -I http://127.0.0.1:3000
   ```
   - Both PM2 rows must say **`online`**, and `/api/v1/health` must print `"db":"up"`.
   - Open `https://<foundation-domain>` and `https://admin.<foundation-domain>/admin` in a browser and confirm your fix works!
7. **Turn Public Website Back ON** *(if you turned it OFF in Step 4.2)*:
   - In `/admin/settings` → **Website ON / OFF** → click **Switch Website ON** → **Save**.

---

#### Step 5 — How to Undo / Roll Back a Bad Update on Production (Takes 2 Minutes)

If a bug fix or update breaks something right after deployment, undo it immediately using the commit ID you wrote down in Step 4.4:

```bash
cd /var/www/bsf-website
pm2 stop all
git checkout <PREVIOUS_COMMIT_OR_TAG>

# Rebuild whichever side changed (usually both to be 100% sure):
cd /var/www/bsf-website/apps/backend && NODE_OPTIONS="--max-old-space-size=1024" npm run build
cd /var/www/bsf-website/apps/frontend && NODE_OPTIONS="--max-old-space-size=1024" npm run build

cd /var/www/bsf-website
pm2 start ecosystem.config.cjs --update-env
pm2 status
curl -s http://127.0.0.1:4000/api/v1/health
```
*(Database note: additive migrations like adding columns/tables stay safe when rolling back code — do **not** drop tables manually. If a destructive migration ever went wrong, restore from the backup you took in Step 4.1 using **§6.2.6**.)*

> **When you're ready to deploy again later:** run `git checkout master` before `git pull origin master`.

*(Note on Step 42B Admissions & Finance isolation: `patient_admissions`, `patient_finance_profiles`, `admission_episodes`, and `patient_financial_transactions` live strictly inside `apps/backend` + `/admin`. Updates to them do **not** affect `apps/frontend` (`bsf-frontend`), and `npx --no-install prisma migrate deploy` preserves all live CMS, user, and patient data.)*

### 6.2.5 Free-Cost Database Keepalive Polling (Preventing Free-Tier Inactivity Pauses)
Free managed PostgreSQL tiers (such as **Supabase Free Tier**, which pauses after 7 days of inactivity) can suspend when Next.js ISR caching serves traffic without hitting PostgreSQL:
- **Target Endpoint:** `GET https://<backend-domain>/api/v1/health` (runs lightweight `SELECT 1`, skips rate throttling, and sets `Cache-Control: no-store` so CDNs never short-circuit the DB check).
- **Option A — GitHub Actions Cron (Free, Zero External Accounts):** `.github/workflows/db-keepalive.yml` runs every 12 hours (`0 2,14 * * *` UTC, ~10 minutes/month within GitHub's 2,000 free private-repo minutes / unlimited on public repos) using repository secret/variable `BACKEND_HEALTH_URL`.
- **Option B — External Free Uptime Cron (Zero GitHub Minutes):** Create a free account on [cron-job.org](https://cron-job.org) → click **Create cronjob** → Title: `BSF DB Keepalive`, URL: `https://<your-backend-domain>/api/v1/health`, Execution schedule: **Every 6 hours** *(or Every 12 hours)* → save. Enable email notifications on failure so you immediately know if the DB or backend goes down.
- **How to Verify or Unpause Supabase (If Ever Paused):** Open [Supabase Dashboard](https://supabase.com/dashboard) → if your project banner says *"Project paused due to inactivity"*, click **Restore project** (takes ~2 minutes), then open GitHub → **Actions** tab → **Database Keepalive Poll** → **Run workflow** to confirm `"db":"up"`.
- **Interval Guidance:** Use **6–12 hour** intervals for Supabase/pause-on-inactivity databases (keeps them active indefinitely with near-zero load). Avoid 1–5 minute polling against Neon Free Tier if trying to conserve monthly compute hours.

### 6.2.6 Free-Cost, No-Credit-Card Encrypted Database Backup & Restore Plan (Private Backblaze B2)
Because the database stores enquiries, admin accounts, and Step 42B patient/financial records, backups must be **private, encrypted before upload, and regularly restore-tested**—without requiring a credit card:
- **Free, No-Card Storage Target (Primary — Backblaze B2):** Create isolated **private** Backblaze B2 buckets — **`bsf-db-backups-preprod`** for Phase 1 Pre-Production testing and **`bsf-db-backups-prod`** for Phase 2 Production (**no public access**, completely separate from `bsf-preprod-media` / `bsf-prod-media`, and never mixing Pre-Prod and Production backups). Backblaze B2 requires **no credit card** for sign-up and private buckets, gives **10 GB always-free storage**, includes free downloads up to 3× average monthly stored data, and exposes a standard S3-compatible endpoint (`https://s3.<region>.backblazeb2.com`) matching the backend's `@aws-sdk/client-s3` dependency. *(Zero-card alternatives: a separate private **Supabase Storage** S3-compatible bucket [`1 GB` free, no card] or **GitHub Actions Artifacts** [`500 MB` free, no card, 90-day max retention] if you want zero extra vendor accounts.)*
- **Backup Flow (`npm run db:backup` via GitHub Actions `.github/workflows/db-backup.yml` at `02:00 AM IST`):**
  1. GitHub Actions (`ubuntu-latest`) installs `postgresql-client-17` (compatible with PostgreSQL 15, 16, and 17 servers) and connects over IPv4 TLS using `BACKUP_DATABASE_URL`:
     - **Supabase Free Tier:** Must use **IPv4 Session Pooler (`:5432`)** (`aws-0-<region>.pooler.supabase.com:5432`, user `postgres.<ref>`, `?sslmode=require&uselibpqcompat=true`) — direct `db.<ref>.supabase.co` is IPv6-only on free tier (unreachable from GitHub runners), and Transaction Pooler `:6543` breaks `pg_dump`.
     - **Prisma Postgres Free Tier:** Must use the **Direct** connection string (`db.prisma.io:5432` with `?sslmode=require`).
     - *(Always URL-encode special characters like `@`, `#`, `$`, `%` in passwords.)*
  2. Runs `pg_dump --format=custom --no-owner --no-acl` against `BACKUP_DATABASE_URL` (zero VPS CPU/RAM load).
  3. Streams through **AES-256-GCM** encryption (`BACKUP_ENCRYPTION_KEY`, kept only in GitHub Secrets / password manager) and computes SHA-256 checksum without buffering the whole file in RAM.
  4. Uploads `<prefix>/bsf_db_<timestamp>.dump.enc` + non-PII `.meta.json` to the configured private Backblaze B2 bucket (`bsf-db-backups-preprod` in Phase 1; `bsf-db-backups-prod` in Phase 2).
  5. Prunes expired backups using GFS retention (`.github/workflows/db-backup.yml` already defaults to **`BACKUP_RETENTION_DAYS=5`**, **`BACKUP_RETENTION_WEEKS=0`**, **`BACKUP_RETENTION_MONTHS=1`** — retaining the **5 latest verified daily backups plus 1 monthly snapshot (`6` objects max)** alongside paired `.meta.json` deletion; optional `BACKUP_KEY_PREFIX` defaults to `backups/postgres`).
  - *(Isolation Reminder: `bsf-db-backups-*` holds **database backups only**. Patient admission & finance archives live in the separate `bsf-patient-admission-archive-*` bucket — see **§4.2**, **§5.4**, and **§6.2.9 C**.)*
- **Restore & Monthly Free Verification Drill:**
  - Restore CLI (`npm run db:restore -- --key <objectKey> --confirm-target <dbName>`) verifies SHA-256 + AES-256-GCM auth tag before piping to `pg_restore --clean --if-exists --no-owner --no-acl`.
  - `.github/workflows/db-restore-drill.yml` (monthly + manual `workflow_dispatch`) restores the latest encrypted backup into an ephemeral `postgres:17-alpine` container inside GitHub Actions (`$0`, no card) and verifies `npx --no-install prisma migrate status` succeeds.
- **Setup Reference (Quick Summary — Full Click-by-Click Steps Live in Deployment Phases):**
  - **Phase 1 Pre-Production (`bsf-db-backups-preprod`):** See **§4.2 item 3a** (create bucket, Lifecycle/Object Lock settings, scoped Read/Write key, `BACKUP_ENCRYPTION_KEY`) and **§4.4 Step 1.3b** (add to GitHub **Repository secrets**).
  - **Phase 2 Production (`bsf-db-backups-prod`):** See **§5.4** (create isolated prod bucket + dedicated key + fresh `BACKUP_ENCRYPTION_KEY`, cut over GitHub **Repository secrets**).
  - *(Note: `BACKUP_DATABASE_URL`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`, and `BACKUP_S3_SECRET_KEY` must all be placed in **Repository secrets**, not Environment secrets.)*
- **Emergency Manual Restore Guide (Step-by-Step for Non-Experts):**
  > [!CAUTION]
  > Restoring overwrites data in the target database (`--clean --if-exists`). **Always test restoring into a temporary/empty database first** if you are unsure, and **save `BACKUP_ENCRYPTION_KEY` in at least two safe places** (without it, `.dump.enc` files cannot be decrypted!).
  1. Stop the backend temporarily (`pm2 stop bsf-backend` on VPS, or scale down Railway) so nobody writes partial rows during restore.
  2. In PowerShell inside `apps/backend` (or a VPS shell), set your backup credentials temporarily in your shell session and list available encrypted backups:
     ```powershell
     $env:BACKUP_DATABASE_URL="postgresql://postgres.<REF>:<URL_ENCODED_PASS>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true"
     $env:BACKUP_ENCRYPTION_KEY="<your-64-char-hex-key>"
     $env:BACKUP_S3_ENDPOINT="https://s3.<region>.backblazeb2.com"
     $env:BACKUP_S3_REGION="<region>"
     $env:BACKUP_S3_BUCKET="bsf-db-backups-prod" # or bsf-db-backups-preprod for Phase 1 Pre-Prod
     $env:BACKUP_S3_ACCESS_KEY="<b2-key-id>"
     $env:BACKUP_S3_SECRET_KEY="<b2-app-key>"
     npm.cmd run db:backups:list
     ```
  3. Copy the newest object key printed by `db:backups:list` (e.g. `backups/postgres/2026/12/bsf_db_2026-12-16T...dump.enc`) and run the guarded restore command (replace `postgres` with your DB name from the URL path if different):
     ```powershell
     npm.cmd run db:restore -- --key "backups/postgres/<YYYY>/<MM>/bsf_db_<TIMESTAMP>.dump.enc" --confirm-target "postgres"
     ```
  4. Verify schema health (`npx.cmd --no-install prisma migrate status`), start the backend (`pm2 start bsf-backend`), and log into `/admin` to verify records.

---

### 6.2.7 Monthly PDF Statements, Off-VPS GitHub Actions Worker & Automated Guardian Emails (Free, No Credit Card)

> **Full Technical Runbook & Architecture:** See [`docs/financial-automation/deployment-runbook.md`](file:///d:/BSF%20Website/docs/financial-automation/deployment-runbook.md), [`github-actions-setup.md`](file:///d:/BSF%20Website/docs/financial-automation/github-actions-setup.md), and [`troubleshooting.md`](file:///d:/BSF%20Website/docs/financial-automation/troubleshooting.md).
>
> **How Your `1 vCPU / 4 GB RAM` Hostinger KVM 1 VPS Stays Safe (All 7 Decisions Locked):**
> - Headless Chromium/Playwright **never** runs on the VPS. All `SF-REP-04` HTML-to-PDF rendering runs on **GitHub Actions Public Repo Runners (`unlimited` free min, `~2 CPU / 7–8 GB RAM`, `CONCURRENCY=1`, zero-PII stdout logs, immediate `/tmp` cleanup)**.
> - Official monthly & discharge PDFs archive in **strictly private Supabase S3 (`bsf-preprod-invoices` in `ap-northeast-1` / `bsf-prod-invoices`)**; Admin downloads use `60–300s` presigned URLs, while ad-hoc Custom/Overall Finance previews stay **unstored** (`HTML Preview + Save as PDF`).
> - Guardian emails are verified **manually by Authorised Admins only** (`admission:guardian:verify` — zero public confirmation links) and receive the **`< 5 MB` PDF attached directly** via your existing **Resend** account (`RESEND_DAILY_SEND_LIMIT=90` auto-rollover across days).

#### A. Off-VPS Free, No-Credit-Card Service Stack

| Component | Recommended Free Service | Region / Coverage | Credit Card Needed? | Limits & Operational Design |
| :--- | :--- | :--- | :--- | :--- |
| **Database & Queue** | **Supabase Free Tier** *(or Prisma Postgres)* | **`ap-northeast-1` (Pre-Prod)** / Mumbai or Singapore (Prod) | **No** | `500 MB` DB + IPv4 Session Pooler (`:5432`) for GitHub Actions `FOR UPDATE SKIP LOCKED` jobs. |
| **Media vs Invoice Storage** | **Supabase Storage** (Separate buckets!) | **`ap-northeast-1` (Pre-Prod)** / matched Prod region | **No** | `1 GB` total. Keep public `bsf-*-media` **strictly separate** from private `bsf-*-invoices` (no public access; signed URLs for Admin downloads). |
| **Background PDF Worker & Scheduler** | **GitHub Actions** (`4` workflows, Public Repo) | GitHub Free Runners (`ubuntu-latest`) | **No** | **Unlimited free minutes** on Public repo (~10–20 min/mo used). Runs on the 1st of every month at `10:30 AM IST` & `12:00 PM IST` (`workflow_dispatch` fallback); strict **zero-PII public console logs**. |
| **Guardian Email Delivery** | **Existing Resend Integration** | Global HTTPS `443` | **No** | `3,000/mo` & `100/day` free. Worker enforces `RESEND_DAILY_SEND_LIMIT=90` with direct `< 5 MB` PDF attachments and auto-defers #91+ across UTC day boundary. |

#### C. Beginner Step-by-Step Setup: Sending Invoices via Your Existing Resend Account to Gmail, Rediffmail & Yahoo (`$0`, No Card)

Since your backend already uses **Resend (`MAIL_PROVIDER=resend`)**, check the environment you are configuring:

- **Pre-Production (No Custom Domain Needed Yet):** Set `MAIL_FROM=Bolpur Shanti Foundation <onboarding@resend.dev>` in Railway and `BSF_MAIL_FROM=Bolpur Shanti Foundation <onboarding@resend.dev>` in the GitHub `preprod` Environment, and set your test patient's verified `guardianEmail` to the email address registered on your Resend account.
- **Production (Verify Your Domain in Resend + Authoritative DNS — Required for External Gmail / Rediffmail / Yahoo Delivery):**
   1. Sign in to [Resend](https://resend.com) (using your existing Resend account — no card asked).
   2. In the left sidebar, click **Domains** → **Add Domain** → enter your domain (example: `bolpurshantifoundation.org`) and choose the closest region (e.g. Tokyo `ap-northeast-1` or Singapore/default).
   3. Resend displays 3 DNS records (`TXT` for SPF, `TXT`/`CNAME` for DKIM, and `MX` for bounces).
   4. Open the dashboard for your domain's authoritative DNS provider and add each record **verbatim** from Resend. If the domain still uses GoDaddy nameservers, use [GoDaddy My Domains](https://dcc.godaddy.com/) → **DNS**. *(For a Host/Name field, enter only the host label shown by Resend, or `@` for the apex record.)*
   5. Add one DMARC record in the same authoritative DNS zone so Gmail/Yahoo/Rediffmail can authenticate your mail:
      - **Type:** `TXT` | **Name:** `_dmarc` | **Value:** `v=DMARC1; p=none; rua=mailto:admin@YOUR_VERIFIED_DOMAIN` | **TTL:** `1 Hour`
   6. Return to Resend → click **Verify DNS Records** (usually verifies in 2–15 minutes). Once green (`Verified`), your existing `ResendMailProvider` integration can send PDF invoice attachments to **any Gmail, Rediffmail, Yahoo, Outlook, or corporate address**.
   7. Make sure your `RESEND_API_KEY` and `MAIL_FROM=Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>` are active in `apps/backend/.env`.

#### D. Private Invoice Bucket, Backend `.env` & GitHub Environments Setup

See [`docs/financial-automation/deployment-runbook.md`](file:///d:/BSF%20Website/docs/financial-automation/deployment-runbook.md) and [`github-actions-setup.md`](file:///d:/BSF%20Website/docs/financial-automation/github-actions-setup.md) for full checklists:

1. **Create Dedicated Private Invoice Buckets in Supabase Storage (`$0`, No Card):**
   - Pre-Production (`ap-northeast-1`): `bsf-preprod-invoices` (**Public bucket = OFF**)
   - Production (Prod Supabase project): `bsf-prod-invoices` (**Public bucket = OFF**)
2. **Backend VPS / Railway `.env` Additions (Never exposed to browser):**
   - `STORAGE_INVOICE_BUCKET=bsf-preprod-invoices` *(or `bsf-prod-invoices`)*
   - `GITHUB_ACTIONS_DISPATCH_TOKEN` *(fine-grained PAT scoped strictly to `Actions: Read & Write` on this single repo)*
   - `GITHUB_REPOSITORY_OWNER=SayokChoudhury`, `GITHUB_REPOSITORY_NAME=BSF_Website`, `GITHUB_WORKFLOW_REF=master`, `GITHUB_TARGET_ENVIRONMENT=preprod` *(or `production` on VPS — **mandatory** on Railway so `NODE_ENV=production` does not trigger `production` by default)*, `GITHUB_STATEMENT_WORKFLOW_FILE=financial-statement-worker.yml`, `GITHUB_EMAIL_WORKFLOW_FILE=financial-email-worker.yml`, `RESEND_DAILY_SEND_LIMIT=90`
3. **GitHub Actions Environments (`preprod` & `production`) vs. Repository Secrets:**
   - **GitHub Environments (`preprod` and `production` — used by `financial-*.yml`):** Add `BSF_DATABASE_URL` *(IPv4 Session Pooler `:5432`)*, `BSF_SUPABASE_S3_ENDPOINT`, `BSF_SUPABASE_S3_REGION` (`ap-northeast-1` for `preprod`), `BSF_SUPABASE_S3_ACCESS_KEY_ID`, `BSF_SUPABASE_S3_SECRET_ACCESS_KEY`, `BSF_SUPABASE_INVOICE_BUCKET`, `BSF_SUPABASE_MEDIA_BUCKET`, `BSF_EMAIL_PROVIDER=resend`, `BSF_RESEND_API_KEY`, `BSF_MAIL_FROM` (`onboarding@resend.dev` in `preprod`; verified domain in `production`).
   - **Repository-Level Secrets & Variables (`db-keepalive.yml`, `db-backup.yml`, `db-restore-drill.yml` + `BSF_ACTIVE_TARGET_ENVIRONMENT`):** Set `BSF_ACTIVE_TARGET_ENVIRONMENT=preprod` *(or `production`)* in Repository Variables, plus `BACKEND_HEALTH_URL` and `BACKUP_*` secrets at Repository level.
   - Monthly 1st-of-month IST workflows (`financial-statement-scheduler.yml` at `10:30 AM IST` / `0 5 1 * *` & `financial-email-scheduler.yml` at `12:00 PM IST` / `30 6 1 * *`) create the previous calendar month's batch/campaign for verified guardians and support manual `workflow_dispatch` (with `reissue_existing` versioning + `billing_month` options) / Admin UI fallback.

#### E. Admin Portal Operations (Finance Section)

1. **Guardian Email Verification (`Admission Details` & `Finance`):** Only guardians verified manually by an authorised Admin (`guardian_email_verified = true`, `admission:guardian:verify`) and not opted out (`statement_email_excluded = false`) receive automated statement emails. Unverified or missing guardian email warnings are displayed across Admission List rows, Patient Finance Ledger & New Entry views, and Statement pages.
2. **Monthly Statements, Batches & Campaigns (`/admin/finance/*`):** Preview unstored `SF-REP-04` ad-hoc statements cleanly in-browser, trigger archived monthly/discharge statements, download archived PDFs via `60–300s` presigned S3 URLs, monitor batch progress/retries, send/resend verified guardian emails (direct `< 5 MB` PDF attachment), and inspect `ACCEPTED` / `SENT` / `DELIVERED` / `BOUNCED` delivery logs.

#### F. Step-by-Step: How to Test Both Financial Schedulers Manually (`Pre-Prod` & `Production`)

Because the automatic GitHub crons only run on the **1st day of every month** (`10:30 AM IST` and `12:00 PM IST`), you can verify both schedulers on **any day of the month** using GitHub Actions' **Run workflow** (`workflow_dispatch`) button:

1. **Pre-Test Checklist (Important Before Clicking Run):**
   - Confirm all 10 `BSF_*` secrets are populated in GitHub **Settings → Environments → `preprod`** *(for Phase 1)* or **`production`** *(for Phase 2)*, and Repository Variable `BSF_ACTIVE_TARGET_ENVIRONMENT` matches the environment you want scheduled (`preprod` or `production`).
   - Check `/admin/finance/batches` to confirm what batches exist (note: re-running `worker:monthly-reconcile` automatically tops up any newly added or newly verified patients into that month's batch without duplicating already-generated statements).
   - **Test Data Requirement:** By default, `worker:monthly-reconcile` bills the **previous IST calendar month** (`periodEnd`) and includes all eligible patients (`Admitted`, `Active`, or `Follow-Up`, plus `Discharged` with unsettled cut-off activity) who were admitted on or before `periodEnd`, have a non-empty `guardianEmail`, and have **`guardianEmailVerified = true`**.
     - *Testing current-month admissions mid-month:* If your test patients were admitted in the **current** month (before the 1st of next month), enter `YYYY-MM` (for example `2026-12`) in the optional **`billing_month`** input on **both** workflows' `Run workflow` dialog! Leave **`billing_month`** blank to test standard previous-calendar-month cron behavior.
2. **Step 1 — Manually Test the Financial Statement Scheduler (`financial-statement-scheduler.yml`):**
   - Open your GitHub repository → **Actions** tab → click **Financial Statement Monthly Scheduler (IST)**.
   - Click **Run workflow** → choose `preprod` *(or `production`)* in **`Target GitHub Environment`**, optionally enter `billing_month` (e.g. `2026-12` if testing current-month admissions, or leave blank for previous month) → click **Run workflow**.
   - Click into the running job and inspect the `worker:monthly-reconcile` output JSON:
     - Look for `batch` and `pendingInvoiceJobs`.
     - If `pendingInvoiceJobs` is `> 0`, confirm the final step (`pending_jobs != '0'`) **automatically triggers** **Financial Statement PDF Worker (Off-VPS CONCURRENCY=1)** (`financial-statement-worker.yml`).
     - Wait for the PDF worker to finish green, then verify the uploaded PDF (`<PATIENT_NAME>_<PATIENT_ID>_<YYYY-MM>_v1.pdf`) in Supabase Storage (`bsf-preprod-invoices` / `bsf-prod-invoices`) and `/admin/finance/statements`.
3. **Step 2 — Manually Test the Financial Email Scheduler (`financial-email-scheduler.yml`):**
   - Wait until the `MONTHLY:<prevYearMonth>` batch created in Step 1 shows **`COMPLETED`** in `/admin/finance/batches`.
   - Open GitHub **Actions** → **Financial Email Monthly Dispatcher (IST)** → click **Run workflow** → choose the same `preprod` *(or `production`)* environment → click **Run workflow**.
   - Inspect the `worker:email-reconcile` output JSON (`ensuredCampaigns`, `pendingDueEmailJobs`):
     - If `pendingDueEmailJobs` is `> 0`, confirm the workflow **automatically triggers** **Financial Statement Email Worker (Off-VPS Resend API)** (`financial-email-worker.yml`).
     - Check your verified guardian test inbox (addressed to the **Guardian name**, never the patient name, with the statement PDF attached) and confirm `/admin/finance/campaigns` and `/admin/finance/delivery-logs` show `ACCEPTED` / `DELIVERED`.
4. **Step 3 — Clean Up Synthetic Test Runs:**
   - Open `/admin/finance/batches` and `/admin/finance/campaigns` and remove any synthetic `MONTHLY:<prevYearMonth>` test batch/campaign (and delete/archive any synthetic test patient if used on Pre-Prod/Prod) so the next real 1st-of-month schedule starts cleanly.

### 6.2.8 Routine Maintenance Calendar (5-Minute Weekly & Monthly Non-Expert Checklist)

You do **not** need Linux or DevOps experience to keep the platform healthy. Follow this quick checklist:

| Frequency | Where to Click | What "Healthy" Looks Like | Action Only If Something Looks Wrong |
| :--- | :--- | :--- | :--- |
| **Daily / Weekly (1 min)** | GitHub repo → **Actions** tab (plus `SUPER_ADMIN` inbox) | Green checkmarks on **`Database Keepalive Poll`** (12h), **`Encrypted Database Backup`** (nightly `02:00 AM IST`, max 6 objects), and **`Daily Supabase DB & Storage Usage Monitor`** (`08:07 AM IST`, `OK` status — alert email arrives only on `70/80/90%` DB or `60/70/80%` S3 thresholds). | Click the red failed workflow → expand failing step → check **§6.3**. If a Storage alert email arrives, open **Supabase Usage** and check **`DRY_RUN=true`** purge logs first. |
| **1st–3rd of Every Month (2 min)** | Admin Portal → `/admin/finance/batches`, `/admin/finance/campaigns`, `/admin/admissions/archives`, & GitHub **Actions** | `MONTHLY:YYYY-MM` batch (`10:30 AM IST`) `COMPLETED`; `12:00 PM IST` emails `ACCEPTED`/`DELIVERED`; `invoice-retention-purge.yml`, `finance-retention-cleanup.yml`, and weekly `admission-archive-reconcile.yml` green (`DRY_RUN=true` until switched live). | If GitHub delayed a 1st-of-month cron, click **Run Previous Month Batch** in `/admin/finance/statements` (or **Retry Failed**). Note: `COMPLETED` campaigns >6 months prune automatically; archived admissions live safely in `/admin/admissions/archives`. |
| **Monthly Free-Tier Quota Check (2 min)** | 1. **Supabase** → *Project Settings* → *Usage*<br>2. **Backblaze B2** → *Buckets*<br>3. **Resend** → *Overview* | • Supabase DB **`< 500 MB`** & Storage **`< 1 GB`**<br>• Backblaze B2 (all 4 buckets combined: `bsf-db-backups-preprod`, `bsf-db-backups-prod`, `bsf-patient-admission-archive-preprod`, `bsf-patient-admission-archive-prod`) **`< 10 GB` combined**<br>• Resend bounce rate low, domain green (`Verified`)<br>• GitHub **Encrypted Database Restore Drill** monthly green tick | Delete unused test media/statements via Admin UI; check `db-backup.yml` GFS pruning if B2 grows; renew `GITHUB_ACTIONS_DISPATCH_TOKEN` before expiration! |
| **Monthly VPS Health Check (Production Phase 2 only)** | SSH (`ssh deploy@<VPS_PUBLIC_IP>`) | `pm2 status` shows `bsf-backend` & `bsf-frontend` **`online`**; `df -h` shows **`< 80%`** disk used; `free -h` shows available physical memory and `swapon --show` confirms optional swap if configured. | Run `pm2 flush` if logs grow large, `pm2 install pm2-logrotate` once to auto-cap log size, and `sudo apt update && sudo apt upgrade -y` for Ubuntu security patches. |

---

### 6.2.9 Implemented Expansion Operations, Off-VPS Monitoring, Archival & Retention Cleanup (`Phases B–J` Built; `Phase K` Pre-Prod Rollout)

> **Operational Status (`2026-12-22`):** All backend services, Admin UI pages (`Admission Archive`, `Outstanding Dues` cooldown), private patient photo proxies (`#5`), `qpdf` PDF optimisation, `5 daily + 1 monthly` backups (`#8`), daily monitoring (`Phase F`), encrypted B2 admission archival/restore (`Phases H–I`), and retention workflows (`Phases E & J`) are **implemented in the codebase and verified locally (`26/26` E2E specs)**. Note (`DEC-08`): **Supabase Storage remains permanent for public media (`bsf-preprod-media` / `bsf-prod-media`)**; VPS media migration is deferred. Always test with **`DRY_RUN=true`** on Pre-Prod (`Phase K`) before switching destructive retention runs to live (`--execute` / `dry_run=false`) in Production (`Phase L`).

#### A. Safe 10-Step Rollout Sequence (Pre-Prod `Phase K` & Production `Phase L`)
Execute strictly in order whenever rolling out `Phases B–J` onto **Pre-Production** (`Vercel + Railway + ap-northeast-1 Supabase`) or **Production** (`Hostinger KVM 1 VPS + Supabase Prod`):
1. **Pre-Migration Backup:** Trigger `.github/workflows/db-backup.yml` (`workflow_dispatch`) and confirm a fresh verified `.dump.enc` + `.meta.json` lands in `bsf-db-backups-preprod` (or `bsf-db-backups-prod`).
2. **Squashed Idempotent Migration & Seed:** Deploy **`20261230000000_init_squashed_schema`** via `npx --no-install prisma migrate deploy` (consolidates `20261222`–`20261230` losslessly with `IF NOT EXISTS` / guarded DDL + conditional one-time backfills for pre-Phase-B / pre-`20261227` DBs; zero-touch on already-current DBs; ensures all `34` RBAC permissions including `SUPER_ADMIN`-only `admission:delete`). On fresh empty databases, follow with `npx --no-install prisma db seed`. On already-deployed databases, optionally run `apps/backend/prisma/preprod-squash-sync.sql` *after* `migrate deploy` to prune superseded `_prisma_migrations` entries safely.
3. **Backend API & Admin Portal Deploy:** Deploy `apps/backend` (confirm Node **24 / 22.15+** on Hostinger KVM 1 VPS for `zlib.zstdCompressSync`) and verify `/api/v1/health` returns `200 OK` (`db: "up"`).
4. **Public Website Deploy:** Verify `apps/frontend` (`AnnouncementBanner` right-aligned thumbnail) builds cleanly on Vercel / Hostinger KVM 1 VPS.
5. **Migrate Legacy Patient Photos (`#5`):** Run `npm run migrate:patient-photos -- --dry-run` and `--execute` (inside `apps/backend`) to copy any existing `admissions/patients/*` portraits from `STORAGE_BUCKET` into private `STORAGE_INVOICE_BUCKET` (`patient-photos/`).
6. **Backward Compatibility & Security Check:** Verify `/admin/finance/overview` (`Total Outstanding > ₹0`), private `GET /api/v1/admin/admissions/<name>/photo` (`401`/`403` when unauthorized), and `#7` Discharged date/dues validation.
7. **Financial & `qpdf` Pipeline Smoke Test:** Trigger off-VPS `SF-REP-04` generation (`financial-statement-worker.yml` installs `qpdf` + Playwright) -> verify upload to `invoices/<env>/<YYYY>/<MM>/<PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf` and Resend dispatch.
8. **GitHub Actions Dry-Run Testing (`DRY_RUN=true` default):** Run `storage-usage-monitor.yml`, `invoice-retention-purge.yml`, `admission-archive-reconcile.yml`, and `finance-retention-cleanup.yml` via `workflow_dispatch` with **`dry_run: true`** first and review zero-PII counts.
9. **B2 Archive Round-Trip Drill (`Phases H–I`):** Archive 1 synthetic `Discharged` test patient to private Backblaze B2 (`bsf-patient-admission-archive-*`), inspect read-only inside `/admin/admissions/archives`, and restore cleanly back to `/admin/admissions`.
10. **Rollback Readiness:** Verify release-tag revert + pre-migration `db-restore-drill.yml` succeed before signing off **Phase L**.

#### B. Single-vCPU (`1 vCPU / 4 GB RAM`) Production Workload Placement
All batch CPU/memory-heavy tasks stay **strictly off the Hostinger KVM 1 VPS**:
- **Hostinger KVM 1 VPS Handles Only:** `bsf-frontend` (Next.js SSR/ISR) + `bsf-backend` (REST API, RBAC, lightweight `/admin` SPA, `1-concurrency` Sharp upload compression <= `5 MB`, and read-only `.json.enc` sidecar decryption in `/admin/admissions/archives`).
- **GitHub Actions Off-VPS Runners (`ubuntu-latest`, Public Repo Unlimited Free Minutes) Handle:** Headless Chromium Playwright PDF rendering (`CONCURRENCY=1`), `qpdf` PDF stream/object-stream optimisation, nightly `pg_dump` AES-256-GCM backups, Zstandard `.sql.zst.enc` archive reconciliation, daily DB/S3 quota monitoring, monthly 3-month invoice PDF purge, and monthly 3-month post-discharge finance cleanup.

#### C. Environment Buckets, Implemented Variables & Destructive Safety Guards
- **Dedicated Patient Admission & Finance Archive B2 Buckets (Completely Separate from DB Backups & Media):**
  - Pre-Production: **`bsf-patient-admission-archive-preprod`** *(Private, dedicated B2 App Key)*
  - Production: **`bsf-patient-admission-archive-prod`** *(Private, isolated B2 App Key)*
- **Implemented Environment Secrets & Variables (Never Store Real Secrets in Git):**
  - *Admission & Finance Archives (`Phases H–J`, GitHub Environment `preprod` / `production` + Backend Host `.env`):* `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY` *(64-char hex, separate from `BACKUP_ENCRYPTION_KEY`)*. **Always set all 6 explicitly:** `admission-archive-storage.service.ts` and `worker-main.ts` silently fall back to `BACKUP_S3_*` / `BACKUP_ENCRYPTION_KEY` (and `STORAGE_*` in the API service) when unset, which would mix archives with DB backups.
  - *Daily Monitoring (`Phase F`, GitHub Environment Variables `preprod` / `production`):* `DATABASE_STORAGE_LIMIT_MB` (`500` default; alerts at `70/80/90%`), `OBJECT_STORAGE_LIMIT_MB` (`1000` default; alerts at `60/70/80%`), `STORAGE_MONITOR_COOLDOWN_HOURS` (`24`).
  - *Finance B2 Archive Purge (GitHub Environment Variable `preprod` / `production`):* `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default; strictly purges `finance-archives/<env>/<YYYY>/<MM>/<folder>/finance-ledger.json.enc` older than N months IST via versioned B2 delete, skipping active readmissions and never touching `archives/<env>/...` clinical dossiers. If your CA/auditor requires longer statutory accounting retention, e.g., 6–7 years, set `72` or `84`).
  - *Backup Retention (`Phase G`, `db-backup.yml`, `#8` Locked):* `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1` (`5` daily + `1` monthly = `6` objects max).
  - *Safety Switch (Mandatory on Purge/Cleanup/Reconcile Workflows):* `DRY_RUN` (`true` by default on `workflow_dispatch`; must be explicitly switched to `false` to mutate live storage/DB). For scheduled runs of `invoice-retention-purge.yml`, live deletion runs by default unless `vars.INVOICE_RETENTION_DRY_RUN=true` is set to pause into dry-run mode. For scheduled runs of `finance-retention-cleanup.yml`, set `FINANCE_CLEANUP_DRY_RUN=false` only after Phase K sign-off (otherwise scheduled runs stay safely in dry-run). Multiple encrypted B2 objects per patient may exist (`admission_ep*.sql.zst.enc`, `metadata_ep*.json.enc`, and `finance-ledger.json.enc`), while `/admin/admissions/archives` keeps **strictly 1 `patient_archive_index` entry per admission episode** (`episode_id UNIQUE`). Subsequent finance cleanups decrypt & merge prior `finance-ledger.json.enc` history, skip patients with queued/running invoice or email jobs, and can be inspected read-only inside `/admin/admissions/archives` (**View Archived Finance Ledger (B2)**).
  - *Optional Low-Level Worker / Backup / Telemetry Overrides (Defaults Suffice):* `BSF_ACTIVE_TARGET_ENVIRONMENT` *(also read by `AdmissionArchiveStorageService` on backend host, falling back to `-prod` bucket suffix check)*, `PG_DUMP_BIN` / `PG_RESTORE_BIN` (`pg_dump` / `pg_restore`), `WORKER_LOCK_TTL_MINUTES` (`5`), `WORKER_MAX_JOBS_PER_RUN` (`500` in CLI; mapped from `inputs.max_jobs` in GHA), `BSF_RESEND_DAILY_SEND_LIMIT` *(mapped from GitHub var `RESEND_DAILY_SEND_LIMIT`, default `90`)*, `STORAGE_MEDIA_BUCKET` *(worker fallback alias)*, and `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` *(optional `@nestjs/observe` keys in `app.module.ts`)*.
- **Environment Isolation Guard:** `worker-main.ts` (`--confirm-env=preprod|production`) verifies `target_environment` matches bucket naming (`-preprod` vs `-prod`) and aborts immediately with exit code `1` on mismatch.

#### D. Active Scheduled Monitoring, Retention & Archive Workflows

| Workflow | Trigger / Schedule (IST) | CLI Command & Safety Controls | Target Secrets Scope & Responsibility |
| :--- | :--- | :--- | :--- |
| **`storage-usage-monitor.yml`** *(Phase F)* | Daily **`37 2 * * *`** (`08:07 AM IST`) + `workflow_dispatch` | `npm run worker:storage-monitor`; read-only; fails non-zero on DB/S3 outages (never reports `0 MB`) | GitHub Environment (`preprod` / `production`) `BSF_*`, `BSF_RESEND_API_KEY`, `DATABASE_STORAGE_LIMIT_MB`, `OBJECT_STORAGE_LIMIT_MB` |
| **`invoice-retention-purge.yml`** *(Phase E)* | Monthly **`15 21 2 * *`** (`02:45 AM IST` on 3rd) + `workflow_dispatch` (`dry_run`) | `npm run worker:invoice-retention-purge`; **executes on schedule** (pause with `vars.INVOICE_RETENTION_DRY_RUN=true`), `dry_run: true` default on manual dispatch; checks `generatedAt < now - 3 cal. months IST`; skips active jobs/emails | GitHub Environment `BSF_*` (incl. `BSF_ACTIVE_TARGET_ENVIRONMENT`, `BSF_SUPABASE_MEDIA_BUCKET`); deletes via Supabase Storage API, marks `PURGED`, preserves snapshots |
| **`finance-retention-cleanup.yml`** *(Phase J)* | Monthly **`45 21 2 * *`** (`03:15 AM IST` on 3rd) + `workflow_dispatch` (`dry_run`) | `npm run worker:finance-retention-cleanup`; **`DRY_RUN=true` default** (enable scheduled live run via `vars.FINANCE_CLEANUP_DRY_RUN=false`); exports `.json.enc` to B2 **first** (`#6`), permits `advance > 0` (blocks only pending dues), clears remaining/in-flight statement PDFs, deletes DB ledger rows, then purges B2 finance archives older than `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default, skips active readmissions) | GitHub Environment `BSF_*` (all Supabase S3 invoice creds required) + full `ADMISSION_ARCHIVE_*` + `FINANCE_B2_ARCHIVE_RETENTION_MONTHS`; preserves `audit_logs` & `patient_archive_index` |
| **`admission-archive-reconcile.yml`** *(Phase H)* | Weekly **`43 22 * * 6`** (Sun `04:13 AM IST`) + `workflow_dispatch` (`dry_run`) | `npm run worker:admission-archive-reconcile`; executes on schedule (`dry_run: true` default on manual dispatch); resets stale `ARCHIVING` / `RESTORE_PENDING` locks (>15m) & retries pending B2 cleanups | GitHub Environment `BSF_*` (`BSF_DATABASE_URL`, `BSF_ACTIVE_TARGET_ENVIRONMENT`, `BSF_SUPABASE_*_BUCKET`) + `ADMISSION_ARCHIVE_*` |
| **`db-backup.yml`** *(Phase G)* | Daily `30 20 * * *` (`02:00 AM IST`) + `workflow_dispatch` | `BACKUP_RETENTION_DAYS=5`, `WEEKS=0`, `MONTHS=1` (`5` daily + `1` monthly max); paired `.meta.json` + orphan prune | Repository secrets (`BACKUP_*`); `bsf-db-backups-preprod` → `-prod` at Phase 2 cutover |
| **`db-restore-drill.yml`** *(Phase G Complete)* | Monthly `0 22 1 * *` + `workflow_dispatch` | `--latest` selects newest verified snapshot with valid `.meta.json`; retains `--key` fallback | Ephemeral CI `postgres:17-alpine` + `prisma migrate status` verification |

---

### 6.3 Common Issues & Plain-English Debugging Guide

| Symptom / Error Message | Most Likely Cause | How to Fix (Step-by-Step) |
| :--- | :--- | :--- |
| **Public site loads, but enquiry form or browser calls show CORS error** | `FRONTEND_ORIGIN` in backend env does not match the exact browser URL (e.g., `www.` mismatch, `http` vs `https`, or trailing `/`). | Set `FRONTEND_ORIGIN` to exact scheme + domain with **no trailing slash** and redirect `www` → apex (or vice versa). |
| **Image upload fails with `413 Request Entity Too Large` on VPS** | Nginx defaults to a `1 MB` upload cap, whereas the app supports `5 MB` images. | Confirm `client_max_body_size 10m;` is inside the Nginx `admin.<domain>` server block and reload Nginx. |
| **Publish works in Admin UI, but Public Website still shows old text** | `REVALIDATE_WEBHOOK_URL` or `REVALIDATE_SECRET` mismatch between Backend and Frontend. | Verify `REVALIDATE_WEBHOOK_URL` points to `https://<frontend-domain>/api/revalidate` and `REVALIDATE_SECRET` matches identically on both apps. |
| **Backend refuses to start with `[Startup Blocked]`** | A required `.env` variable is missing/invalid (`SESSION_SECRET` < 32 chars, `MAIL_PROVIDER` omitted in production, `RESEND_API_KEY` missing for `MAIL_PROVIDER=resend`, or `INITIAL_SUPER_ADMIN_PASSWORD` missing). | Check Railway logs / `pm2 logs bsf-backend --lines 50` for the exact Zod validation field name and add/fix it. |
| **Database Poller (`db-keepalive.yml`) fails with `did not report db=up` or timeout** | `BACKEND_HEALTH_URL` is wrong/missing, backend service is down, or Supabase Free Tier paused after inactivity. | Open Supabase Dashboard and click **Restore project** if paused; confirm `BACKEND_HEALTH_URL` is `https://<backend-domain>/api/v1/health` in GitHub Secrets/Variables; check Railway/`pm2 status`. |
| **Nightly Backup (`db-backup.yml`) skips with `::notice:: Backup secrets ... not configured`** | One or more `BACKUP_*` secrets were placed inside a GitHub *Environment* instead of **Repository secrets**. | Move `BACKUP_DATABASE_URL`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_*` into **Settings → Secrets and variables → Actions → Repository secrets**. |
| **Backup fails with `Network is unreachable`, `server version mismatch`, or `Invalid URL`** | `BACKUP_DATABASE_URL` uses Supabase IPv6 host (`db.*.supabase.co`), wrong pooler port (`:6543`), or un-encoded `@`/`#`/`$`/`%` in the DB password. | Copy Supabase **IPv4 Session Pooler (`:5432`)** with `?sslmode=require&uselibpqcompat=true` (or Prisma Direct `db.prisma.io:5432`) and URL-encode special characters in the password (`encodeURIComponent`). |
| **Backup fails with `[Backup Config Blocked]`, `InvalidAccessKeyId`, or decryption auth-tag error** | `BACKUP_ENCRYPTION_KEY` is not 64 hex chars (`32 bytes`), Backblaze B2 `keyID`/`applicationKey` is wrong/restricted from `bsf-db-backups-preprod` / `bsf-db-backups-prod`, or wrong bucket name. | Verify B2 Application Key has **Read & Write** on the active bucket (`bsf-db-backups-preprod` in Phase 1; `bsf-db-backups-prod` in Phase 2); verify `BACKUP_S3_ENDPOINT` starts with `https://s3.`; verify `BACKUP_ENCRYPTION_KEY` matches the exact 64-char hex key generated earlier. |
| **Queueing PDF shows `GitHub Actions dispatch token/repository is not configured on the backend host`** | `GITHUB_ACTIONS_DISPATCH_TOKEN`, `GITHUB_REPOSITORY_OWNER`, or `GITHUB_REPOSITORY_NAME` is missing in Railway / VPS `.env`, or PAT expired. | Add all three plus `GITHUB_TARGET_ENVIRONMENT=preprod` *(or `production`)* to backend `.env`, restart backend, and confirm the fine-grained PAT (`Actions: Read & write`) hasn't expired. |
| **Queueing PDF triggers the wrong environment (`production` instead of `preprod` on Railway)** | `GITHUB_TARGET_ENVIRONMENT` was omitted in Railway while `NODE_ENV=production` is set. | Set `GITHUB_TARGET_ENVIRONMENT=preprod` in Railway Backend Variables and redeploy. |
| **GitHub PDF/Email Worker skips with `::notice:: ... secrets incomplete`** | One or more `BSF_*` secrets are missing inside the **`preprod`** or **`production`** GitHub Environment. | Open GitHub **Settings → Environments → `preprod` (or `production`)** and confirm all 10 `BSF_*` secrets (`BSF_DATABASE_URL`, `BSF_SUPABASE_S3_*`, `BSF_SUPABASE_INVOICE_BUCKET`, `BSF_SUPABASE_MEDIA_BUCKET`, `BSF_EMAIL_PROVIDER`, `BSF_RESEND_API_KEY`, `BSF_MAIL_FROM`) exist there. |
| **1st-of-month `10:30 AM` / `12:00 PM IST` cron skipped or delayed** | GitHub Actions occasionally delays or drops free scheduled crons at peak hours. | Go to Admin Portal `/admin/finance/statements` and click **Run Previous Month Batch** (then **Create Campaign** / **Send Campaign** in `/admin/finance/campaigns`), or trigger `workflow_dispatch` in GitHub **Actions**. |
| **Statement batch/campaign stuck in `PENDING` or `FAILED`** | Worker ran before secrets were fixed, S3 credentials mismatched, or a runner timed out (`lock_expires_at` auto-recovers after 5 min). | Open `/admin/finance/batches` → inspect **View Batch** `Last Error`; fix secret if needed and click **Retry Failed**, or click **Delete**/**Remove** on unstarted `PENDING` queues to start clean. |
| **Supabase S3 media images return `403`/broken OR private invoice downloads fail** | Media bucket (`bsf-*-media`) has Public OFF, invoice bucket (`bsf-*-invoices`) shares name with media bucket, or `STORAGE_PUBLIC_BASE_URL` doesn't match Supabase public path. | In Supabase **Storage**, verify `bsf-*-media` has **Public bucket = ON** and `bsf-*-invoices` has **Public bucket = OFF** with distinct names; ensure `STORAGE_ENDPOINT` uses your S3 endpoint (`https://<ref>.storage.supabase.co/storage/v1/s3`) and `STORAGE_PUBLIC_BASE_URL` uses `https://<ref>.supabase.co/storage/v1/object/public/<media-bucket>`. |
| **`prisma db seed` fails with `P2021: The table public.permissions does not exist in the current database`** | Target PostgreSQL database (e.g., a brand-new Supabase database after updating `DATABASE_URL`) has unapplied Prisma migrations (`prisma migrate deploy` was not run first, or Railway hasn't redeployed with the `npx --no-install prisma migrate deploy && npm run start:prod` start command). | From `apps/backend`, verify with `railway.cmd run npx --no-install prisma migrate status` (or `npx --no-install prisma migrate status` on VPS), run `railway.cmd run npx --no-install prisma migrate deploy` **first** to create all tables, and **then** run `railway.cmd run npx --no-install prisma db seed`. On Windows PowerShell, use `railway.cmd` instead of `railway` if `railway.ps1` is blocked by execution policy. |
| **Resend API returns `401`/`403` (`validation_error` / restricted recipient)** | Invalid `RESEND_API_KEY`, expired key, or `onboarding@resend.dev` used to email someone other than your Resend account owner email. | Pre-Prod: test only to your Resend owner email; Prod: verify your custom domain (`SPF`/`DKIM`/`DMARC`) in Resend and use `Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>`. |
| **Guardian did not receive monthly PDF statement or shows `Excluded`** | Guardian email is unverified, opted out (`Excluded`), PDF still rendering, Resend hit `90/day` UTC quota (`RETRY` next day), or DNS missing DMARC. | Open `/admin/admissions/:patientName` and click **Verify Guardian Email**; wait for batch `COMPLETED` before creating campaign; inspect `/admin/finance/delivery-logs` (`ACCEPTED` vs `BOUNCED` vs `PENDING`) and the live UTC quota banner. |
| **Build stops suddenly with `Killed` or `exit code 137` on Hostinger KVM 1** | The server hit memory pressure during `npm run build`, or another process consumed available resources. | Check `free -h`, `swapon --show`, and `dmesg -T | tail -50`; run `pm2 stop all` before building, build one app at a time, and keep `NODE_OPTIONS="--max-old-space-size=1024"`. Swap is optional and does not replace capacity planning. |
| **VPS disk fills up (`df -h` > 85%) or HTTPS certificate expires** | PM2 log files grew large over months or Certbot timer/Nginx port 80 was blocked. | Run `pm2 flush` and `pm2 install pm2-logrotate`; run `sudo certbot renew --dry-run` and check `sudo ufw status` allows `Nginx Full` (`80/443`). |
| **`NEEDS_REVIEW` banner shown on Admission Dossier** | Pre-existing legacy record had missing `Discharge Date` on `Discharged` status or `Discharge Date < Admission Date` (`#7`). | Click **Edit Dossier** → enter valid `Admission Date` and `Discharge Date` (`>= Admission Date`) → save. The `NEEDS_REVIEW` flag clears automatically. |
| **Cannot save Admission as `Discharged` (pending dues or missing date error)** | Patient still has unpaid pending balance (`> ₹0`) or `Discharge Date` field was left empty / set earlier than `Admission Date`. | Settle pending transactions under **Open Patient Finance** first (advance credit is allowed) and enter a valid `Discharge Date` before marking `Discharged`. |
| **Archive Dossier to B2 / Restore fails with `[Admission Archive Config Blocked]` or `zstdCompressSync` error** | Missing `ADMISSION_ARCHIVE_ENCRYPTION_KEY` / B2 keys on backend host, wrong key on restore, or VPS is running Node older than `22.15` (pre-Zstd). | Add `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (64 hex chars) + `ADMISSION_ARCHIVE_S3_*` to Railway/VPS `.env` and GitHub Environment; upgrade VPS to Node **24 LTS** (§5.3). |
| **Statement shows `PDF Purged (Snapshot Kept)` and PDF download fails (`400`)** | Physical PDF was pruned when a newer version replaced it or purged after the 3-calendar-month retention policy. | Click **Preview** to view/print the preserved immutable snapshot in browser, or click **Regenerate** to issue a fresh downloadable PDF. |
| **Patient portrait missing after Phase D privacy move (`#5`)** | Legacy photos in `bsf-*-media/admissions/patients/*` haven't been moved to private `bsf-*-invoices/patient-photos/`, or user lacks `admission:read`. | Run `npm run migrate:patient-photos -- --dry-run` then `--execute` inside `apps/backend` (or Railway CLI) so legacy photos copy cleanly into the private bucket. |
| **`npx prisma ...` prompts `Need to install prisma@8.x`** | Command was run outside `apps/backend` or in a container without `apps/backend/node_modules/.bin/prisma`. | Press **`n`** to cancel immediately — this repo is pinned to **Prisma `7.10.1`**. `cd apps/backend` and use `npx --no-install prisma ...` (or `npm run prisma:*` / `./node_modules/.bin/prisma`); only if `node_modules` isn't installed in that container, run `npx prisma@7.10.1 ...`. |
| **`prisma migrate deploy` fails with `P3018` (`relation already exists`) or `P3009` (`failed migrations`)** | A table was created earlier (e.g. via `db push` or manual SQL) without a matching row in `_prisma_migrations`, leaving a failed migration entry. | Verify the migration SQL is idempotent (`IF NOT EXISTS`) and matches `schema.prisma`, then run from `apps/backend`: `npx --no-install prisma migrate resolve --rolled-back <migration_name>` followed by `npx --no-install prisma migrate deploy` and `npx --no-install prisma migrate status` (or `--applied` if you verified the schema already matches and don't want to re-run SQL). |
| **Received `Storage Usage Monitor` `WARNING`/`HIGH`/`CRITICAL` email** | Supabase Database approached `70/80/90%` of `500 MB` or Object Storage approached `60/70/80%` of `1000 MB`. | Inspect category MBs in the email; run `invoice-retention-purge.yml` or `finance-retention-cleanup.yml` with `dry_run=true` first to check reclaimable space before executing, or upgrade Supabase tier (`system_storage_alert_states` automatically emails `RESOLVED` when back under thresholds). |

---

### 6.4 Emergency Recovery Playbook: Host Crash, Database Outage, or Failed GitHub Actions (Step-by-Step for Beginners)

> **First — Don't Panic. Your Data Is Safe.**
> Even if your server completely crashes, freezes, or gets wiped, **none of your records are stored on that server**:
> - **Patient records, CMS pages, users & enquiries** live in **Supabase PostgreSQL**.
> - **Uploaded photos & PDF invoices** live in **Supabase Storage**.
> - **Encrypted database backups & patient dossier/finance archives** live in **Backblaze B2**.
>
> You are only restarting the "front window" (website/backend) or checking the external cloud service.

#### Quick Triage — Pick the Matching Scenario

| What You See | Jump To |
| :--- | :--- |
| Pre-Production (`railway.app` / `vercel.app`) won't load or crashes | **Part A — Phase 1 (Railway + Vercel)** |
| Production (`bolpurshantifoundation.org` / `admin.*`) is down, frozen, very slow, or SSH won't connect | **Part B — Phase 2 (Hostinger KVM 1 VPS)** |
| Site loads, **but** login/data shows errors, `/api/v1/health` shows `"db": "down"`, or Supabase emails say project paused | **Part C — Database Crash, Pause, or Unavailability** |
| PDFs aren't generating, emails aren't sending, or nightly backup sent a red failure email | **Part D — GitHub Actions Worker / Cron / Backup Failing** |
| You just finished a fix and want to confirm everything is healthy | **Part E — 4-Step "Is Everything Back Online?" Checklist** |

---

#### Part A — Phase 1 Crash / Freeze / High CPU or RAM (Railway + Vercel)

*No Linux commands needed — everything is button-based in your browser.*

1. **Check the Backend (`Railway`):**
   - Open [railway.app](https://railway.app) → sign in → click your **BSF Pre-Prod Backend** project → click the backend service card.
   - Click the **Observability / Metrics** tab:
     - Look at **CPU** and **RAM**. If RAM hits the limit repeatedly, the service is crashing (`OOM` / Out of Memory) and restarting in a loop.
   - Click the **Deployments** tab → click the latest deployment → click **View Logs**:
     - If you see `[Startup Blocked]`, scroll down to read the exact missing variable name under **Variables** and restore it.
     - If it is frozen or stuck, click the **three dots (`...`)** on the latest deployment → click **Restart** *(or **Redeploy** if Restart does not help)*.
   - Wait **2–3 minutes**, then open `https://<your-railway-url>/api/v1/health` in a browser. Look for `"db":"up"`.
2. **Check the Public Website (`Vercel`):**
   - Open [vercel.com/dashboard](https://vercel.com/dashboard) → click your **BSF Website** project → **Deployments**.
   - If the latest deployment shows **Error**, click **`...` → Redeploy**.
   - If the site loads with an error message saying the service is unavailable, the problem is almost always the **Backend (Step 1)** or **Database (Part C)** — not Vercel.
3. **If Railway keeps crashing on startup:**
   - Open **Deployments** → find the **previous green deployment** → click **`...` → Redeploy** to roll back to the last working version immediately.
   - Screenshot the error log and share it with your developer.

---

#### Part B — Phase 2 Crash / Freeze / High CPU or RAM (Hostinger KVM 1 Ubuntu VPS)

Follow these steps **in order**. Stop as soon as the site comes back online.

##### Step B1 — Restart the Server from Hostinger's Website (No Technical Skills Needed)
1. Log in to **Hostinger hPanel** → left menu **VPS** → click your **KVM 1** server.
2. Check the **CPU**, **RAM**, and **Disk** graphs on the overview page:
   - Write down (or screenshot) which graph spiked near `95–100%`.
3. Click the **Reboot** button (at the top right of the VPS panel) → confirm **Reboot**.
4. **Wait 2 to 3 minutes** while Ubuntu restarts.
5. Open `https://<foundation-domain>` and `https://admin.<foundation-domain>/api/v1/health` in your browser.
   - If both work and look normal, jump straight to **Part E** to finish checking!

##### Step B2 — If It Still Won't Load After Reboot, Open the Terminal
- **Easy Option (Browser — no app needed):** Inside Hostinger hPanel → your VPS → click **Browser terminal** (at the top right). Log in with your `deploy` user (or `root` if needed).
- **Alternate Option (from Windows PowerShell):**
  ```powershell
  ssh deploy@<YOUR_VPS_IP>
  ```
  *(If the server is completely frozen and even Browser Terminal won't respond, click **Force Stop** in hPanel, wait 30 seconds, then click **Start**.)*

##### Step B3 — Copy & Paste These 5 Check Commands (Safe — Read-Only)
Run them one by one to see what is wrong:

```bash
pm2 status
free -h
df -h
top -bn1 | head -n 20
pm2 logs --lines 40 --nostream
```

**How to read what you see (Plain English):**
- **`pm2 status`:** Look at the `status` column for `bsf-backend` and `bsf-frontend`. Both must say **`online`** (green). If either says **`stopped`** or **`errored`**, go to **Step B4**.
- **`free -h`:** Look at the `available` column on the `Mem:` row. If it is very low (e.g. under `200Mi`), memory ran out.
- **`df -h`:** Look at the `Use%` column for `/`. If it is **`90%`–`100%`**, the disk is full (see log cleanup in **Step B4**).
- **`top`:** Shows which program is eating CPU or RAM at the top of the list (e.g. `node`, `npm`, `next-build`).
- **`pm2 logs`:** Shows the last 40 lines of error messages. If you see `[Startup Blocked]`, a line in `.env` is missing or mistyped.

##### Step B4 — Bring the Apps Back Up Safely
Run these commands in order:

```bash
# 1. Clear giant old log files if disk was near 90-100%
pm2 flush

# 2. Restart both apps using the saved PM2 profile
cd /var/www/bsf-website
pm2 resurrect || pm2 start ecosystem.config.cjs
pm2 reload ecosystem.config.cjs --update-env
pm2 save

# 3. Restart the web front door (Nginx)
sudo nginx -t
sudo systemctl restart nginx

# 4. Confirm both apps respond locally
curl -i http://127.0.0.1:4000/api/v1/health
curl -I http://127.0.0.1:3000
pm2 status
```

##### Step B5 — If CPU or RAM Spikes Immediately Again
1. **Stop any running `npm run build` / `git pull` update** (press `Ctrl+C` in the terminal running it). Never build frontend and backend at the same time on KVM 1 (`1 vCPU / 4 GB RAM`).
2. **Add a 2 GB emergency swap cushion** *(only if `swapon --show` printed nothing — gives Ubuntu breathing room so it slows down instead of crashing)*:
   ```bash
   sudo fallocate -l 2G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   free -h
   ```
3. **If a recent code update caused the crash loop:** Roll back to the previous working version:
   ```bash
   cd /var/www/bsf-website
   pm2 stop all
   git log -n 5 --oneline
   git checkout <LAST_GOOD_COMMIT_OR_TAG>
   cd apps/backend && NODE_OPTIONS="--max-old-space-size=1024" npm run build
   cd ../frontend && NODE_OPTIONS="--max-old-space-size=1024" npm run build
   cd /var/www/bsf-website && pm2 start ecosystem.config.cjs && pm2 save
   ```
4. **If traffic genuinely outgrew 1 vCPU / 4 GB RAM:** Open Hostinger hPanel → **VPS → Upgrade** and move to **KVM 2** (2 vCPU / 8 GB RAM). Your IP, files, and settings stay intact.

##### Step B6 — Worst Case: Server Completely Destroyed or Unrecoverable
Because your database, photos, PDFs, and backups all live **outside** the VPS:
1. Provision a fresh **Ubuntu 24.04 LTS** VPS in Hostinger hPanel (or reinstall OS from hPanel).
2. Update your DNS `A` records (`@` and `admin`) to the new VPS IP **only if** the IP changed.
3. Follow **§5.3 → §5.4 (skip creating new DB/buckets — reuse existing Production ones!) → §5.5 (skip `prisma db seed`!) → §5.6 → §5.7**.
4. Your existing database records, uploaded photos, PDF invoices, and B2 archives reconnect automatically with **zero data loss**.

---

#### Part C — Database Crash, Free-Tier Pause, or Outage (Supabase PostgreSQL)

*Symptoms: Public pages fail to load dynamic content, `/admin/login` fails, or `https://<backend-url>/api/v1/health` returns `503` / `"db":"down"`.*

1. **Check if Supabase Paused Your Project (Most Common Free-Tier Cause):**
   - Log in to [supabase.com/dashboard](https://supabase.com/dashboard) → open your project (`bsf-preprod` or `bsf-prod`).
   - If you see a banner saying **"Project is paused"**, click **Restore project**.
   - Wait **2–5 minutes** until status turns green (**Healthy**).
   - Refresh `https://<backend-url>/api/v1/health` — it should switch back to `"db":"up"` automatically (no server restart needed).
2. **Check Supabase Service Health & Quota:**
   - Check [status.supabase.com](https://status.supabase.com) to confirm there is no regional outage (`ap-northeast-1` / `ap-south-1` / `ap-southeast-1`).
   - Inside Supabase → **Project Settings → Usage**: confirm **Database size** is below `500 MB` (if full, run `invoice-retention-purge.yml` / `finance-retention-cleanup.yml` with `dry_run=true` first, or upgrade Supabase tier).
3. **Verify Connection String Hasn't Changed:**
   - Ensure `DATABASE_URL` (and `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` if set) uses the **IPv4 Session Pooler (`:5432`)** with `?sslmode=require&uselibpqcompat=true` — **never `:6543`**.
   - After changing any password in Supabase, URL-encode special characters (`@`, `#`, `$`, `%`), update Railway Variables (or VPS `apps/backend/.env`), and restart the backend (`pm2 reload ecosystem.config.cjs --update-env`).
4. **If Data Was Accidentally Corrupted or Deleted (Full Disaster Restore):**
   - **Never** run restore commands hastily over live production without saving a snapshot first.
   - Follow **§6.2.6** to restore the latest encrypted `.dump.enc` snapshot from Backblaze B2 (`bsf-db-backups-preprod` or `bsf-db-backups-prod`) using your offline `BACKUP_ENCRYPTION_KEY`, verify with `npx --no-install prisma migrate status`, and switch the backend back on.

---

#### Part D — GitHub Actions Worker, Monthly Cron, or Backup Failing

*Symptoms: Red `X` email from GitHub Actions, PDF stays `PENDING`/`FAILED`, emails aren't sent, or nightly backup didn't run.*

1. **Open the Failed Run:**
   - Go to GitHub → **Actions** tab → click the red **`X`** workflow run → click the failed job → read the red error line at the bottom.
2. **Match the Error to the Fix:**

| What the Red Log Says | Plain-English Fix |
| :--- | :--- |
| `secrets incomplete` / `not configured` | Go to **Settings → Environments → `preprod` (or `production`)** for `BSF_*` & `ADMISSION_ARCHIVE_*` secrets, OR **Settings → Secrets and variables → Actions → Repository secrets** for `BACKUP_*` & `BACKEND_HEALTH_URL`. Restore the missing value and click **Re-run all jobs**. |
| `GitHub Actions dispatch token ... not configured` or `401`/`403` | Your fine-grained GitHub PAT (`GITHUB_ACTIONS_DISPATCH_TOKEN`) expired. Generate a new PAT with **Actions: Read & write** on this repo, update Railway Variables (or VPS `.env`), and restart the backend. |
| Statement job stuck in `PROCESSING` after a crash/timeout | **Do nothing for 5 minutes** — `lock_expires_at` expires automatically after `5 minutes`. Then open `/admin/finance/batches` → click **Retry Failed** (or manually run `financial-statement-worker.yml` from GitHub **Actions**). |
| PDF uploaded to S3 (`UPLOADING`), worker died before marking `READY` | Just click **Retry Failed** (or re-run `financial-statement-worker.yml`). The worker checks `HeadObject` checksum and promotes it directly to `READY` without re-rendering Chromium. |
| 1st-of-month cron was skipped or delayed | Open `/admin/finance/statements` → click **Run Previous Month Batch** (once `COMPLETED`, open `/admin/finance/campaigns` → **Send Campaign**). Or trigger `financial-statement-scheduler.yml` manually in GitHub **Actions**. |
| Resend email failed (`401`/`403` or quota reached) | Pre-Prod can only send to your Resend account owner email while using `onboarding@resend.dev`. Production uses your verified domain sender. If daily quota (`90/day` UTC) was hit, queued emails retry automatically the next day. |
| `db-backup.yml` failed with `Network is unreachable` or `InvalidAccessKeyId` | Confirm `BACKUP_DATABASE_URL` uses **IPv4 Session Pooler (`:5432`)** and B2 Application Key has **Read & Write** on the active bucket (`bsf-db-backups-preprod` / `bsf-db-backups-prod`). Re-run `db-backup.yml` manually after fixing. |
| `admission-archive-reconcile.yml` shows `deferredLockBusyCount > 0` | Normal when an admin is actively archiving/restoring a patient at the same moment. It will finish safely on the next scheduled run (no data lost). |

---

#### Part E — 4-Step "Is Everything Back Online?" Checklist

Complete all 4 checks before declaring the outage resolved:

- [ ] **1. Health Endpoint:** Open `https://<backend-domain>/api/v1/health` → shows HTTP `200` and `"db":"up"`.
- [ ] **2. Public Website:** Open `https://<frontend-domain>` → homepage, services, and enquiry form load with a valid HTTPS padlock and zero error banners.
- [ ] **3. Admin Portal:** Open `https://<backend-domain>/admin` → log in, open `/admin/admissions` and `/admin/finance/overview`, confirm records look normal.
- [ ] **4. Background Workers (only if Part C/D happened):** Open GitHub **Actions** → confirm the latest `db-keepalive.yml` is green (and manually trigger `db-backup.yml` once if there was a database outage).

---

### 6.5 Website ON / OFF (Maintenance Mode) — Behaviour & All Use-Cases

This section explains **exactly** how the **`Website ON / OFF`** toggle (`/admin/settings` → **`Website ON / OFF`**) behaves in every normal and failure scenario so there are zero surprises.

> **Key Rule:** There are **two completely separate** maintenance screens — never confuse them:
> 1. **Manual DB Toggle (`site_availability.maintenanceMode` in Supabase PostgreSQL):** Only changes when a **`SUPER_ADMIN`** clicks **Switch Website OFF / ON** and saves. It **never** flips automatically on a crash.
> 2. **Nginx Static Fallback (`apps/frontend/public/maintenance.html` on Phase 2 VPS):** Triggered purely by HTTP `502 / 503 / 504` when `bsf-frontend` is stopped/crashed while Nginx is still running. It **never** touches PostgreSQL or flips `maintenanceMode`.

#### A. Quick Reference — Defaults, Permissions & Effects

| Property | Behaviour |
| :--- | :--- |
| **Default on fresh/existing DB** | **Website ON (`maintenanceMode: false`)** — no DB row or migration required |
| **Who can toggle it** | **`SUPER_ADMIN` only** — tab is hidden from other roles, and backend rejects non-`SUPER_ADMIN` requests with **`403 Forbidden`** (even if they hold `settings:manage`) |
| **Confirmation & audit trail** | Turning OFF asks for explicit confirmation; every ON/OFF change logs `WEBSITE_MAINTENANCE_MODE_TOGGLED` in immutable `audit_logs` |
| **Cache update speed** | Fires `revalidateTag('settings', { expire: 0 })` + `revalidatePath('/', 'layout')` immediately — no stale cached pages |
| **Customizable fields** | Heading (`title`), public message (`message`), optional short `expectedBack` note (**no** hardcoded countdown timer), plus verified phone/WhatsApp/email/address automatically pulled from `contact_info` |

#### B. What Stays Online vs. Paused When `Website OFF` (`maintenanceMode: true`)

| Surface | Status While `maintenanceMode: true` |
| :--- | :--- |
| Public website routes (`/`, `/about`, `/services`, `/enquire`, etc.) | Shows branded **Maintenance Screen** with custom message + verified contact links |
| Public enquiry submission (`POST /api/v1/enquiries`) | **Paused** — returns HTTP **`503`** (`SITE_UNDER_MAINTENANCE`); nothing saved or emailed |
| Admin Portal (`/admin`) & all backend APIs | **100% Online** (admissions, episodes, finance, statements, CMS, media, users, settings) |
| Signed Admin Draft Preview (`/api/preview`) | **100% Online** — inspect page changes privately before turning the website back ON |
| Health check (`GET /api/v1/health`) & `db-keepalive.yml` | **100% Online** — Supabase free-tier keepalive keeps working normally |
| GitHub Actions workers (PDFs, emails, backups, retention, reconcile) | **100% Online** |

#### C. All Failure & Crash Use-Cases

| Scenario | What `maintenanceMode` Does | What Visitors See | What Happens When Recovered |
| :--- | :--- | :--- | :--- |
| **Website is LIVE (`false`) and `bsf-frontend` crashes** | **Stays `false`** (never auto-flips) | **Phase 2 VPS:** Nginx serves static `public/maintenance.html` on `502/503/504`. **Phase 1 Vercel:** Vercel handles retries/errors independently. | Visitors automatically see the normal **live website** again — nothing to toggle. |
| **Website is LIVE (`false`) and `bsf-backend` briefly glitches** | **Stays `false`** (fail-open) | Public pages keep serving `lastKnownGoodSettings` / fallback defaults (**live site**, not Maintenance screen). Online enquiry submit shows a temporary error until backend returns. | Normal traffic & enquiries resume automatically. |
| **Website is LIVE (`false`) and the entire VPS powers off** | **Stays `false`** | Browser connection error / timeout *(nothing on the dead VPS can respond — use an external proxy like **Cloudflare Free** if you want a custom page when the whole VPS is dead)*. | After reboot/recovery (`§6.4`), the **live website** comes right back automatically. |
| **Website is OFF (`true`) and only `bsf-backend` crashes** | **Stays `true`** (persisted in Supabase) | Next.js keeps serving the last cached Maintenance Screen (or Nginx serves static `maintenance.html` on `502/503/504`). Enquiries fail safely. | After backend restarts, site **stays in Maintenance Mode** until a `SUPER_ADMIN` switches it ON. |
| **Website is OFF (`true`) and only `bsf-frontend` crashes** | **Stays `true`** (persisted in Supabase) | **Phase 2 VPS:** Nginx serves static `public/maintenance.html`. | After `bsf-frontend` restarts, your custom dynamic Maintenance Screen (with phone/WhatsApp/email & `expectedBack` note) resumes automatically. |
| **Website is OFF (`true`) and the entire VPS powers off** | **Stays `true`** (persisted in Supabase) | Browser connection error / timeout *(unless fronted by Cloudflare Free)*. | After reboot/rebuild (`§6.4`), both apps come back **still in Maintenance Mode** until a `SUPER_ADMIN` turns the website back **ON**. |

---

## 7. LIVING DOCUMENT CHANGE LOG

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-03` | Sayok | Created isolated, plain-English two-phase `deploymentPlan.md` (Phase 1: Pre-Production on Vercel + Railway → Sign-Off Gate → Phase 2: Production on GoDaddy VPS) synthesised from all `@docs` specifications and verified codebase build/env requirements. |
| `1.1` | `2026-12-09` | Sayok | Migrated Railway pre-production & GoDaddy VPS production transactional email instructions from SMTP to **Resend HTTPS Email API** (`MAIL_PROVIDER=resend`, official `resend` SDK), documented `onboarding@resend.dev` testing recipient restrictions, kept `MAIL_PROVIDER=smtp` strictly as an optional fallback for local Mailpit/custom hosts, and added Resend email troubleshooting guides. |
| `1.2` | `2026-12-15` | Sayok | Added **§6.2.5 Free-Cost Database Keepalive Polling** (preventing free-tier PostgreSQL inactivity pauses via scheduled `GET /api/v1/health`) and **§6.2.6 Free-Cost, No-Card Encrypted Database Backup & Restore Plan** (private **Backblaze B2** `bsf-db-backups` bucket [`10 GB` free, no credit card required], streaming AES-256-GCM `pg_dump` / `pg_restore`, GFS retention, and monthly CI restore drills). |
| `1.3` | `2026-12-15` | Sayok | Standardized **both Phase 1 (Pre-Prod) and Phase 2 (Prod)** to host PostgreSQL on a **separate, free, no-credit-card managed PostgreSQL service in Asia** (Supabase Free Tier Mumbai/Singapore or Prisma Postgres Singapore — never on Railway Postgres or the GoDaddy VPS), removed local VPS Postgres Option B, added `DIRECT_URL` support, and documented GitHub Actions IPv4 Session Pooler (`:5432`) + `postgresql-client-17` requirements for production backups. |
| `1.4` | `2026-12-15` | Sayok | Updated **§6.2.7** to align with the **Phase 0 Discovery & 12-Milestone Financial Automation Architecture** (`docs/financial-automation/`): off-VPS Playwright `SF-REP-04` HTML-to-PDF on GitHub Actions (`CONCURRENCY=1`), private Supabase S3 invoice buckets (`bsf-preprod-invoices` / `bsf-prod-invoices`) with short-lived presigned URLs, PostgreSQL `FOR UPDATE SKIP LOCKED` queue, explicit guardian verification, and Resend free-tier daily quota deferral. |
| `1.5` | `2026-12-15` | Sayok | Locked all 7 **Step 64** decisions in **§4.2–§4.3 & §6.2.7** (`ap-northeast-1` Pre-Prod Supabase, Admin-only guardian verification, direct `< 5 MB` PDF attachments, Public repo zero-PII logs, hybrid S3 archival/preview, removed stale `CRON_SECRET`), and added novice Backblaze B2 click-by-click setup & exact GitHub Secret names for **Step 63** in **§6.2.6**. |
| `1.6` | `2026-12-16` | Sayok | Made [`deploymentPlan.md`](file:///d:/BSF%20Website/docs/deploymentPlan.md) a complete beginner-ready Pre-Prod, Production, Maintenance & Debugging handbook: added click-by-click Supabase S3 bucket/key setup (§4.2, §5.4), fine-grained GitHub PAT & Environment/Repository secret split (§4.4 Step 1.3b), Pre-Prod & Prod verification items (§4.5, §5.7), `GITHUB_TARGET_ENVIRONMENT` & `RESEND_WEBHOOK_SECRET` vars, emergency Backblaze B2 `db:restore` guide (§6.2.6), Supabase keepalive/`cron-job.org` & unpause steps (§6.2.5), **§6.2.8 Routine Maintenance Calendar**, and expanded **§6.3 Common Issues & Plain-English Debugging Guide**. |
| `1.7` | `2026-12-16` | Sayok | Documented running `npx --no-install prisma migrate deploy` before `npx --no-install prisma db seed` (fixing `P2021: The table public.permissions does not exist` on fresh Supabase DBs), added Windows `railway.cmd` guidance in **§4.3** & **§6.3**, and clarified Supabase `.storage.supabase.co/storage/v1/s3` (`STORAGE_ENDPOINT`) vs `.supabase.co/storage/v1/object/public/...` (`STORAGE_PUBLIC_BASE_URL`) in **§4.2** & **§6.3**. |
| `1.8` | `2026-12-16` | Sayok | Separated Backblaze B2 private backup buckets into **`bsf-db-backups-preprod`** (Phase 1 Pre-Production) and **`bsf-db-backups-prod`** (Phase 2 Production, isolated bucket + Application Key) across **§4.4–§4.5**, **§5.4**, **§5.7**, **§6.2.6**, **§6.2.8**, and **§6.3**. |
| `1.9` | `2026-12-17` | Sayok | Added step-by-step manual testing instructions for **Financial Statement Monthly Scheduler (`financial-statement-scheduler.yml`)** and **Financial Email Monthly Dispatcher (`financial-email-scheduler.yml`)** in **§4.5** (Pre-Production checklist), **§5.7** (Production checklist), and **§6.2.7 F** (detailed non-expert `workflow_dispatch` guide), and noted `<PATIENT_NAME>_<PATIENT_ID>_<YYYY-MM>_v1.pdf` naming and UI guardian verification visibility. |
| `1.10` | `2026-12-17` | Sayok | Aligned **Phase 1** vs **Phase 2** hosting descriptions across [`deploymentPlan.md`](file:///d:/BSF%20Website/docs/deploymentPlan.md) and [`architecturePlan.md`](file:///d:/BSF%20Website/docs/architecturePlan.md): **Vercel** (Frontend) + **Railway** (Backend) apply strictly to **Phase 1 Pre-Production**, while **Phase 2 Production** hosts both Public Frontend (`Next.js`) and Backend + Admin UI (`NestJS`) on the **GoDaddy 1 vCPU / 2 GB RAM VPS** with external Free Asia Managed PostgreSQL and GitHub Actions workers/backups. |
| `1.11` | `2026-12-17` | Sayok | Added initial invoice signatory name/signature upload note (`/admin/settings` → **Identity & Logo** for `SF-REP-04` PDF branding; later renamed to Invoice Signatory (Authority) and extended with designation below the name) and synchronized Step 42B / Step 64 migration verification through `20261217160000_allow_reissued_monthly_batches` in **§5.7**. |
| `1.12` | `2026-12-22` | Sayok | Updated Pre-Production status and added **§6.2.9 Planned Expansion Rollout, Off-VPS Monitoring, Archival & Retention Cleanup (`Phases A–L`)** documenting the 10-step safe Pre-Prod rollout, GoDaddy 2 GB VPS off-loading guarantees, `bsf-patient-admission-archive-preprod` / `-prod` B2 buckets, `DRY_RUN=true` safeguards, planned workflow schedule/concurrency/secrets specs, and **Phase G** `5 daily + 1 monthly` backup retention update (`#8`). |
| `1.13` | `2026-12-22` | Sayok | Synchronised all implemented **Phases B–J & K** deployment, maintenance, and troubleshooting steps for both **Pre-Prod (Railway + Vercel)** and **Production (GoDaddy VPS)**: updated exact env var names (`ADMISSION_ARCHIVE_S3_*`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY`, `DATABASE_STORAGE_LIMIT_MB`, `OBJECT_STORAGE_LIMIT_MB`, `STORAGE_MONITOR_COOLDOWN_HOURS`), added Node 24 LTS Zstd guidance, `migrate:patient-photos` runbook (`#5`), `bsf-patient-admission-archive-*` B2 setup steps, active workflow cron/DRY_RUN table, and plain-English debugging rows for archives, purged PDFs, `NEEDS_REVIEW`, and storage monitor alerts. |
| `1.14` | `2026-12-22` | Sayok | Closed Pre-Prod & Prod doc gaps: added click-by-click **Phase 1 Backblaze B2** `bsf-patient-admission-archive-preprod` setup (§4.2) and 5th secret `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (§3.3); documented silent `BACKUP_*`/`STORAGE_*` fallback warning across Phase 1, Phase 2 & §6.2.9; added **Node 24 (`zstd`)** pinning note for Railway (§4.3, §4.5); added optional **Resend webhook** setup (`RESEND_WEBHOOK_SECRET`) and Invoice Signatory (Authority) name, designation, and signature check for both phases; documented `storage-usage-monitor.yml` `SUPER_ADMIN` email recipient rule and updated [storage-usage-monitor.yml](file:///d:/BSF%20Website/.github/workflows/storage-usage-monitor.yml) to read `secrets.BSF_MAIL_FROM` before `vars.BSF_MAIL_FROM`; updated stale `db-backup.yml` retention (`5/0/1`) and `db-restore-drill.yml` status text in §6.2.6 & §6.2.9. |
| `1.15` | `2026-12-22` | Sayok | Added Backblaze B2 operational notes across **§4.2**, **§5.4**, **§6.2.6**, and **§6.2.8** for all 4 buckets: Lifecycle rule (**Keep only the last version of the file**), **Object Lock Disabled**, `forcePathStyle: true` endpoint format (no bucket name / no trailing `/`), explicit `keyID` / `applicationKey` env var mapping in **§5.4**, and combined `10 GB` free-tier check covering both DB backup and admission archive buckets. |
| `1.16` | `2026-12-22` | Sayok | Moved click-by-click **Pre-Prod Backblaze B2 database backup setup** (`bsf-db-backups-preprod`) into **§4.2 Step 1.1** alongside `bsf-patient-admission-archive-preprod` (as **3a** & **3b**) so all Phase 1 cloud setup lives in chronological order before Railway/GitHub steps; updated **§4.3** / **§4.4 Step 1.3b** cross-references, replaced the duplicated/stale setup list in **§6.2.6** with pointers to **§4.2 item 3a** and **§5.4**, and corrected `postgres:16-alpine` → `postgres:17-alpine` in **§6.2.6**. |
| `1.17` | `2026-12-22` | Sayok | Added **§6.2.1 Repeat Runbook: Every Time You Make a Database Schema Change (Pre-Prod & Production)** with a decision table (`generate` / `migrate deploy` / `db seed`) and copy-pasteable commands for Local PowerShell, Phase 1 Pre-Production (`railway.cmd`), and Phase 2 Production (GoDaddy VPS over SSH). |
| `1.18` | `2026-12-22` | Sayok | Documented `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default) for automated prefix-scoped Backblaze B2 finance archive purging inside `finance-retention-cleanup.yml` (with active-readmission skip guard, versioned delete, and `72`/`84`-month statutory retention option). |
| `1.19` | `2026-12-22` | Sayok | Completed env var documentation parity across Preprod (§4.3–§4.4), Production (§5.4–§5.5), §6.2.9 C, `.env.example` files, and `docs/financial-automation/*`: added `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` to Phase 1/2 checklists, aligned `STORAGE_INVOICE_PRESIGN_TTL_SECONDS`/runtime tuning/`NIXPACKS_NODE_VERSION` in Phase 1, documented `BSF_ACTIVE_TARGET_ENVIRONMENT` backend fallback behavior, `OBSERVE_APP_*`, `PG_DUMP_BIN`/`PG_RESTORE_BIN`, and worker override vars, wired optional `BSF_MAIL_REPLY_TO` in `financial-email-worker.yml`, and replaced realistic-looking commented B2 keys in `apps/backend/.env.example` with clear placeholders. |
| `1.20` | `2026-12-22` | Sayok | Hardened finance retention archiving & per-patient archive index (zero schema migration / zero active patient impact): enforced 1 `patient_archive_index` entry per `patientId` on re-archive cycles (`admission-archive.service.ts`), merged subsequent settled updates into `finance-ledger.json.enc`, skipped active `PENDING`/`RETRY`/`PROCESSING` invoice & email jobs, synced opt-out/cutoff/photo fields on `patientFinanceProfile` upsert during admission archive, logged audit write failures, added read-only `GET /api/v1/admin/admissions/archives/:archiveId/finance-ledger` viewer + UI badges (`AdmissionArchivesPage` & `PatientFinancePage`), and added explicit `FINANCE_CLEANUP_DRY_RUN` toggle for scheduled `finance-retention-cleanup.yml` runs. |
| `1.21` | `2026-12-23` | Sayok | Added rollout notes for migrations **`20261226000000_archive_operations_and_name_ws_guard`** (requires zero case/whitespace duplicate `patient_name` rows before `migrate deploy`) and **`20261227000000_admission_episode_history_details`** (plus one-time `/admin/admissions/episodes` → **Sync All History & Archives** backfill for encrypted B2 sidecars). Fixed GitHub Actions workflows: `invoice-retention-purge.yml` scheduled execution (`vars.INVOICE_RETENTION_DRY_RUN` pause switch), `finance-retention-cleanup.yml` required `BSF_SUPABASE_S3_*` invoice creds & full B2 check, `admission-archive-reconcile.yml` & `storage-usage-monitor.yml` `BSF_ACTIVE_TARGET_ENVIRONMENT`, `financial-email-worker.yml` `vars.BSF_MAIL_FROM` fallback, scheduler bash arrays + `YYYY-MM` validation, and `db-keepalive.yml` `permissions: contents: read`. Updated global website background scrim/opacity (`0%–60%`) docs. |
| `1.22` | `2026-12-24` | Sayok | Changed the Phase 2 production target from GoDaddy 1 vCPU / 2 GB RAM to **Hostinger KVM 1 (1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth)**; rewrote host provisioning, optional swap, DNS-to-authoritative-provider, build/resource, PM2, troubleshooting, and workload-placement guidance. Kept PostgreSQL, Supabase Storage, Backblaze B2, Resend, and GitHub Actions external/off-VPS; preserved earlier entries as historical change records. |
| `1.23` | `2026-12-25` | Sayok | Hardened Hostinger KVM 1 / Ubuntu 24.04 setup commands and cleaned missed references: added `sshd_config.d` drop-in + `sshd -t`/`sshd -T` verification, hPanel SSH keys & `/home/deploy/.ssh` permissions, Hostinger hPanel cloud firewall alongside UFW, idempotent swap + `/etc/sysctl.d/99-bsf-swap.conf`, `Asia/Kolkata` timezone/`fail2ban`/`unattended-upgrades`, `ca-certificates curl gnupg` prerequisite, optional Monarx & weekly backup/snapshot notes, IPv4-only/IPv6 Nginx note, `ln -sf`, `server_tokens off;`, upfront `pm2-logrotate`, `pm2 reload ecosystem.config.cjs --update-env`, `pm2 stop all` + `127.0.0.1` consistency in §6.2.1 C, and synced §5.7 migration list (`20261226*`, `20261227*`). |



---

## Pre-Production & Production Hardening Configuration Addendum (2026-12-25)

> Production remains undeployed. Target remains **Hostinger KVM 1 (`1 vCPU / 4 GB RAM / 50 GB NVMe`) running Ubuntu 24.04 LTS** with external managed PostgreSQL, Supabase Storage, Backblaze B2, Resend, and GitHub Actions workers.

### New & Enforced Environment Variables
| Variable | Where Required | Purpose / Constraint |
|---|---|---|
| `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` | VPS `.env` & GitHub Env (`preprod`, `production`) | Optional dedicated session-capable PostgreSQL URI for advisory lock `(20261224, 1)`. **Must NOT use Supabase Transaction Pooler `:6543` / `pgbouncer=true`.** Falls back to `DIRECT_URL` → `BSF_DATABASE_URL` → `DATABASE_URL`. |
| `BSF_ACTIVE_TARGET_ENVIRONMENT` | VPS `.env` & GitHub Env | Explicitly set `production` on Production VPS/env and `preprod` on Pre-Production. |
| `ADMISSION_ARCHIVE_S3_*` & `ADMISSION_ARCHIVE_ENCRYPTION_KEY` | VPS `.env` & GitHub Env (`production` mandatory) | **Required with zero fallback** in Production. Media, invoice, and backup buckets (`-media`, `-invoices`, `-backups`, `db-backup`) are rejected. |
| `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES` / `FINANCE_ARCHIVE_MAX_OBJECT_BYTES` | Optional | Encrypted archive byte ceiling (default `67108864` = `64 MiB`). |
| `ALLOW_UNCONFIGURED_WORKFLOW_SKIP` | Optional GitHub Variable | Defaults to `false`. Workflows (`db-backup.yml`, `db-restore-drill.yml`, `admission-archive-reconcile.yml`) **fail loudly** when required secrets are missing unless explicitly opted into skip during pre-launch setup. |

### Included Schema Migrations (Consolidated Status)
- `20261230000000_init_squashed_schema` (includes `webhook_events` previously drafted as `20261228000000_add_webhook_events`)
- `20261231000000_episode_finance_link_and_patient_id_hardening`
- `20261231100000_episode_lifecycle_and_patient_id_hardening`

### Operational Verification Checks Before Go-Live
1. Verify `GET /api/v1/admin/admissions/archives/lock-status` returns `{ locked: false }` when idle and live operation metadata when busy.
2. Verify `db-backup.yml` and `db-restore-drill.yml` target isolated GitHub Environments (`preprod` vs `production`) and succeed without `ALLOW_UNCONFIGURED_WORKFLOW_SKIP`.
3. Verify `.github/workflows/archive-recovery-drill.yml` passes cleanly (synthetic crypto, cross-validation, finance merge, bucket isolation, lock codec).
4. Verify key escrow: store offline copies of `BACKUP_ENCRYPTION_KEY` and `ADMISSION_ARCHIVE_ENCRYPTION_KEY` securely outside GitHub/VPS.


---

### Additional Manual Verification & Sign-Off Flows (Pre-Production → Production)

> Complete every applicable box below with **synthetic test data** in **Pre-Production** first, and repeat the smoke/config checks (non-destructive) on **Production** before go-live sign-off.

#### A. Backblaze B2 Real-API Versioned Deletion & Integrity
- [ ] **Local PostgreSQL concurrency integration run:** Against a running local `bsf_test_db`, run `npm --prefix apps/backend run test:e2e -- test/integration/admission-archive-concurrency.e2e-spec.ts` and confirm all 6 tests pass (3 HTTP E2E + 3 live `pg.Client` advisory-lock tests that were skipped without Postgres in the sandbox).
- [ ] **Apply additive webhook migration:** Run `npx --no-install prisma migrate deploy` to apply `20261228000000_add_webhook_events` (`webhook_events` table) in Pre-Production first, then Production during release cutover.
- [ ] **Synthetic recovery drill & backup workflows:** Manually trigger `.github/workflows/archive-recovery-drill.yml`, `db-backup.yml`, and `db-restore-drill.yml` against `preprod` (and again against `production` at cutover) with `ALLOW_UNCONFIGURED_WORKFLOW_SKIP` unset/`false`, confirming green completion.
- [ ] **Key permissions check:** Confirm the dedicated archive B2 application key supports `ListObjectVersions`, `PutObject`, `GetObject`, `HeadObject`, and versioned `DeleteObject` on the target archive bucket **only**.
- [ ] **Permanent deletion proof:** Archive and then restore one synthetic patient. Inspect the Backblaze B2 bucket with **Show Hidden / Versions** enabled and confirm **0 versions and 0 delete markers** remain for both `.sql.zst.enc` and `.json.enc`. Confirm operation history shows `COMPLETED` / `DELETED_VERIFIED`.
- [ ] **Cleanup failure separation:** Verify that if B2 deletion fails after DB commit, patient stays `Status: RESTORED`, row displays `Archive cleanup: PENDING` (and `FAILED` after 5 exhausted retries), patient is NOT re-restored, and another patient can still be archived after the lock releases.
- [ ] **Finance archive read-back verification:** Run `finance-retention-cleanup.yml` (`dry_run=true`, then `dry_run=false` on synthetic Pre-Prod data only) and confirm `finance-ledger.json.enc` exists in B2 with matching `sha256` metadata before live DB rows are removed, and that statement PDFs are deleted from Supabase **after** DB commit.

#### B. Global Advisory Lock, HTTP `409` & Admin Portal Busy Modal
- [ ] **Session-capable lock DB verified:** Confirm `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` (or `DIRECT_URL` fallback) uses direct Postgres or **Supabase Session Pooler `:5432`** (never Transaction Pooler `:6543`).
- [ ] **Live lock-status check:** Call `GET /api/v1/admin/admissions/archives/lock-status` while idle (`{ locked: false }`) and during an active archive/restore (`{ locked: true, retryAfterSeconds: 30, activeOperation: { type, stage, elapsedSeconds } }`) with **zero PII**.
- [ ] **Two-tab mutual exclusion & countdown UI:** Start an archive/restore in Tab A; while active, trigger another archive or restore in Tab B. Verify Tab B gets HTTP `409` + `Retry-After: 30`, shows **ARCHIVE OPERATION IN PROGRESS**, states the request was **NOT submitted or queued**, counts down `00:30 → 00:00`, refreshes lock status automatically on expiry, and requires an **explicit Retry click** (never auto-submits).
- [ ] **Read-only availability while locked:** Confirm Archive Listing, Operation History, Dossier view, and Archived Finance Ledger all stay accessible while a lifecycle mutation holds the lock.
- [ ] **API vs GitHub worker coordination:** Confirm `admission-archive-reconcile.yml` completes cleanly with `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` forwarded and defers busy items (`deferredLockBusyCount`) without marking patients `FAILED`.

#### C. Snapshot Rebuild, Patient Identity & Retention Rules
- [ ] **Archived episode edit rebuild:** Edit a historical episode on an archived synthetic patient in Pre-Prod; confirm `patient_archive_index` repoints to the new verified archive pair and old object versions are deleted (or tracked as `orphanedB2Keys` on failure).
- [ ] **Patient ID rename guard:** Confirm editing `patientId` on an already-archived patient returns HTTP `409`, while updating `patientId` on an unarchived patient or updating `patientName`/clinical notes works as expected.
- [ ] **Finance restoration metadata clarity:** Confirm restored financial summaries reflect recovered transactions and clearly indicate archived statement PDFs are unavailable (`historicalPdfsAvailable: false`).
- [ ] **Large archive support (> 15 MiB):** Verify an archive exceeding 15 MiB (up to 64 MiB configured ceiling) uploads, passes streaming SHA-256 read-back, downloads, and restores without hitting the 15 MiB PDF limit.

#### D. Security, Webhooks, RBAC & Zero-PII Logs
- [ ] **RBAC role matrix smoke check:** Test representative read/write/archive/restore/finance endpoints across existing Admin roles (`SUPER_ADMIN`, `ADMIN`, `CONTENT_MANAGER`, `ENQUIRY_MANAGER`) and verify unauthorized access returns `403` while public pages stay `200`.
- [ ] **Resend webhook replay test:** Deliver the same signed `svix-id` event twice to `/api/v1/webhooks/email/resend`; confirm the first returns `{ duplicate: false }`, the second returns `{ duplicate: true }`, `webhook_events` contains exactly 1 row, and an out-of-order `email.sent` after `email.delivered` or `email.delivered` after `email.bounced` does **not** regress status.
- [ ] **Fail-loud CI verification:** Confirm `db-backup.yml`, `db-restore-drill.yml`, and `admission-archive-reconcile.yml` fail loudly (`exit 1`) if a required secret is absent (never green unless `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=true` is intentionally set).
- [ ] **Zero-PII log inspection:** Inspect `pm2 logs` on the VPS and GitHub Actions workflow stdout after running archive, restore, reconcile, and retention jobs; confirm **zero** patient names, `patientId`s, emails, DB URIs, secrets, or full `archives/...` / `finance-archives/...` keys appear.

#### E. Production Strict Config & Hostinger KVM 1 Stability (Ubuntu 24.04 LTS)
- [ ] **Explicit Prod isolation:** Confirm Production VPS `.env` and GitHub `production` environment set `BSF_ACTIVE_TARGET_ENVIRONMENT=production` and dedicated `ADMISSION_ARCHIVE_S3_*` + `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (zero fallback to `BACKUP_*` / `STORAGE_*`, and bucket is distinct from media, invoices, DB backups, and preprod).
- [ ] **Key escrow verified:** Confirm offline encrypted backups of both `BACKUP_ENCRYPTION_KEY` and `ADMISSION_ARCHIVE_ENCRYPTION_KEY` are stored securely outside GitHub and the Hostinger VPS.
- [ ] **Resource soak check (1 vCPU / 4 GB RAM):** Run a supported archive restore alongside concurrent Admin Portal reads; confirm `pm2 list` stays single-instance fork mode with zero crash-loops, check peak RSS (`free -m` / `pm2 monit`), disk usage (`df -h`), and confirm `/tmp` stays clean afterward.
- [ ] **VPS restart recovery:** Restart PM2 during an idle/non-destructive window and confirm API health, lock availability (`locked: false`), and pending reconcile discovery recover cleanly.
