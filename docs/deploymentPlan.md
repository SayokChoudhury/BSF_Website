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
| **Document Version** | `1.0` |
| **Last Updated** | `2026-12-03` |
| **Source Specifications** | [problemStatement.txt](file:///d:/BSF%20Website/docs/problemStatement.txt), [context.md](file:///d:/BSF%20Website/docs/context.md), [architecturePlan.md](file:///d:/BSF%20Website/docs/architecturePlan.md), [implementationPlan.md](file:///d:/BSF%20Website/docs/implementationPlan.md), [todoList.txt](file:///d:/BSF%20Website/docs/todoList.txt) |

---

## 1. PLAIN-ENGLISH OVERVIEW (FOR NON-EXPERTS)

This project is split into **two independent applications** inside one folder (`apps/frontend` and `apps/backend`), plus **three supporting cloud services**:

1. **Public Website (`apps/frontend`):** The public Next.js website visitors open in their browser (Homepage, About, Services, Rehabilitation Process, Admission Enquiry, Team, Gallery, Blog, FAQs, Contact). It has **no direct database access** and **no admin pages**.
2. **Backend API + Admin Portal (`apps/backend`):** The NestJS backend server that validates data, enforces security and login permissions, and also serves the private **Admin Portal** at `/admin` (including the React/Vite UI in `apps/backend/admin-ui`).
3. **PostgreSQL 16 Database:** The structured digital filing cabinet storing website pages, services, staff profiles, enquiries, admin users, roles, sessions, and audit logs.
4. **S3-Compatible Object Storage (Cloudflare R2 or Supabase Storage):** A separate cloud media bucket for uploaded photos. Images are **never** stored permanently on the backend server disk because cloud servers reset their local disks on updates.
5. **Transactional Email (SMTP):** Sends password-reset links and internal staff alerts whenever someone submits an enquiry (using a verified email sender such as Resend, Postmark, Brevo, or Gmail/Google Workspace SMTP).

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
1. **Reverse Proxy IP Forwarding (`trust proxy`):** Both Railway (Phase 1) and Nginx on GoDaddy VPS (Phase 2) act as reverse proxies in front of NestJS (`apps/backend/src/main.ts`). Before live traffic, confirm `trust proxy` is enabled in Express so IP rate-limiting and audit log IPs record the visitor's real IP rather than the proxy IP.
2. **`INITIAL_SUPER_ADMIN_PASSWORD` Startup Check:** Currently, `apps/backend/src/config/env.schema.ts` requires `INITIAL_SUPER_ADMIN_PASSWORD` (minimum 12 characters) on server boot. After you run `npx prisma db seed` once and change the Super Admin password inside `/admin`, either keep a non-functional dummy value in that env var (never used after seeding) or make that field optional in `env.schema.ts` before deleting it—otherwise deleting it from env will cause `[Startup Blocked]` on restart.
3. **Custom Storage Domain in Next.js (`next.config.ts`):** `apps/frontend/next.config.ts` already allows `*.r2.dev` and `*.supabase.co` public image URLs. If you connect a custom media CDN domain (e.g., `https://media.bolpurshantifoundation.org`), set `NEXT_PUBLIC_STORAGE_BASE_URL` in the frontend environment so Next.js `<Image>` optimises images from that domain.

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
    Railway --> SMTP["Transactional SMTP (Resend / Postmark / Brevo)"]
```

> **Why `/admin` Login Works Easily in Phase 1:** Because `apps/backend` serves the Admin Portal (`/admin`) directly from the **same** Railway URL as the API (`/api/v1/*`), login cookies (`bsf_session` and `bsf_csrf` with `SameSite=Lax; Secure`) stay **same-origin**. You do **not** need a custom root domain to test `/admin` in Phase 1!

---

### 4.2 Step 1.1 — Create Pre-Production Object Storage & SMTP Accounts

1. **Object Storage (Choose Cloudflare R2 *or* Supabase Storage):**
   - Create a **Pre-Production** bucket named e.g. `bsf-preprod-media` (kept separate from the later production bucket).
   - Enable public read access / public CDN URL for uploaded images (in production mode `NODE_ENV=production`, the backend expects the bucket to exist with public read enabled on your public CDN URL).
   - Note down these 6 values for Railway:
     - `STORAGE_ENDPOINT` (S3 API endpoint URL, e.g. `https://<account-id>.r2.cloudflarestorage.com`)
     - `STORAGE_REGION` (`auto` for Cloudflare R2, or your Supabase bucket region such as `ap-south-1`)
     - `STORAGE_BUCKET` (`bsf-preprod-media`)
     - `STORAGE_ACCESS_KEY` (S3 Access Key ID)
     - `STORAGE_SECRET_KEY` (S3 Secret Access Key)
     - `STORAGE_PUBLIC_BASE_URL` (public base URL where uploaded files are viewed, e.g. `https://pub-xxxx.r2.dev` or `https://<project>.supabase.co/storage/v1/object/public/bsf-preprod-media`)
2. **Transactional Email (SMTP):**
   - Create an account on **Resend**, **Brevo**, or **Postmark** (or use a dedicated test SMTP inbox) and copy `SMTP_HOST`, `SMTP_PORT` (usually `587` or `465`), `SMTP_USER`, `SMTP_PASS`, and sender address `MAIL_FROM`.
   - Set `ADMIN_NOTIFICATION_EMAIL` to the team email address that should receive test enquiry notifications.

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
| `SMTP_HOST` / `SMTP_PORT` | From Step 1.1 | e.g. `smtp.resend.com` / `587` or `465` |
| `SMTP_USER` / `SMTP_PASS` | From Step 1.1 | SMTP username & API key/password |
| `MAIL_FROM` | e.g. `no-reply@<verified-sender-domain>` | Verified sender email |
| `ADMIN_NOTIFICATION_EMAIL` | Team test inbox email | Receives new enquiry alerts |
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
- [ ] **End-to-End Enquiry Flow:**
  - Submit a test enquiry on `/enquire` with consent checked → confirmation code (`BSF-2026-...`) displays.
  - Notification email arrives in `ADMIN_NOTIFICATION_EMAIL` inbox (free of sensitive message/phone leaks if configured PII-free).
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

### 5.1 How GoDaddy VPS Production Differs from Phase 1

In Phase 1, Vercel and Railway managed Node.js, web traffic routing, and SSL certificates automatically. On a **GoDaddy VPS**, we manage one Linux virtual server directly. To keep it simple, reliable, and secure for non-experts:

- **Recommended OS:** **Ubuntu 24.04 LTS** (64-bit) on GoDaddy VPS (recommended minimum: **2 vCPU, 4 GB RAM, 50+ GB NVMe/SSD** so Next.js builds, NestJS, Admin UI builds, and PostgreSQL run comfortably).
- **Web Front Door (Nginx + Certbot):** Nginx listens on HTTPS (`443`) and HTTP (`80`), automatically renews free **Let's Encrypt SSL** certificates, and routes traffic cleanly by domain name:
  - `https://<foundation-domain>` and `https://www.<foundation-domain>` → Public Frontend (`127.0.0.1:3000`)
  - `https://admin.<foundation-domain>` → Backend API + Admin Portal (`127.0.0.1:4000`)
- **24/7 App Manager (PM2):** Runs both Node.js apps in the background and starts them automatically if the server reboots.
- **Database & Media Safety:**
  - **Media** stays in a dedicated **Production Object Storage bucket** (`bsf-prod-media` on Cloudflare R2 or Supabase Storage) so images are CDN-cached and safe even if the VPS disk is rebuilt.
  - **PostgreSQL 16** runs either on a managed provider (Supabase/Neon — easiest automated Point-in-Time Recovery) **or** locally on the GoDaddy VPS (`127.0.0.1:5432` only, firewall-blocked from the internet) paired with **automated daily off-server encrypted backups**.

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
    BE --> ProdSMTP["Production SMTP (SPF + DKIM + DMARC)"]
```

---

### 5.2 Step 2.1 — Domain DNS Setup in GoDaddy DNS Manager

Log into your GoDaddy **Domain Control Center → DNS Management** for `<foundation-domain>` (for example, `bolpurshantifoundation.org`) and add/update these records pointing to your GoDaddy VPS public IPv4 address (`<VPS_PUBLIC_IP>`):

| Record Type | Name / Host | Value | Purpose |
| :--- | :--- | :--- | :--- |
| `A` | `@` | `<VPS_PUBLIC_IP>` | Main public website (`https://<foundation-domain>`) |
| `A` *(or `CNAME`)* | `www` | `<VPS_PUBLIC_IP>` *(or `@`)* | Redirects `www` cleanly to main site |
| `A` | `admin` | `<VPS_PUBLIC_IP>` | Backend API & Admin Portal (`https://admin.<foundation-domain>`) |
| `TXT` / `CNAME` | Per email provider | SPF, DKIM, DMARC values | Ensures enquiry & password-reset emails do not land in Spam |

*(Wait 5–30 minutes for DNS propagation before running SSL setup in Step 2.5.)*

---

### 5.3 Step 2.2 — Prepare & Secure the GoDaddy VPS (One-Time Server Setup)

Connect to the GoDaddy VPS via SSH (using Windows PowerShell `ssh root@<VPS_PUBLIC_IP>` or GoDaddy console) and complete these steps once:

1. **Update Ubuntu & Create a Non-Root `deploy` User:**
   ```bash
   apt update && apt upgrade -y
   adduser deploy
   usermod -aG sudo deploy
   ```
   Copy your SSH public key to `/home/deploy/.ssh/authorized_keys`, test logging in as `ssh deploy@<VPS_PUBLIC_IP>`, and once confirmed, disable root SSH login & password SSH login in `/etc/ssh/sshd_config` (`PermitRootLogin no`, `PasswordAuthentication no`, then `sudo systemctl restart ssh`).
2. **Turn On the Firewall (UFW) — Allow Only SSH, HTTP & HTTPS:**
   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 'Nginx Full'
   sudo ufw enable
   sudo ufw status
   ```
   *(Never open ports `3000`, `4000`, or `5432` to the public internet—only Nginx on `80`/`443` should face the internet.)*
3. **Install Node.js 22 LTS, Git, Nginx, Certbot & PM2:**
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs git nginx certbot python3-certbot-nginx build-essential
   sudo npm install -g pm2
   node -v && npm -v && nginx -v && pm2 -v
   ```
   *(Check that `node -v` shows `v22.x` or `v20.x` LTS. `build-essential` helps native modules like `sharp` or `argon2` if prebuilds are unavailable.)*

---

### 5.4 Step 2.3 — Provision Production Database, Storage & Email

1. **PostgreSQL 16 Database (Choose Option A or Option B):**
   - **Option A — Managed PostgreSQL (Recommended: Supabase / Neon / Managed Postgres in Mumbai `ap-south-1`):**
     - Create a dedicated **Production** database project (separate from Phase 1!).
     - Verify automated **daily backups + Point-in-Time Recovery (PITR)** are enabled.
     - Copy the SSL connection string (`postgresql://...?sslmode=require`).
   - **Option B — PostgreSQL 16 Directly on GoDaddy VPS:**
     - Install PostgreSQL 16: `sudo apt install -y postgresql postgresql-contrib`
     - Create dedicated database & strong user:
       ```bash
       sudo -u postgres psql -c "CREATE USER bsf_prod WITH PASSWORD '<STRONG_DB_PASSWORD>';"
       sudo -u postgres psql -c "CREATE DATABASE bsf_prod_db OWNER bsf_prod;"
       ```
     - Confirm PostgreSQL listens **only** on `localhost` (`listen_addresses = 'localhost'` in `postgresql.conf`) so external hackers cannot probe port `5432`.
     - **Mandatory:** Configure an automated nightly `pg_dump` cron job that compresses & encrypts backups and copies them **off the VPS** (e.g., to a private backup bucket in Cloudflare R2) so a VPS failure never loses data.
2. **Dedicated Production Object Storage Bucket:**
   - Create a brand-new production bucket (`bsf-prod-media` — **do not** share the Phase 1 `bsf-preprod-media` bucket) with bucket versioning and public-read CDN URL enabled.
3. **Production Transactional Email (SMTP) & Error Monitoring (Sentry):**
   - Verify SPF, DKIM, and DMARC records pass in your SMTP provider dashboard (`Resend` / `Postmark` / `Brevo` / organisation SMTP).
   - *(Recommended)* Create two Sentry projects (`bsf-frontend`, `bsf-backend`) with PII scrubbing enabled so phone numbers, emails, and enquiry messages are never logged externally.

---

### 5.5 Step 2.4 — Download Code, Configure Production `.env` & Build Both Apps

Log in as the `deploy` user on the VPS:

1. **Clone the Repository:**
   ```bash
   sudo mkdir -p /var/www/bsf-website
   sudo chown -R deploy:deploy /var/www/bsf-website
   git clone https://github.com/SayokChoudhury/BSF_Website.git /var/www/bsf-website
   cd /var/www/bsf-website
   ```
2. **Create Production `apps/backend/.env`:**
   - Copy `apps/backend/.env.example` to `apps/backend/.env` and fill **freshly generated production secrets** (never copy secrets from local dev or Phase 1):
     - `NODE_ENV=production`
     - `PORT=4000`
     - `APP_URL=https://admin.<foundation-domain>`
     - `DATABASE_URL=<production PostgreSQL URL>`
     - `FRONTEND_ORIGIN=https://<foundation-domain>` *(exact apex or `www` canonical URL you choose — no trailing `/`)*
     - `SESSION_SECRET=<fresh 64-char hex>`
     - `PREVIEW_SECRET=<fresh 64-char hex>`
     - `REVALIDATE_WEBHOOK_URL=https://<foundation-domain>/api/revalidate`
     - `REVALIDATE_SECRET=<fresh 64-char hex>`
     - `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET=bsf-prod-media`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_PUBLIC_BASE_URL`
     - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL`
     - `INITIAL_SUPER_ADMIN_EMAIL` & temporary `INITIAL_SUPER_ADMIN_PASSWORD`
   - Lock file permissions: `chmod 600 /var/www/bsf-website/apps/backend/.env`
3. **Install, Build, Migrate & Seed the Backend:**
   ```bash
   cd /var/www/bsf-website/apps/backend
   npm ci
   npm --prefix admin-ui ci
   npx prisma generate
   npm run build
   npx prisma migrate deploy
   npx prisma db seed
   ```
   *(Run `npx prisma db seed` ONLY this one time on first setup!)*
4. **Create Production `apps/frontend/.env.local` & Build Frontend:**
   - Copy `apps/frontend/.env.example` to `apps/frontend/.env.local` and set:
     - `NEXT_PUBLIC_SITE_URL=https://<foundation-domain>`
     - `API_BASE_URL=https://admin.<foundation-domain>`
     - `NEXT_PUBLIC_API_URL=https://admin.<foundation-domain>`
     - `REVALIDATE_SECRET=<exact match with backend REVALIDATE_SECRET>`
     - `PREVIEW_SECRET=<exact match with backend PREVIEW_SECRET>`
     - `NEXT_PUBLIC_STORAGE_BASE_URL=<same as STORAGE_PUBLIC_BASE_URL if custom CDN domain>`
   - Lock file permissions and build:
     ```bash
     chmod 600 /var/www/bsf-website/apps/frontend/.env.local
     cd /var/www/bsf-website/apps/frontend
     npm ci
     npm run build
     ```

---

### 5.6 Step 2.5 — Start Apps with PM2 & Configure Nginx + HTTPS SSL

1. **Create PM2 Configuration (`/var/www/bsf-website/ecosystem.config.cjs`):**
   ```javascript
   module.exports = {
     apps: [
       {
         name: 'bsf-backend',
         cwd: '/var/www/bsf-website/apps/backend',
         script: 'npm',
         args: 'run start:prod',
         env: {
           NODE_ENV: 'production',
           PORT: '4000',
         },
         max_memory_restart: '700M',
       },
       {
         name: 'bsf-frontend',
         cwd: '/var/www/bsf-website/apps/frontend',
         script: 'npm',
         args: 'run start -- -p 3000 -H 127.0.0.1',
         env: {
           NODE_ENV: 'production',
         },
         max_memory_restart: '700M',
       },
     ],
   };
   ```
   Start both apps and enable auto-start on server reboot:
   ```bash
   cd /var/www/bsf-website
   pm2 start ecosystem.config.cjs
   pm2 save
   pm2 startup
   ```
   *(Copy and run the `sudo env ...` command printed by `pm2 startup` so PM2 launches automatically after VPS reboots.)*
   Verify both apps respond locally on the VPS:
   ```bash
   curl -i http://127.0.0.1:4000/api/v1/health
   curl -I http://127.0.0.1:3000
   ```
2. **Configure Nginx Reverse Proxy (`/etc/nginx/sites-available/bsf-website`):**
   Replace `<foundation-domain>` with your real domain (e.g. `bolpurshantifoundation.org`):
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

### 6.1 How to Deploy Future Updates on GoDaddy VPS (Safe Repeat Procedure)
```bash
cd /var/www/bsf-website
git pull origin master

# Update Backend + Admin UI
cd /var/www/bsf-website/apps/backend
npm ci && npm --prefix admin-ui ci
npx prisma generate
npm run build
npx prisma migrate deploy

# Update Public Frontend
cd /var/www/bsf-website/apps/frontend
npm ci
npm run build

# Restart both services cleanly
pm2 reload all
pm2 status
```
*(If a code change only touches `apps/frontend` and not `apps/backend`, you only need to rebuild and `pm2 reload bsf-frontend`.)*

### 6.2 How to Roll Out Independent Extension Track (Step 42B) Later Without Downtime
Because **Step 42B** (Admission Details, CSV/5-Page Document Export, and Patient Finance Management) is strictly scoped to `apps/backend` + `/admin` using **additive** database tables:
- **Public Website (`apps/frontend`) stays untouched** — zero changes or rebuilds required on Vercel or VPS frontend.
- **Existing Database Data stays safe** — `npx prisma migrate deploy` adds only new tables, and any new `STAFF` role / permission codes are added via an **idempotent upsert script** (never overwriting live CMS or user records).
- **Backend-Only Update:** Deploy only `apps/backend` (on Railway or using the Backend + `pm2 reload bsf-backend` steps in §6.1 on GoDaddy VPS) after running full backend regression tests.

### 6.3 Common Issues & Plain-English Fixes

| Symptom | Most Likely Cause | How to Fix |
| :--- | :--- | :--- |
| **Public site loads, but enquiry form or browser calls show CORS error** | `FRONTEND_ORIGIN` in backend env does not match the exact browser URL (e.g., `www.` mismatch, `http` vs `https`, or trailing `/`). | Set `FRONTEND_ORIGIN` to exact scheme + domain with **no trailing slash** and redirect `www` → apex (or vice versa). |
| **Image upload fails with `413 Request Entity Too Large` on VPS** | Nginx defaults to a `1 MB` upload cap, whereas the app supports `5 MB` images. | Confirm `client_max_body_size 10m;` is inside the Nginx `admin.<domain>` server block and reload Nginx. |
| **Publish works in Admin UI, but Public Website still shows old text** | `REVALIDATE_WEBHOOK_URL` or `REVALIDATE_SECRET` mismatch between Backend and Frontend. | Verify `REVALIDATE_WEBHOOK_URL` points to `https://<frontend-domain>/api/revalidate` and `REVALIDATE_SECRET` matches identically on both apps. |
| **Backend refuses to start with `[Startup Blocked]`** | A required `.env` variable is missing or shorter than 32 chars (including `INITIAL_SUPER_ADMIN_PASSWORD` min 12 chars). | Run `pm2 logs bsf-backend --lines 50` to read the exact missing variable name printed by Zod startup validation. |
| **Images appear broken on Public Website** | `STORAGE_PUBLIC_BASE_URL` uses a custom domain not permitted in `next.config.ts`, or bucket lacks public-read policy. | Add `NEXT_PUBLIC_STORAGE_BASE_URL` on Frontend and rebuild, and ensure public `GET` access on the media bucket. |

---

## 7. LIVING DOCUMENT CHANGE LOG

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-03` | Sayok | Created isolated, plain-English two-phase `deploymentPlan.md` (Phase 1: Pre-Production on Vercel + Railway → Sign-Off Gate → Phase 2: Production on GoDaddy VPS) synthesised from all `@docs` specifications and verified codebase build/env requirements. |
