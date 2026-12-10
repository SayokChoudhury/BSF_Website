# DEPLOYMENT PLAN — BOLPUR SHANTI FOUNDATION DIGITAL PLATFORM

> **Living Document:** This file is the single source of truth for deploying the **Bolpur Shanti Foundation Digital Platform**. Update this document whenever hosting configurations, domains, DNS records, environment variables, verification results, or sign-off statuses change.

---

## DOCUMENT SNAPSHOT & STATUS

| Attribute | Value / Current State |
| :--- | :--- |
| **Project Name** | Bolpur Shanti Foundation Digital Platform |
| **Organisation** | Bolpur Shanti Foundation (Estd. 2018 — Bolpur, Birbhum, West Bengal, India) |
| **Deployment Strategy** | **2-Phase Rollout:** Phase 1 Pre-Production (Vercel + Railway) → Sign-Off → Phase 2 Production (GoDaddy VPS) |
| **Phase 1 Status** | `[ ] Not Started` (Pre-Production: Frontend on Vercel, Backend + Admin UI + Postgres on Railway) |
| **Phase 1 Sign-Off** | `[ ] Pending Verification & Stakeholder Approval` |
| **Phase 2 Status** | `[ ] Locked Until Phase 1 Sign-Off` (Production on GoDaddy Virtual Private Server) |
| **Document Version** | `1.1` |
| **Last Updated** | `2026-12-09` |
| **Source Specifications** | [problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt), [context.md](file:///d:/BSF%20Website/docs/context.md), [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md), [implementationPlan.md](file:///d:/BSF%20Website/docs/implementationPlan.md), [todoList.txt](file:///d:/BSF%20Website/docs/todoList.txt) |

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
  We deploy first to cloud platforms (**Vercel** for the Public Website, **Railway** for the Backend + Admin Portal + PostgreSQL). These platforms handle HTTPS certificates, Node.js runtime, and deployments automatically in minutes so the foundation team can review the live site, test enquiry workflows, upload media, and replace `[PLACEHOLDER]` text safely before public launch.
- **Phase 2 — Production (GoDaddy Virtual Private Server):**
  Only **after Phase 1 is verified and signed off**, we deploy the final production system onto a **GoDaddy VPS** using the foundation's official domain (`https://<foundation-domain>`) and admin subdomain (`https://admin.<foundation-domain>`), with automated HTTPS (Let's Encrypt SSL), firewall rules, process monitoring, and tested backups.

---

## 2. QUICK GLOSSARY OF DEPLOYMENT TERMS

- **Environment Variables (`.env`):** Private settings (passwords, database links, website addresses) stored in hosting dashboards or private `.env` files on the server. **Never upload `.env` files to GitHub.**
- **Migration (`npx prisma migrate deploy`):** A safe command that creates or updates database tables in PostgreSQL without erasing existing data.
- **Seed Script (`npx prisma db seed`):** A **one-time** setup command run on a brand-new database to create the 4 admin roles, 15 permissions, initial Super Admin account, and starter placeholder pages.
- **CORS (`FRONTEND_ORIGIN`):** A security lock on the Backend ensuring only your exact Public Website address can talk to the Backend API from a browser.
- **ISR Revalidation (`REVALIDATE_SECRET`):** A private "refresh now" signal sent from the Backend to the Public Website whenever an admin clicks **Publish** or **Unpublish**, updating public pages within seconds.
- **Draft Preview (`PREVIEW_SECRET`):** A shared secret that lets an admin click **Preview** in the Admin Portal to view unpublished drafts safely without normal visitors seeing them.
- **Reverse Proxy (Nginx):** Used on a VPS (Phase 2) as the secure front door of the server—it handles HTTPS encryption (`https://`) and quietly forwards public web visitors to port `3000` and admin visitors to port `4000`.
- **PM2:** A lightweight manager on the VPS that keeps both Node.js apps running 24/7 and restarts them automatically if the server reboots or an app crashes.

---

## 3. SHARED PRE-DEPLOYMENT GATES (COMPLETE BEFORE PHASE 1 & PHASE 2)

Before deploying to either Vercel/Railway or GoDaddy VPS, verify every item below:

### 3.1 Code, Testing & Security Gate (Stage 8)
- [ ] All backend unit and PostgreSQL integration tests pass (`npm test` and `npm run test:e2e` inside `apps/backend`).
- [ ] Frontend typecheck, lint, unit tests, Playwright E2E, and Axe WCAG 2.2 AA accessibility checks pass (Stage 8 Steps 54–56).
- [ ] `npm audit --omit=dev` shows no unresolved high/critical vulnerabilities in `apps/frontend` or `apps/backend`.
- [ ] `apps/frontend/package.json` contains **zero** database packages (`prisma`, `pg`, etc.).
- [ ] CI workflows (`.github/workflows/frontend-ci.yml` and `.github/workflows/backend-ci.yml` from Step 57) are active and green on the target release branch (`master`).
- [ ] **Core Platform Scope Confirmed:** Core public website + Admin CMS/Enquiries are ready to deploy independently. *(Note: **Step 42B** in [todoList.txt PART 0](file:///d:/BSF%20Website/docs/todoList.txt) is an independent extension track handled later — it does **not** block Phase 1 or Phase 2 deployment.)*

### 3.2 Pre-Deploy Application Readiness Notes (Verify in Code Before Deploying)
1. **Reverse Proxy IP Forwarding (`trust proxy`):** Both Railway (Phase 1) and Nginx on GoDaddy VPS (Phase 2) act as reverse proxies in front of NestJS (`apps/backend/src/main.ts`). `main.ts` enables Express `trust proxy` (`TRUST_PROXY_HOPS=1` by default) so IP rate-limiting and audit log IPs record the visitor's real IP rather than `127.0.0.1`.
2. **Low-Memory VPS Tuning Built Into the Codebase:** `apps/backend` caps `PrismaPg` pool size (`PG_POOL_MAX=5`) and `sharp` libvips memory/threads (`SHARP_MEMORY_CACHE_MB=20`, `SHARP_CONCURRENCY=1`), `ecosystem.config.cjs` caps both PM2 Node heaps (`--max-old-space-size=384`, `max_memory_restart: '420M'`), and `apps/frontend/next.config.ts` supports `NEXT_IMAGE_UNOPTIMIZED=true` to avoid CPU/RAM spikes on `1 vCPU / 2 GB RAM` hosts.
3. **`INITIAL_SUPER_ADMIN_PASSWORD` Startup Check:** `apps/backend/src/config/env.schema.ts` requires `INITIAL_SUPER_ADMIN_PASSWORD` (minimum 12 characters) on server boot. After you run `npx prisma db seed` once and change the Super Admin password inside `/admin`, keep a non-functional placeholder value (never used after seeding) in that env var unless you also make it optional in `env.schema.ts` — deleting it would trigger `[Startup Blocked]` on restart.
4. **Custom Storage Domain in Next.js (`next.config.ts`):** `apps/frontend/next.config.ts` already allows `*.r2.dev` and `*.supabase.co` public image URLs. If you connect a custom media CDN domain (e.g., `https://media.bolpurshantifoundation.org`), set `NEXT_PUBLIC_STORAGE_BASE_URL` in the frontend environment so Next.js `<Image>` displays and optimises images from that domain.

### 3.3 How to Generate Strong Random Secrets
You need **three** separate 64-character random secrets (`SESSION_SECRET`, `PREVIEW_SECRET`, and `REVALIDATE_SECRET`). **Never reuse Phase 1 secrets in Phase 2.**

Run this command in Windows PowerShell three times to generate three different keys (and save them safely in a password manager, never in Git):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 4. PHASE 1: PRE-PRODUCTION DEPLOYMENT (VERCEL + RAILWAY)

> **Goal:** Run a real, HTTPS-secured pre-production environment in the cloud so stakeholders can test every public page, submit test enquiries, review CMS workflows, and replace placeholders before paying for or cutting over to the GoDaddy production server.

### 4.1 Phase 1 Architecture Diagram

```mermaid
flowchart LR
    V["Stakeholders & Testers (HTTPS)"] -->|Public Pages| Vercel["Vercel (apps/frontend Next.js)"]
    A["Admins & Staff (HTTPS)"] -->|"/admin Portal (Same-Origin Cookies)"| Railway["Railway (apps/backend NestJS + Admin UI)"]

    Vercel -->|"Public GET & POST /api/v1/*"| Railway
    Railway -->|"ISR Revalidate & Signed Preview"| Vercel

    Railway --> PG["Railway Managed PostgreSQL 16"]
    Railway --> R2["Cloudflare R2 / Supabase Storage (Pre-Prod Bucket)"]
    Railway --> Resend["Resend HTTPS Email API (Port 443)"]
```

> **Why `/admin` Login Works Easily in Phase 1:** Because `apps/backend` serves the Admin Portal (`/admin`) directly from the **same** Railway URL as the API (`/api/v1/*`), login cookies (`bsf_session` and `bsf_csrf` with `SameSite=Lax; Secure`) stay **same-origin**. You do **not** need a custom root domain to test `/admin` in Phase 1!

---

### 4.2 Step 1.1 — Create Pre-Production Object Storage & Resend HTTPS Email Account

1. **Object Storage (Supabase Storage *or* Cloudflare R2):**
   - Create a **Pre-Production** bucket named e.g. `bsf-preprod-media` (kept separate from the later production bucket).
   - Enable public read access / public CDN URL for uploaded images (in production mode `NODE_ENV=production`, the backend expects the bucket to exist with public read enabled on your public CDN URL).
   - Note down these 6 values for Railway:
     - `STORAGE_ENDPOINT` (S3 API endpoint URL, e.g. `https://<account-id>.r2.cloudflarestorage.com` or Supabase S3 endpoint)
     - `STORAGE_REGION` (`auto` for Cloudflare R2, or your Supabase bucket region such as `ap-south-1`)
     - `STORAGE_BUCKET` (`bsf-preprod-media`)
     - `STORAGE_ACCESS_KEY` (S3 Access Key ID)
     - `STORAGE_SECRET_KEY` (S3 Secret Access Key)
     - `STORAGE_PUBLIC_BASE_URL` (public base URL where uploaded files are viewed, e.g. `https://pub-xxxx.r2.dev` or `https://<project>.supabase.co/storage/v1/object/public/bsf-preprod-media`)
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

---

### 4.3 Step 1.2 — Deploy Backend, Admin Portal & PostgreSQL on Railway

1. Log in to **Railway** (`https://railway.app`) and click **New Project** → **Deploy from GitHub repo** → choose your `BSF_Website` repository (`master` branch).
2. Inside the same Railway project, click **+ New** → **Database** → **Add PostgreSQL** (PostgreSQL 16).
   - Wait for Postgres to start. In the Postgres service settings, verify **Backups** are enabled and check the `DATABASE_URL` variable.
3. Configure the **Backend Service** settings on Railway:
   - **Root Directory:** `apps/backend`
   - **Watch Paths:** `apps/backend/**` (prevents frontend-only commits from rebuilding the backend)
   - **Custom Build Command:**
     ```bash
     npm ci && npm --prefix admin-ui ci && npx prisma generate && npm run build
     ```
   - **Custom Start Command:**
     ```bash
     npx prisma migrate deploy && npm run start:prod
     ```
   - **Healthcheck Path:** `/api/v1/health`
4. Generate a public HTTPS domain for the Backend service in Railway (**Settings → Networking → Generate Domain**, e.g. `https://bsf-api-preprod.up.railway.app`).
5. Add **all** required Backend environment variables in Railway (**Variables** tab):

| Variable | What to Put (Phase 1 Pre-Production) | Notes |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Disables `/api/docs` Swagger & enables secure cookies |
| `PORT` | `4000` | Or leave Railway's injected `PORT` if `PORT` matches Networking port |
| `APP_URL` | `https://<your-railway-domain>` | Exact Railway HTTPS URL (no trailing `/`) |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (or Railway Postgres URL) | Add `?sslmode=require` if required by Railway external URL |
| `FRONTEND_ORIGIN` | `https://<your-vercel-domain>` | Placeholder first (`http://localhost:3000`), update immediately after Step 1.3! |
| `SESSION_SECRET` | `<64-char hex key #1>` | Generated in Section 3.3 |
| `PREVIEW_SECRET` | `<64-char hex key #2>` | Must match Vercel `PREVIEW_SECRET` exactly |
| `REVALIDATE_WEBHOOK_URL` | `https://<your-vercel-domain>/api/revalidate` | Update immediately after Step 1.3! |
| `REVALIDATE_SECRET` | `<64-char hex key #3>` | Must match Vercel `REVALIDATE_SECRET` exactly |
| `STORAGE_ENDPOINT` | From Step 1.1 | S3 API endpoint URL |
| `STORAGE_REGION` | From Step 1.1 | e.g. `auto` or `ap-south-1` |
| `STORAGE_BUCKET` | `bsf-preprod-media` | Pre-Prod bucket name |
| `STORAGE_ACCESS_KEY` | From Step 1.1 | Storage key ID |
| `STORAGE_SECRET_KEY` | From Step 1.1 | Storage secret key |
| `STORAGE_PUBLIC_BASE_URL` | From Step 1.1 | Public CDN URL (no trailing `/`) |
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

6. Deploy the Backend on Railway and wait for the green **Healthy** badge (`GET https://<your-railway-domain>/api/v1/health` returns `200 OK` with `"db": "up"`).
7. **Run One-Time Database Seed:**
   - Using the Railway CLI (`railway login`, `railway link`, `railway run npx prisma db seed` inside `apps/backend`) or Railway service shell, run:
     ```bash
     npx prisma db seed
     ```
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

---

### 4.5 Step 1.4 — Phase 1 Verification Checklist & Sign-Off Gate

> **Rule:** Do **not** move to Phase 2 (GoDaddy VPS) until every checkbox below passes and stakeholders sign off.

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
- [ ] **Stakeholder Content Review:**
  - Stakeholders reviewed layout, mobile responsiveness, calming design, ethical disclaimers, and placeholder vs verified foundation copy (`INF-01`–`INF-05`).

#### Phase 1 Sign-Off Record

| Role | Name | Verification Date | Status (`Approved` / `Changes Needed`) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Technical Lead / Developer** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |
| **Bolpur Shanti Foundation Reviewer** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |

---

## 5. PHASE 2: PRODUCTION DEPLOYMENT (GODADDY VIRTUAL PRIVATE SERVER)

> **Entry Gate:** Start Phase 2 **only after Phase 1 Sign-Off is marked `Approved`** and verified foundation content/policies (`INF-01`–`INF-05`) are ready or approved for CMS entry. *(Independent **Step 42B** does not block Phase 2 launch and can be rolled out later via §6.2.)*

### 5.1 Dedicated 1 vCPU / 2 GB RAM Low-Memory GoDaddy VPS Deployment Profile

In Phase 1, Vercel and Railway managed Node.js, routing, and SSL automatically. On a **GoDaddy VPS**, you manage one Linux virtual server directly. The entire platform is aligned to run reliably on the entry-level **1 vCPU / 2 GB RAM** plan:

- **Target Host Specification:** **Ubuntu 24.04 LTS** (64-bit) on GoDaddy VPS — **1 vCPU, 2 GB RAM, 25–50+ GB SSD/NVMe** *(plus a mandatory **3 GB Linux swap file** created in Step 2.2 so builds and memory spikes never crash)*. *(2 vCPU / 4 GB RAM is optional later if traffic grows or you prefer faster unswapped local builds.)*
- **Why 1 vCPU / 2 GB RAM Works (Expected Live RAM Budget):**

  | Component | Estimated Steady RAM | How We Keep It Small |
  | :--- | :--- | :--- |
  | **Ubuntu OS + Nginx + Certbot** | ~220–300 MB | Single Nginx worker (`worker_processes 1;`) + gzip enabled |
  | **`bsf-backend` (NestJS + `/admin`)** | ~160–240 MB | Direct `node dist/main.js`, `--max-old-space-size=384`, `PG_POOL_MAX=5`, `SHARP_CONCURRENCY=1`, `SHARP_MEMORY_CACHE_MB=20` |
  | **`bsf-frontend` (Next.js SSR/ISR)** | ~150–250 MB | Direct `next start` binary, `--max-old-space-size=384`, optional `NEXT_IMAGE_UNOPTIMIZED=true` |
  | **Database (PostgreSQL 16)** | **0 MB on VPS** *(Option A)* / ~150 MB *(Option B)* | **Strongly use Option A (Free Managed Postgres)** on 2 GB RAM; or apply Option B's `128MB` low-memory Postgres config |
  | **Total Running Footprint** | **~530–790 MB** *(Option A)* / **~700–950 MB** *(Option B)* | Leaves **~1+ GB free RAM** plus **3 GB Swap** for bursts |

- **Critical Rule for 2 GB RAM:** Always build **one app at a time** (never backend and frontend at the same time), stop running PM2 apps briefly during repeat builds (`pm2 stop all`), and set `NODE_OPTIONS="--max-old-space-size=1024"` during `npm run build` (or optionally build off-server in GitHub Actions).
- **Web Front Door (Nginx + Certbot):** Nginx listens on HTTPS (`443`) and HTTP (`80`), automatically renews free **Let's Encrypt SSL** certificates, and routes traffic cleanly by domain name:
  - `https://<foundation-domain>` and `https://www.<foundation-domain>` → Public Frontend (`127.0.0.1:3000`)
  - `https://admin.<foundation-domain>` → Backend API + Admin Portal (`127.0.0.1:4000`)
- **24/7 App Manager (PM2):** Runs both Node.js apps directly (without extra `npm` wrapper processes) using the root [`ecosystem.config.cjs`](file:///d:/BSF%20Website/ecosystem.config.cjs) file and auto-starts them on reboot.
- **Database & Media Safety:**
  - **Media** stays in a dedicated **Production Object Storage bucket** (`bsf-prod-media` on Cloudflare R2 or Supabase Storage) so images are CDN-cached and safe even if the VPS disk is rebuilt.
  - **PostgreSQL 16 (Option A Recommended for 2 GB VPS):** Use a managed provider (**Supabase** or **Neon** free tier in Mumbai `ap-south-1`) to save ~200–300 MB RAM on your VPS and get automated backups. *(Option B local PostgreSQL on `127.0.0.1:5432` is also documented below with low-memory tuning.)*

```mermaid
flowchart LR
    Visitors["Public Visitors (HTTPS)"] -->|"https://foundation-domain"| Nginx["Nginx Reverse Proxy + SSL (Ports 80/443)"]
    Staff["Foundation Admins (HTTPS)"] -->|"https://admin.foundation-domain"| Nginx

    subgraph VPS["GoDaddy Ubuntu 24.04 VPS (UFW Firewall: 22, 80, 443 only)"]
        Nginx -->|"127.0.0.1:3000"| FE["PM2: bsf-frontend (Next.js)"]
        Nginx -->|"127.0.0.1:4000"| BE["PM2: bsf-backend (NestJS + /admin)"]
        FE <-->|"API & Revalidate"| BE
        BE --> LocalDB["Option B: Local PostgreSQL 16 (127.0.0.1:5432)"]
    end

    BE --> ManagedDB["Option A (Recommended): Managed PostgreSQL 16"]
    BE --> ProdR2["Production Object Storage (bsf-prod-media)"]
    BE --> ProdResend["Resend HTTPS Email API (Verified Domain: SPF + DKIM + DMARC)"]
```

---

### 5.2 Step 2.1 — Domain DNS Setup in GoDaddy DNS Manager

Log into your GoDaddy **Domain Control Center → DNS Management** for `<foundation-domain>` (for example, `bolpurshantifoundation.org`) and add/update these records pointing to your GoDaddy VPS public IPv4 address (`<VPS_PUBLIC_IP>`):

| Record Type | Name / Host | Value | Purpose |
| :--- | :--- | :--- | :--- |
| `A` | `@` | `<VPS_PUBLIC_IP>` | Main public website (`https://<foundation-domain>`) |
| `A` *(or `CNAME`)* | `www` | `<VPS_PUBLIC_IP>` *(or `@`)* | Redirects `www` cleanly to main site |
| `A` | `admin` | `<VPS_PUBLIC_IP>` | Backend API & Admin Portal (`https://admin.<foundation-domain>`) |
| `TXT` / `CNAME` / `MX` | Per Resend domain verification instructions | SPF, DKIM, and DMARC records so Resend can send from `@<foundation-domain>` to external recipients |

*(Wait 5–30 minutes for DNS propagation before running SSL setup in Step 2.5.)*

---

### 5.3 Step 2.2 — Prepare, Add Swap & Secure the GoDaddy VPS (Beginner One-Time Setup)

Connect to the GoDaddy VPS via SSH (open **Windows PowerShell** on your computer and type `ssh root@<VPS_PUBLIC_IP>`, replacing `<VPS_PUBLIC_IP>` with your server's IP from GoDaddy, or click **Console** inside GoDaddy VPS dashboard). Run these steps in order:

1. **Update Ubuntu & Create a Non-Root `deploy` User (Safer than using `root`):**
   ```bash
   apt update && apt upgrade -y
   adduser deploy
   usermod -aG sudo deploy
   ```
   *(Enter a strong password for `deploy` when asked; press Enter through full name/room prompts.)*
   - Copy your SSH key (or configure key login) into `/home/deploy/.ssh/authorized_keys`, test opening a **second** PowerShell window with `ssh deploy@<VPS_PUBLIC_IP>` to be 100% sure you can log in as `deploy`, and once confirmed, disable root password SSH login:
     ```bash
     sudo sed -i 's/^#*PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
     sudo sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
     sudo systemctl restart ssh
     ```
   *(From this point onward, stay logged in as `deploy` and prefix admin commands with `sudo`.)*

2. **Create a 3 GB Swap File (Essential on 2 GB RAM — Do Not Skip):**
   > **Plain-English Why:** A swap file acts as an emergency overflow memory area on your SSD disk. Live website traffic uses RAM (~600–800 MB), while one-time commands like `npm run build` briefly spike over 2 GB. Swap stops Ubuntu from killing your build or server.
   ```bash
   sudo fallocate -l 3G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.conf
   echo 'vm.vfs_cache_pressure=50' | sudo tee -a /etc/sysctl.conf
   sudo sysctl -p
   free -h
   ```
   *(Confirm `free -h` shows ~`1.9Gi` under `Mem` and `3.0Gi` under `Swap`.)*

3. **Turn On the Firewall (UFW) — Allow Only SSH, HTTP & HTTPS:**
   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 'Nginx Full'
   sudo ufw enable
   sudo ufw status
   ```
   *(Never open ports `3000`, `4000`, or `5432` to the public internet—only Nginx on `80`/`443` faces visitors.)*

4. **Install Node.js 22 LTS, Git, Nginx, Certbot & PM2:**
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs git nginx certbot python3-certbot-nginx build-essential
   sudo npm install -g pm2
   node -v && npm -v && nginx -v && pm2 -v
   ```
   *(Confirm `node -v` prints `v22.x`. `build-essential` provides C/C++ build tools if `sharp` or `argon2` need native fallbacks.)*

---

### 5.4 Step 2.3 — Provision Production Database, Storage & Email

1. **PostgreSQL 16 Database (Choose Option A — Strongly Recommended for 2 GB RAM — or Option B):**
   - **Option A — Managed PostgreSQL (Strongly Recommended for 1 vCPU / 2 GB VPS: Supabase or Neon free tier in Mumbai `ap-south-1`):**
     - Keeps your VPS database-free (saves ~200–300 MB RAM and disk I/O), and gives you automatic backups.
     - Create a dedicated **Production** database project (separate from Phase 1!).
     - Verify automated **backups** are enabled and copy the SSL connection string (`postgresql://...?sslmode=require`).
   - **Option B — PostgreSQL 16 Locally on GoDaddy VPS (Tuned for 2 GB RAM):**
     - Install PostgreSQL 16: `sudo apt install -y postgresql postgresql-contrib`
     - Apply a low-memory tuning config so Postgres uses ~128–160 MB RAM instead of claiming excessive memory:
       ```bash
       sudo tee /etc/postgresql/16/main/conf.d/99-low-memory.conf > /dev/null <<'EOF'
       listen_addresses = 'localhost'
       max_connections = 25
       shared_buffers = 128MB
       effective_cache_size = 384MB
       work_mem = 4MB
       maintenance_work_mem = 32MB
       wal_buffers = 4MB
       EOF
       sudo systemctl restart postgresql
       ```
     - Create dedicated database & strong user:
       ```bash
       sudo -u postgres psql -c "CREATE USER bsf_prod WITH PASSWORD '<STRONG_DB_PASSWORD>';"
       sudo -u postgres psql -c "CREATE DATABASE bsf_prod_db OWNER bsf_prod;"
       ```
     - **Mandatory for Option B:** Configure an automated nightly `pg_dump` cron job (`0 2 * * * pg_dump ... | gzip > ...`) that copies compressed encrypted backups **off the VPS** (e.g., to a private backup bucket in Cloudflare R2) so a VPS failure never loses data.
2. **Dedicated Production Object Storage Bucket:**
   - Create a brand-new production bucket (`bsf-prod-media` — **do not** share the Phase 1 `bsf-preprod-media` bucket) with bucket versioning and public-read CDN URL enabled.
3. **Production Transactional Email (Resend HTTPS API with Verified Custom Domain) & Error Monitoring (Sentry):**
   - The **exact same Resend HTTPS integration (`MAIL_PROVIDER=resend`)** used on Railway runs on GoDaddy VPS with zero code changes and **zero reliance on GoDaddy SMTP relays**.
   - **Step-by-Step Production Domain Migration in Resend:**
     1. Purchase and register your institutional domain (represented below as `YOUR_VERIFIED_DOMAIN`).
     2. In **Resend Dashboard → Domains → Add Domain**, enter your domain (or a dedicated subdomain such as `mail.YOUR_VERIFIED_DOMAIN`).
     3. Copy the DNS records shown by Resend (**DKIM** `TXT` records, **SPF** `TXT`/`MX` records on the sending subdomain) into **GoDaddy DNS Management**.
     4. Add a **DMARC** `TXT` record (`_dmarc.YOUR_VERIFIED_DOMAIN`, e.g. `v=DMARC1; p=quarantine; rua=mailto:YOUR_GMAIL_ADDRESS`) in GoDaddy DNS.
     5. Click **Verify DNS Records** in Resend and wait until DKIM + SPF status show **Verified**.
     6. Create a dedicated **Production Sending API Key** (`YOUR_PRODUCTION_RESEND_API_KEY`) scoped to your verified domain.
     7. Replace `onboarding@resend.dev` in `apps/backend/.env` with your verified domain sender:
        ```env
        MAIL_PROVIDER=resend
        RESEND_API_KEY=YOUR_PRODUCTION_RESEND_API_KEY
        MAIL_FROM=Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>
        ADMIN_NOTIFICATION_EMAIL=YOUR_GMAIL_ADDRESS
        MAIL_REPLY_TO=YOUR_GMAIL_ADDRESS
        ```
     8. **Test Delivery to External Recipients:** After domain verification, test both an enquiry alert to `ADMIN_NOTIFICATION_EMAIL` and an admin password-reset email to an external staff address (checking Resend **Emails** delivery events).
   - **Optional Legacy SMTP Provider (`MAIL_PROVIDER=smtp`):** If you ever migrate to a self-managed host that explicitly permits outbound SMTP (`465`/`587`) and requires an SMTP relay, set `MAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, and `ADMIN_NOTIFICATION_EMAIL` (`MailerService` preserves Nodemailer with whitespace-stripped Google App Passwords). Do **not** use `MAIL_PROVIDER=smtp` on Railway Free/Hobby.
   - *(Recommended)* Create two Sentry projects (`bsf-frontend`, `bsf-backend`) with PII scrubbing enabled so phone numbers, emails, and enquiry messages are never logged externally.

---

### 5.5 Step 2.4 — Download Code, Configure `.env` & Build Safely on 1 vCPU / 2 GB RAM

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
     - `FRONTEND_ORIGIN=https://<foundation-domain>` *(exact canonical URL — no trailing `/`)*
     - `SESSION_SECRET=<fresh 64-char hex>`
     - `PREVIEW_SECRET=<fresh 64-char hex>`
     - `REVALIDATE_WEBHOOK_URL=https://<foundation-domain>/api/revalidate`
     - `REVALIDATE_SECRET=<fresh 64-char hex>`
     - `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET=bsf-prod-media`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_PUBLIC_BASE_URL`
     - `MAIL_PROVIDER=resend`, `RESEND_API_KEY=YOUR_PRODUCTION_RESEND_API_KEY`, `MAIL_FROM=Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>`, `ADMIN_NOTIFICATION_EMAIL=YOUR_GMAIL_ADDRESS`, `MAIL_REPLY_TO=YOUR_GMAIL_ADDRESS` *(optional)*
     - `INITIAL_SUPER_ADMIN_EMAIL` & temporary `INITIAL_SUPER_ADMIN_PASSWORD` *(min 12 chars)*
     - **Low-Memory VPS settings (uncomment or leave defaults):**
       - `TRUST_PROXY_HOPS=1`
       - `PG_POOL_MAX=5`
       - `SHARP_MEMORY_CACHE_MB=20`
       - `SHARP_CONCURRENCY=1`
   - Lock file permissions: `chmod 600 /var/www/bsf-website/apps/backend/.env`
3. **Install, Build, Migrate & Seed the Backend (One App at a Time + Heap Cap):**
   > **Beginner Tip:** On 2 GB RAM, `NODE_OPTIONS="--max-old-space-size=1024"` tells Node not to exceed 1 GB during compilation so it finishes cleanly using RAM + Swap. Expect builds to take 2–4 minutes on 1 vCPU — wait patiently for each prompt to return.
   ```bash
   cd /var/www/bsf-website/apps/backend
   npm ci --no-audit --no-fund
   npm --prefix admin-ui ci --no-audit --no-fund
   npx prisma generate
   NODE_OPTIONS="--max-old-space-size=1024" npm run build
   npx prisma migrate deploy
   npx prisma db seed
   ```
   *(Run `npx prisma db seed` **ONLY this one time** on first setup!)*
4. **Create Production `apps/frontend/.env.local` & Build Frontend:**
   - Copy template: `cp /var/www/bsf-website/apps/frontend/.env.example /var/www/bsf-website/apps/frontend/.env.local`
   - Edit with `nano /var/www/bsf-website/apps/frontend/.env.local`:
     - `NEXT_PUBLIC_SITE_URL=https://<foundation-domain>`
     - `API_BASE_URL=https://admin.<foundation-domain>`
     - `NEXT_PUBLIC_API_URL=https://admin.<foundation-domain>`
     - `REVALIDATE_SECRET=<exact match with backend REVALIDATE_SECRET>`
     - `PREVIEW_SECRET=<exact match with backend PREVIEW_SECRET>`
     - `NEXT_PUBLIC_STORAGE_BASE_URL=<same as STORAGE_PUBLIC_BASE_URL if custom CDN domain>`
     - `NEXT_IMAGE_UNOPTIMIZED=true` *(Recommended on 1 vCPU / 2 GB VPS: your backend already optimizes every uploaded image to compressed WebP, so skipping redundant browser-request image resizing saves significant CPU and RAM on Next.js!)*
   - Lock permissions and build sequentially:
     ```bash
     chmod 600 /var/www/bsf-website/apps/frontend/.env.local
     cd /var/www/bsf-website/apps/frontend
     npm ci --no-audit --no-fund
     NODE_OPTIONS="--max-old-space-size=1024" npm run build
     ```
   *(Optional Pro Tip: If `next build` on the VPS ever feels slow later as the project grows, you can build `.next`, `dist/`, and `admin-ui/dist/` inside GitHub Actions — which has 7–16 GB RAM — and `rsync` the built folders onto the VPS so the VPS never runs builds at all.)*

---

### 5.6 Step 2.5 — Start Apps with Low-Memory PM2 Profile & Configure Nginx + HTTPS SSL

1. **Start Both Apps Using the Pre-Configured Root `ecosystem.config.cjs`:**
   The repository already includes [`ecosystem.config.cjs`](file:///d:/BSF%20Website/ecosystem.config.cjs) tuned specifically for **1 vCPU / 2 GB RAM** (direct Node entrypoints with `--max-old-space-size=384`, `max_memory_restart: '420M'`, `instances: 1`, `exec_mode: 'fork'`, `TRUST_PROXY_HOPS: '1'`, `PG_POOL_MAX: '5'`, `SHARP_CONCURRENCY: '1'`, `SHARP_MEMORY_CACHE_MB: '20'`).
   ```bash
   cd /var/www/bsf-website
   pm2 start ecosystem.config.cjs
   pm2 save
   pm2 startup
   ```
   *(Copy and run the `sudo env ...` command printed by `pm2 startup` so PM2 launches automatically after VPS reboots.)*
   Verify both apps respond locally and check memory usage:
   ```bash
   curl -i http://127.0.0.1:4000/api/v1/health
   curl -I http://127.0.0.1:3000
   pm2 status
   free -h
   ```
2. **Tune Nginx for 1 vCPU / 2 GB RAM & Add Reverse Proxy Config:**
   - Set Nginx to 1 worker process (matches 1 vCPU cleanly) and confirm gzip is enabled in `/etc/nginx/nginx.conf`:
     ```bash
     sudo sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf
     ```
   - Create `/etc/nginx/sites-available/bsf-website` (`sudo nano /etc/nginx/sites-available/bsf-website`) replacing `<foundation-domain>` with your real domain (e.g. `bolpurshantifoundation.org`):
   ```nginx
   # Redirect www -> apex domain cleanly (prevents duplicate SEO & CORS origin mismatch)
   server {
       listen 80;
       server_name www.<foundation-domain>;
       return 301 https://<foundation-domain>$request_uri;
   }

   # Public Website -> Next.js (127.0.0.1:3000)
   server {
       listen 80;
       server_name <foundation-domain>;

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
       server_name admin.<foundation-domain>;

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
   sudo ln -s /etc/nginx/sites-available/bsf-website /etc/nginx/sites-enabled/bsf-website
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
     - Verified rehabilitation services (enforcing clinical review flags where applicable), verified team profiles, official brand logo, consent-documented photos/testimonials, and approved privacy/terms/donation copy.
3. **Production Smoke Test Checklist:**
   - [ ] `https://<foundation-domain>` and `https://admin.<foundation-domain>` show valid HTTPS padlocks (`www` redirects cleanly to canonical origin).
   - [ ] `https://admin.<foundation-domain>/api/v1/health` returns `200 OK` with `"db": "up"`.
   - [ ] `https://admin.<foundation-domain>/api/docs` is disabled (`404`).
   - [ ] All 12+ public routes load cleanly with zero Console/CORS errors.
   - [ ] `https://<foundation-domain>/sitemap.xml` and `/robots.txt` return valid production URLs.
   - [ ] Submit 1 live test enquiry on `/enquire` → confirm `BSF-...` code displays, alert email arrives in inbox, triage in `/admin/enquiries`, and archive/close the test enquiry.
   - [ ] Publish a test announcement → verify live site updates within seconds via `/api/revalidate` → unpublish/remove the test notice.
   - [ ] Test role permissions across `ADMIN`, `CONTENT_MANAGER`, and `ENQUIRY_MANAGER`.
4. **Backup & Rollback Drill (Mandatory Before Final Sign-Off):**
   - [ ] Trigger a manual PostgreSQL backup snapshot and test restoring it into a temporary database to verify backup integrity.
   - [ ] Confirm off-server backup storage + automated backup schedule works.
   - [ ] Verify rollback procedure works (`git checkout <previous-release-tag>`, rebuild, `pm2 reload all`; note: keep database migrations forward-compatible / non-destructive).
5. **Documentation Close-Out & Step 42B Status Note:**
   - [ ] Mark all core Phases complete in [context.md](file:///d:/BSF%20Website/docs/context.md) and update the status tables at the top of this file.
   - [ ] Confirm **Step 42B** ([todoList.txt PART 0](file:///d:/BSF%20Website/docs/todoList.txt)) remains tracked in the Independent Extension Track (ready to deploy later per §6.2 without touching `apps/frontend`).

#### Phase 2 Production Go-Live Sign-Off Record

| Role | Name | Go-Live Date | Status (`Live & Verified` / `Blocked`) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Technical Lead / Deployer** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |
| **Bolpur Shanti Foundation Representative** | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |

---

## 6. ROUTINE UPDATES, BACKUPS & TROUBLESHOOTING

### 6.1 How to Deploy Future Updates on 1 vCPU / 2 GB GoDaddy VPS (OOM-Safe Repeat Procedure)

> **Important on 2 GB RAM:** Stop the live PM2 apps during `npm run build` (~1–3 minutes maintenance window) so builds get the full ~1.7 GB free RAM + Swap instead of fighting live Node processes.
```bash
cd /var/www/bsf-website
git pull origin master

# Pause running processes briefly so builds have maximum RAM
pm2 stop all

# Update Backend + Admin UI
cd /var/www/bsf-website/apps/backend
npm ci --no-audit --no-fund && npm --prefix admin-ui ci --no-audit --no-fund
npx prisma generate
NODE_OPTIONS="--max-old-space-size=1024" npm run build
npx prisma migrate deploy

# Update Public Frontend
cd /var/www/bsf-website/apps/frontend
npm ci --no-audit --no-fund
NODE_OPTIONS="--max-old-space-size=1024" npm run build

# Start both tuned services back up cleanly
cd /var/www/bsf-website
pm2 start ecosystem.config.cjs
pm2 status
free -h
```
*(If a commit only changed `apps/frontend`, only stop/rebuild/start `bsf-frontend`: `pm2 stop bsf-frontend`, run the frontend build steps, then `pm2 start bsf-frontend`. Same for `bsf-backend`!)*

### 6.2 How to Roll Out Independent Extension Track (Step 42B) Later Without Downtime
Because **Step 42B** (`patient_admissions` Admission Details Portal + `patient_financial_transactions` INR Finance Ledger for `SUPER_ADMIN` & `ADMIN` with `PATIENT_NAME` PK/FK, dashboard query/edit, Simple Text `.txt` / Word `.docx` export, and Excel-compatible CSV financial history export) is strictly scoped to `apps/backend` + `/admin` using **additive** database tables:
- **Public Website (`apps/frontend`) stays untouched** — zero changes or rebuilds required on VPS frontend (`bsf-frontend`).
- **Existing Database Data stays safe** — `npx prisma migrate deploy` adds only `patient_admissions` and `patient_financial_transactions`, and Step 42B permissions (`admission:read`, `admission:write`, `admission:export`, `finance:read`, `finance:write`, `finance:export`) are assigned idempotently to `SUPER_ADMIN` and `ADMIN` (never overwriting live CMS or user records).
- **Backend-Only Update:** Deploy only `apps/backend` (on Railway or using the Backend + `pm2 reload bsf-backend` steps in §6.1 on GoDaddy VPS) after running full backend regression tests.

### 6.3 Common Issues & Plain-English Fixes

| Symptom | Most Likely Cause | How to Fix |
| :--- | :--- | :--- |
| **Public site loads, but enquiry form or browser calls show CORS error** | `FRONTEND_ORIGIN` in backend env does not match the exact browser URL (e.g., `www.` mismatch, `http` vs `https`, or trailing `/`). | Set `FRONTEND_ORIGIN` to exact scheme + domain with **no trailing slash** and redirect `www` → apex (or vice versa). |
| **Image upload fails with `413 Request Entity Too Large` on VPS** | Nginx defaults to a `1 MB` upload cap, whereas the app supports `5 MB` images. | Confirm `client_max_body_size 10m;` is inside the Nginx `admin.<domain>` server block and reload Nginx. |
| **Publish works in Admin UI, but Public Website still shows old text** | `REVALIDATE_WEBHOOK_URL` or `REVALIDATE_SECRET` mismatch between Backend and Frontend. | Verify `REVALIDATE_WEBHOOK_URL` points to `https://<frontend-domain>/api/revalidate` and `REVALIDATE_SECRET` matches identically on both apps. |
| **Backend refuses to start with `[Startup Blocked]`** | A required `.env` variable is missing/invalid (`SESSION_SECRET` < 32 chars, `MAIL_PROVIDER` omitted in production, `RESEND_API_KEY` missing for `MAIL_PROVIDER=resend`, or `SMTP_*` missing for `MAIL_PROVIDER=smtp`). | Check Railway / `pm2 logs bsf-backend --lines 50` for the exact Zod validation issue and add the missing variable. |
| **Resend API returns invalid/revoked API key (`401` / `403`)** | `RESEND_API_KEY` has a typo, extra whitespace, wrong environment, or was revoked in Resend. | Generate a new **Sending access** key in Resend, update `RESEND_API_KEY` in Railway/VPS env, and restart the backend service. |
| **Email rejected due to restricted testing recipient (`403` / `validation_error`)** | Using `MAIL_FROM=... <onboarding@resend.dev>` to send to an address other than the Resend account owner's email. | In pre-production before custom domain verification, only test sending to your Resend account owner's email address; verify your domain in Resend for external recipients. |
| **Unverified sender domain / invalid `MAIL_FROM` address** | `MAIL_FROM` uses `@gmail.com` with Resend, uses an unverified domain, or fails `"Name <email@domain>"` validation. | Use `Bolpur Shanti Foundation <onboarding@resend.dev>` in pre-production or `Bolpur Shanti Foundation <notifications@YOUR_VERIFIED_DOMAIN>` after DNS verification. |
| **Resend API error or HTTPS network timeout** | Resend API returned `{ error }` (`4xx`/`5xx`), rate limit hit, or temporary outbound HTTPS failure. | Enquiry rows remain safely saved in PostgreSQL (`201 Created` still succeeds); inspect backend logs (`Resend API returned an error`) + Resend Dashboard **Emails** logs with the logged email `id`. |
| **SMTP connection timeout on Railway** | `MAIL_PROVIDER=smtp` was set on a Railway Free/Trial/Hobby plan (ports `25`/`465`/`587` are blocked). | Switch to `MAIL_PROVIDER=resend` + `RESEND_API_KEY` so email uses HTTPS (`443`) via the Resend SDK. |
| **Images appear broken on Public Website** | `STORAGE_PUBLIC_BASE_URL` uses a custom domain not permitted in `next.config.ts`, or bucket lacks public-read policy. | Add `NEXT_PUBLIC_STORAGE_BASE_URL` on Frontend and rebuild, and ensure public `GET` access on the media bucket. |
| **Build stops suddenly with `Killed` or `exit code 137`** | Server ran out of RAM during `npm run build` on 2 GB VPS. | Confirm `free -h` shows the 3 GB swap file active, run `pm2 stop all` before building, build one app at a time, and keep `NODE_OPTIONS="--max-old-space-size=1024"`. |
| **PM2 app keeps restarting or server feels sluggish after uploads** | Swap missing, `sharp` holding memory, or `NEXT_IMAGE_UNOPTIMIZED` unset on 1 vCPU. | Confirm `ecosystem.config.cjs` (`SHARP_CONCURRENCY=1`, `SHARP_MEMORY_CACHE_MB=20`, `--max-old-space-size=384`) is active and set `NEXT_IMAGE_UNOPTIMIZED=true` in `apps/frontend/.env.local`. |

---

## 7. LIVING DOCUMENT CHANGE LOG

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-03` | Sayok | Created isolated, plain-English two-phase `deploymentPlan.md` (Phase 1: Pre-Production on Vercel + Railway → Sign-Off Gate → Phase 2: Production on GoDaddy VPS) synthesised from all `@docs` specifications and verified codebase build/env requirements. |
| `1.1` | `2026-12-09` | Sayok | Migrated Railway pre-production & GoDaddy VPS production transactional email instructions from SMTP to **Resend HTTPS Email API** (`MAIL_PROVIDER=resend`, official `resend` SDK), documented `onboarding@resend.dev` testing recipient restrictions, kept `MAIL_PROVIDER=smtp` strictly as an optional fallback for local Mailpit/custom hosts, and added Resend email troubleshooting guides. |
