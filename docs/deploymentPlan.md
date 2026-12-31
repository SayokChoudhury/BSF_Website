# DEPLOYMENT PLAN — BOLPUR SHANTI FOUNDATION DIGITAL PLATFORM

> **Living Document (Single Source of Truth):** Follow this guide strictly **top-to-bottom**. Every step is sequential, verified against the codebase, and free of duplicate instructions. Update this file whenever hosting regions, domains, DNS records, environment variables, migrations, or sign-off statuses change.
>
> **Companion Decision Record:** [`docs/production-region-topology.md`](production-region-topology.md) (latency rationale, post-creation benchmark commands, Free Tier risks, and DPDP/SPDI cross-border privacy register).

---

## 1. DOCUMENT SNAPSHOT, LOCKED DECISIONS & ARCHITECTURE

| Attribute | Current Locked Value |
| :--- | :--- |
| **Project Name** | Bolpur Shanti Foundation Digital Platform |
| **Organisation & Audience** | Bolpur Shanti Foundation (Estd. 2018 — Bolpur, Birbhum, West Bengal, India). **Both** Public Website and Admin Portal traffic originate from **Kolkata / Bolpur, West Bengal, India**. |
| **Phase 1 — Pre-Production** | `[~] Active` — **Vercel** (`https://bsf-website-woad.vercel.app/`) + **Railway** (`https://bsf-api-preprod.up.railway.app/`) + **Supabase `ap-northeast-1` (Tokyo)** (`bsf-preprod`, slot #1 of 2 free active projects) + **Backblaze B2 US East (`us-east-005`)** + **Resend (`onboarding@resend.dev`)**. |
| **Phase 1 Sign-Off** | `[x] Approved (2026-12-29)` — Owner confirmed Pre-Production signed off to proceed to Phase 2 |
| **Phase 2 — Production** | `[~] In Progress (§5.7 Post-Cutover Verification & Go-Live Sign-Off — §5.1, §5.2, §5.3A–§5.3D, §5.4, §5.5 & §5.6A–§5.6C Complete; Hostinger & CF 2FA deferred)` — **Hostinger KVM 1 VPS (Paris, France; `1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth`)** + **Supabase `eu-west-3` (West EU — Paris)** (`bsf-prod`, ref `zeorfbyduznlqxdezlep`, slot #2 of 2 free active projects) + **New Backblaze B2 account in EU Central (`eu-central-003`, Amsterdam)** + **Cloudflare Free (`Option A2`)** + **Resend (`bolpurshantifoundation.in`, sending region `eu-west-1`)**. |
| **Domain** | **`bolpurshantifoundation.in`** (registered on **Hostinger**; authoritative DNS delegated to **Cloudflare Free** — `joel.ns.cloudflare.com` / `mimi.ns.cloudflare.com`, `Active` `2026-12-29`). Canonical URL: `https://bolpurshantifoundation.in` (`www` → `301` apex); Admin Portal + API: `https://admin.bolpurshantifoundation.in`. **No mailbox hosted on `@bolpurshantifoundation.in`.** |
| **Document Version** | `2.7` |
| **Last Updated** | `2026-12-30` |
| **Related Docs** | [`production-region-topology.md`](production-region-topology.md), [`architecturePlan.md`](architecturePlan.md), [`context.md`](context.md), [`implementationPlan.md`](implementationPlan.md), [`todoList.txt`](todoList.txt) |

### 1.1 Why Production Is Co-Located in Europe (And How Latency Is Minimized)
* Hostinger KVM 1 currently offers **no Mumbai or other Asian regions** in hPanel's Change Location screen, so the VPS stays in **Paris, France**.
* **Co-locating Supabase in Paris (`eu-west-3`)** keeps NestJS ↔ PostgreSQL/Storage inside the same city (~1–5 ms estimated; verify live in §5.3A) so visitors/staff in Kolkata pay the India ↔ France hop **once per HTTP request**, not once per SQL query.
* **Co-locating Production Backblaze B2 in Amsterdam (`eu-central-003`)** speeds up synchronous Admin **Archive Dossier / Restore** calls from the Paris VPS and isolates Production's `10 GB` free quota from Pre-Production's existing US East (`us-east-005`) account.
* **Cloudflare Free (`Option A2`)** proxies **only** the public website (`bolpurshantifoundation.in` & `www`) for edge static caching & DDoS protection, while keeping **`admin.bolpurshantifoundation.in` DNS-only (Grey-cloud)** so **zero** patient/enquiry data touches Cloudflare, Cloudflare's **125 s `Error 524` timeout** / **30 s write timeout** never hit Admin operations, and NestJS receives real visitor IPs directly.
* **Loopback internal calls** (`API_BASE_URL=http://127.0.0.1:4000`, `REVALIDATE_WEBHOOK_URL=http://127.0.0.1:3000/api/revalidate`) eliminate external DNS/TLS/Nginx hairpin trips between Next.js and NestJS on the VPS.

### 1.2 Phase 2 Production Architecture Diagram

```mermaid
flowchart LR
    Visitors["Public Visitors (Kolkata/India)"] -->|"HTTPS (Proxied)"| CF["Cloudflare Free Edge (Orange-Cloud: Static Assets Cached, HTML Uncached)"]
    Staff["Foundation Admins (Kolkata/India)"] -->|"HTTPS (DNS-Only / Grey-Cloud — Bypasses CF)"| NginxAdmin

    CF -->|"Full (strict) · Origin CA 15-yr Cert"| NginxPub["Nginx 1.24.0 (:80/:443 HTTP/2)"]
    NginxAdmin["Nginx 1.24.0 (:80/:443 HTTP/2 · Let's Encrypt)"]

    subgraph VPS["Hostinger KVM 1 — Paris, France (Ubuntu 24.04 · 1 vCPU / 4 GB RAM · UFW: 22, 80, 443)"]
        NginxPub -->|"127.0.0.1:3000"| FE["PM2: bsf-frontend (Next.js SSR/ISR)"]
        NginxAdmin -->|"127.0.0.1:4000"| BE["PM2: bsf-backend (NestJS API + /admin SPA)"]
        FE <-->|"Loopback HTTP (127.0.0.1:4000 / :3000)"| BE
    end

    BE -->|"IPv4 Session Pooler :5432 (PG_POOL_MAX=5)"| Supa["Supabase bsf-prod — eu-west-3 (Paris)\nPostgreSQL + bsf-prod-media + private bsf-prod-invoices"]
    BE -->|"Sync Archive/Restore (AES-256-GCM)"| B2Prod["New Backblaze B2 EU Central (eu-central-003)\nbsf-db-backups-prod + bsf-patient-admission-archive-prod"]
    BE -->|"HTTPS :443 (eu-west-1 send / US data storage)"| Resend["Resend Email API (bolpurshantifoundation.in)"]
    GH["GitHub Actions (Off-VPS Workers & Backups)"] -->|"IPv4 :5432 TLS"| Supa
    GH -->|"AES-256-GCM .dump.enc (5+1)"| B2Prod
    GH -->|"PDF Emails (<=90/day)"| Resend
```

---

## 2. PLAIN-ENGLISH OVERVIEW & GLOSSARY

This platform consists of **two independent Node.js apps** (`apps/frontend` public website + `apps/backend` NestJS API & React/Vite `/admin` SPA) plus **four external cloud services** (Supabase PostgreSQL + Storage, Backblaze B2 encrypted backups/archives, Resend HTTPS email, and GitHub Actions off-VPS workers).

* **`.env` (Environment Variables):** Private settings (DB URLs, API keys, secrets). Stored only in hosting dashboards or VPS files with `chmod 600` — **never commit to Git**.
* **`npx --no-install prisma migrate deploy`:** Safely applies new database schema changes without erasing existing data. *(This repo is pinned to **Prisma `7.10.1`** — never run plain `npx prisma`.)*
* **`npx --no-install prisma db seed`:** One-time setup creating RBAC roles, `34` permissions, initial Super Admin, and starter placeholder content.
* **CORS (`FRONTEND_ORIGIN`):** Locks the Backend API so browsers can only call it from your exact public website origin.
* **ISR Revalidation (`REVALIDATE_SECRET`):** Instant "refresh now" signal sent from Backend to Frontend whenever an admin clicks **Publish**, **Unpublish**, or toggles **Website ON/OFF**.
* **Draft Preview (`PREVIEW_SECRET`):** Signed preview link letting admins inspect unpublished drafts safely.
* **Orange-cloud (Proxied) vs Grey-cloud (DNS-only) in Cloudflare:** Orange routes traffic through Cloudflare's edge CDN/DDoS layer; Grey resolves directly to your VPS IPv4 address.
* **PM2 & Nginx:** Nginx terminates HTTPS on ports `80/443` and forwards internally to Next.js (`127.0.0.1:3000`) and NestJS (`127.0.0.1:4000`). PM2 keeps both Node apps running 24/7 and auto-restarts on reboot.

---

## 3. SHARED PRE-DEPLOYMENT GATES & SECRET GENERATION

### 3.1 Code, Security & Latency Readiness Gate
Complete before deploying either Phase 1 updates or Phase 2 cutover:
- [ ] Backend checks pass in `apps/backend`: `npm run lint`, `npm test`, `npm run build` (includes `admin-ui`), and `npm run test:e2e`.
- [ ] Frontend checks pass in `apps/frontend`: `npm run build`, lint, unit tests, and Playwright E2E / Axe checks.
- [ ] `npm audit --omit=dev` shows no unresolved high/critical vulnerabilities in either app.
- [ ] `apps/frontend/package.json` contains **zero** database packages (`prisma`, `pg`, etc.).
- [ ] `.github/workflows/frontend-ci.yml` and `.github/workflows/backend-ci.yml` are green on `master`.
- [ ] **Built-in performance & VPS-safety tunings verified:**
  - `apps/backend/src/main.ts` enables `trust proxy` (`TRUST_PROXY_HOPS=1`).
  - `ecosystem.config.cjs` pins single-vCPU fork mode (`instances: 1`, `PG_POOL_MAX=5`, `SHARP_CONCURRENCY=1`, `SHARP_MEMORY_CACHE_MB=50` on VPS; `env.schema.ts` default is `20`).
  - `apps/frontend/next.config.ts` sets `cacheLife.cms` to `stale: 60, revalidate: 300, expire: 900` (15-min ceiling; on-demand `/api/revalidate` stays instant) and supports `NEXT_IMAGE_UNOPTIMIZED=true`.
  - `apps/backend/src/modules/dashboard/dashboard.service.ts` consolidates metrics from `11` queries → `3` queries.
  - `apps/backend/admin-ui` uses route-level `React.lazy()` splitting (with guarded one-time `vite:preloadError` reload), self-hosted `latin` fonts (`@fontsource/inter`, `@fontsource/plus-jakarta-sans`), and `Cache-Control: public, max-age=31536000, immutable` for `/admin/assets/*` (`no-store` for `.html`).
  - **`INITIAL_SUPER_ADMIN_PASSWORD` startup rule:** Required (`>= 12` chars) by `env.schema.ts` on every boot. After seeding once and rotating the real password inside `/admin`, keep a non-functional 12+ char placeholder in `.env` — deleting it triggers `[Startup Blocked]`.

### 3.2 Generate 5 Unique 64-Character Random Secrets
Run this once **per secret** in Windows PowerShell (`5` separate values for Phase 1, and **`5` brand-new values** for Phase 2 — **never** reuse across phases, and **never** reuse `BACKUP_ENCRYPTION_KEY` as `ADMISSION_ARCHIVE_ENCRYPTION_KEY`):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

1. `SESSION_SECRET`
2. `PREVIEW_SECRET` *(identical on backend + frontend)*
3. `REVALIDATE_SECRET` *(identical on backend + frontend)*
4. `BACKUP_ENCRYPTION_KEY` *(offline escrow copy mandatory!)*
5. `ADMISSION_ARCHIVE_ENCRYPTION_KEY` *(offline escrow copy mandatory!)*

---

## 4. PHASE 1 — PRE-PRODUCTION (VERCEL + RAILWAY + TOKYO SUPABASE + US EAST B2)

> **Goal:** Validate every feature, email flow, archive/restore drill, and `DRY_RUN=true` retention job in an isolated cloud staging environment **before** touching Production. `/admin` stays same-origin on Railway (`SameSite=Lax; Secure`).

### 4.1 Cloud Storage, B2 Backups/Archives & Resend (Pre-Prod)

1. **Supabase Storage (`bsf-preprod`, Tokyo `ap-northeast-1` — `$0`, no card):**
   - Open [Supabase Dashboard](https://supabase.com/dashboard) → `bsf-preprod` → **Storage → Files → New bucket**:
     - Public media bucket: **`bsf-preprod-media`** (**Public bucket = ON**).
     - Private invoice & patient-photo bucket: **`bsf-preprod-invoices`** (**Public bucket = OFF**).
   - **Project Settings → Storage → S3 Access Keys → New access key** → save `STORAGE_ACCESS_KEY` and `STORAGE_SECRET_KEY`.
   - Copy the exact **S3 Endpoint** (`https://<PREPROD_REF>.storage.supabase.co/storage/v1/s3`) and **Region** (`ap-northeast-1`).
   - `STORAGE_PUBLIC_BASE_URL` = `https://<PREPROD_REF>.supabase.co/storage/v1/object/public/bsf-preprod-media` *(no `.storage`, no trailing `/`)*.
2. **Resend HTTPS Email (`MAIL_PROVIDER=resend` — Railway Free/Hobby blocks SMTP ports `25/465/587`):**
   - Sign in at [resend.com](https://resend.com) → **API Keys → Create API Key** (*Sending access*) → save `RESEND_API_KEY`.
   - Use `MAIL_FROM=Bolpur Shanti Foundation <onboarding@resend.dev>` and set `ADMIN_NOTIFICATION_EMAIL` to your **Resend account owner email** (`onboarding@resend.dev` delivers **only** to that email before domain verification; never put `@gmail.com` in `MAIL_FROM`).
3. **Existing Backblaze B2 Account — US East (`us-east-005` — `$0`, no card, `10 GB` free):**
   - **Bucket 1 — DB Backups (`bsf-db-backups-preprod`):** Private · Object Lock = **Disabled** · Lifecycle = **Keep only the last version of the file** · App Key `bsf-preprod-db-backups` (Read & Write, scoped to this bucket only).
   - **Bucket 2 — Patient Archives (`bsf-patient-admission-archive-preprod`):** Private · Object Lock = **Disabled** · Lifecycle = **Keep only the last version of the file** · App Key `bsf-preprod-admission-archive` (Read & Write, scoped to this bucket only).
   - Verify endpoint in B2 console (`https://s3.<US_EAST_REGION>.backblazeb2.com`, no bucket name in hostname, no trailing `/`; code uses `forcePathStyle: true`). Set all 6 `ADMISSION_ARCHIVE_*` vars explicitly so Pre-Prod never falls back to `BACKUP_*`.

### 4.2 Pre-Prod PostgreSQL & Railway Backend

1. In Supabase `bsf-preprod` (`ap-northeast-1`) → **Connect → Session Pooler (IPv4, Port `:5432`)** *(never Direct IPv6 host, never Transaction Pooler `:6543`)* → copy verbatim with `?sslmode=require&uselibpqcompat=true` (URL-encode special password characters `@ # $ % /`).
2. In [railway.app](https://railway.app) → **New Project → Deploy from GitHub repo** (`SayokChoudhury/BSF_Website`, `master`):
   - **Root Directory:** `apps/backend` | **Watch Paths:** `apps/backend/**` | **Healthcheck:** `/api/v1/health`
   - **Build Command:** `npm ci && npm --prefix admin-ui ci && npx --no-install prisma generate && npm run build`
   - **Start Command:** `npx --no-install prisma migrate deploy && npm run start:prod`
   - Generate public HTTPS domain (**Settings → Networking → Generate Domain**, e.g. `https://bsf-api-preprod.up.railway.app`).
3. Set Railway **Variables**:
   - Core: `NODE_ENV=production`, `PORT=4000`, `APP_URL=https://<railway-domain>`, `DATABASE_URL`, `FRONTEND_ORIGIN=http://localhost:3000` *(updated in §4.3!)*, `REVALIDATE_WEBHOOK_URL=http://localhost:3000/api/revalidate` *(updated in §4.3!)*, `NIXPACKS_NODE_VERSION=24` *(ensures Node `>=22.15` for native `zlib.zstdCompressSync`)*, `BSF_ACTIVE_TARGET_ENVIRONMENT=preprod`.
   - Secrets #1–#3: `SESSION_SECRET`, `PREVIEW_SECRET`, `REVALIDATE_SECRET`.
   - Storage: `STORAGE_ENDPOINT`, `STORAGE_REGION=ap-northeast-1`, `STORAGE_BUCKET=bsf-preprod-media`, `STORAGE_INVOICE_BUCKET=bsf-preprod-invoices`, `STORAGE_INVOICE_PRESIGN_TTL_SECONDS=180`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_PUBLIC_BASE_URL`.
   - Archives (all 6 explicit): `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET=bsf-patient-admission-archive-preprod`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`, `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (Secret #5). Optional: `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` (`:5432` only), `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `FINANCE_ARCHIVE_MAX_OBJECT_BYTES=67108864`.
   - GitHub Dispatch: `GITHUB_ACTIONS_DISPATCH_TOKEN` (from §4.4), `GITHUB_REPOSITORY_OWNER=SayokChoudhury`, `GITHUB_REPOSITORY_NAME=BSF_Website`, `GITHUB_WORKFLOW_REF=master`, **`GITHUB_TARGET_ENVIRONMENT=preprod`** *(mandatory because `NODE_ENV=production` otherwise defaults to `production`!)*, `GITHUB_STATEMENT_WORKFLOW_FILE=financial-statement-worker.yml`, `GITHUB_EMAIL_WORKFLOW_FILE=financial-email-worker.yml`.
   - Email: `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM=Bolpur Shanti Foundation <onboarding@resend.dev>`, `ADMIN_NOTIFICATION_EMAIL=<resend-owner-email>`, `RESEND_DAILY_SEND_LIMIT=90`, optional `MAIL_REPLY_TO` & `RESEND_WEBHOOK_SECRET`.
   - Seed: `INITIAL_SUPER_ADMIN_EMAIL`, `INITIAL_SUPER_ADMIN_PASSWORD` (rotate immediately after seeding!).
   - Tuning (optional defaults from `env.schema.ts`): `TRUST_PROXY_HOPS=1`, `PG_POOL_MAX=5`, `SHARP_MEMORY_CACHE_MB=20`, `SHARP_CONCURRENCY=1`, `DB_KEEPALIVE_INTERVAL_MINUTES=0`.
4. Run migrations & one-time seed from `apps/backend` *(use `railway.cmd` on Windows PowerShell if `railway.ps1` is blocked)*:
   ```powershell
   railway.cmd run npx --no-install prisma migrate status
   railway.cmd run npx --no-install prisma migrate deploy
   railway.cmd run npx --no-install prisma db seed
   # Only if upgrading an older DB with legacy public patient photos:
   railway.cmd run npm run migrate:patient-photos -- --dry-run
   railway.cmd run npm run migrate:patient-photos -- --execute
   ```
   *(Optional Resend webhook: add `https://<railway-domain>/api/v1/webhooks/email/resend` subscribing to `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`, and save `whsec_...` as `RESEND_WEBHOOK_SECRET`.)*

### 4.3 Vercel Public Frontend & Cross-Link
1. Import `BSF_Website` in [vercel.com](https://vercel.com) → **Root Directory:** `apps/frontend` → **Framework:** Next.js.
2. Add Environment Variables: `NEXT_PUBLIC_SITE_URL`, `API_BASE_URL=https://<railway-domain>`, `NEXT_PUBLIC_API_URL=https://<railway-domain>`, `REVALIDATE_SECRET` (match Railway), `PREVIEW_SECRET` (match Railway).
3. Deploy → copy exact `https://<vercel-app>.vercel.app` → update `NEXT_PUBLIC_SITE_URL` on Vercel if needed → update Railway `FRONTEND_ORIGIN=https://<vercel-app>.vercel.app` and `REVALIDATE_WEBHOOK_URL=https://<vercel-app>.vercel.app/api/revalidate` → redeploy Railway.

### 4.4 Fine-Grained GitHub PAT & Actions Secrets (`preprod`)
1. **Create PAT (`GITHUB_ACTIONS_DISPATCH_TOKEN`):** GitHub → *Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate* → Repo: **`SayokChoudhury/BSF_Website` only** → Permissions: **Actions = Read and write** → save token in Railway (and mark calendar reminder before expiry).
2. **Repository-level Secrets & Variables** (*Settings → Secrets and variables → Actions*):
   - Secret `BACKEND_HEALTH_URL`: `https://<railway-domain>/api/v1/health`
   - Variable `BSF_ACTIVE_TARGET_ENVIRONMENT`: `preprod`
3. **Environment `preprod`** (*Settings → Environments → New environment → `preprod`*):
   - **Database & Storage Secrets:** `BSF_DATABASE_URL` (`:5432`), `BSF_SUPABASE_S3_ENDPOINT`, `BSF_SUPABASE_S3_REGION=ap-northeast-1`, `BSF_SUPABASE_S3_ACCESS_KEY_ID`, `BSF_SUPABASE_S3_SECRET_ACCESS_KEY`, `BSF_SUPABASE_INVOICE_BUCKET=bsf-preprod-invoices`, `BSF_SUPABASE_MEDIA_BUCKET=bsf-preprod-media`.
   - **Email Secrets:** `BSF_EMAIL_PROVIDER=resend`, `BSF_RESEND_API_KEY`, `BSF_MAIL_FROM=Bolpur Shanti Foundation <onboarding@resend.dev>` *(store `BSF_MAIL_FROM` as an **Environment Secret** — read by both `financial-email-worker.yml` and `storage-usage-monitor.yml`)*.
   - **DB Backup & Restore Drill Secrets** *(both `db-backup.yml` & `db-restore-drill.yml` read from the **Environment** matching `target_environment` / `BSF_ACTIVE_TARGET_ENVIRONMENT`, keeping Pre-Prod & Prod isolated!)*: `BACKUP_DATABASE_URL` (`:5432` Pre-Prod URL), `BACKUP_ENCRYPTION_KEY` (#4), `BACKUP_S3_ENDPOINT` (`https://s3.<US_EAST_REGION>.backblazeb2.com`), `BACKUP_S3_REGION` (e.g. `us-east-005`), `BACKUP_S3_BUCKET=bsf-db-backups-preprod`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`.
   - **Admission & Finance Archive B2 Secrets (all 6 explicit):** `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (#5), `ADMISSION_ARCHIVE_S3_ENDPOINT`, `ADMISSION_ARCHIVE_S3_REGION`, `ADMISSION_ARCHIVE_S3_BUCKET=bsf-patient-admission-archive-preprod`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`.
   - **Environment Variables:** `BACKUP_KEY_PREFIX=backups/postgres`, `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1`, `INVOICE_RETENTION_DRY_RUN=true` *(recommended until Pre-Prod dry-run sign-off — scheduled `invoice-retention-purge.yml` deletes live PDFs by default unless `true`!)*, `FINANCE_CLEANUP_DRY_RUN=true`, `FINANCE_B2_ARCHIVE_RETENTION_MONTHS=24`, `RESEND_DAILY_SEND_LIMIT=90`, `DATABASE_STORAGE_LIMIT_MB=500`, `OBJECT_STORAGE_LIMIT_MB=1000`, `STORAGE_MONITOR_COOLDOWN_HOURS=24`, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=false`.
   - **Optional Vars/Secrets:** `DIRECT_URL`, `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` (`:5432` only), `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `FINANCE_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `BSF_MAIL_REPLY_TO`.

### 4.5 Phase 1 Verification & Sign-Off Gate
- [ ] `GET https://<railway-domain>/api/v1/health` returns `200 OK` (`"db":"up"`); `/api/docs` returns `404`.
- [ ] All public routes load cleanly over HTTPS with zero CORS/console errors; `/sitemap.xml` and `/robots.txt` valid.
- [ ] Test enquiry on `/enquire` saves row + sends alert to Resend owner inbox; `/admin/forgot-password` delivers reset link to Resend owner email; `/admin/media` upload + **Preview** + **Publish** revalidates Vercel immediately; RBAC verified across all 4 roles.
- [ ] Verify new performance optimizations on Pre-Prod: `/admin/dashboard` loads cleanly (3-query consolidation); `/admin/login` loads split JS chunk cleanly (check browser Network tab — no single 1.5 MiB bundle, self-hosted fonts loaded with zero requests to `fonts.googleapis.com`); Admissions, Episodes, Archives, Finance & **search query DB suggestions** all work identically.
- [ ] Run workflows targeting `preprod`: `db-keepalive.yml`, `db-backup.yml` (`bsf-db-backups-preprod`), `db-restore-drill.yml`, `archive-recovery-drill.yml`, `storage-usage-monitor.yml`, `invoice-retention-purge.yml` (`dry_run=true`), `admission-archive-reconcile.yml` (`dry_run=true`), `finance-retention-cleanup.yml` (`dry_run=true`), plus manual `financial-statement-scheduler.yml` → `financial-email-scheduler.yml` (§6.3).
- [ ] Complete synthetic Pre-Prod checks: confirm archive B2 key supports `ListObjectVersions`, `PutObject`, `GetObject`, `HeadObject`, and versioned `DeleteObject`; real B2 versioned delete proof (`0` versions/markers left after restore), two-tab HTTP `409` busy countdown modal, `patientId` rename guard, `>15 MiB` archive test, Resend webhook replay test (`webhook_events` deduplication), fail-loud CI check, and zero-PII log inspection.
- [ ] Stakeholder review approved (`INF-01`–`INF-05` placeholders noted).

| Role | Name | Date | Status (`Approved` / `Changes Needed`) |
| :--- | :--- | :--- | :--- |
| Technical Lead / Owner | Sayok Choudhury *(owner confirmation)* | `2026-12-29` | `[x] Approved` |
| Foundation Reviewer | Signed off with owner approval | `2026-12-29` | `[x] Approved` |

---

## 5. PHASE 2 — PRODUCTION DEPLOYMENT (STRICTLY SEQUENTIAL)

> **Entry Gate:** Start Phase 2 **only after Phase 1 Sign-Off is `Approved`**. Do **not** switch DNS until **§5.6** — complete §5.1–§5.5 first so cutover has zero downtime or surprise errors.

### 5.1 Pre-Cutover Account & Domain Readiness (No DNS Changes Yet)

1. **Hostinger VPS Check (Paris, France):**
   - In **hPanel → VPS → Manage → Overview**, confirm plan is **KVM 1 (`1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth`)**, location is **Paris, France**, and record the server's **IPv4 address** (`<VPS_PUBLIC_IP>`), IPv6 address (reference only), and hostname.
   - *(Note: Hostinger VPS relocation wipes all data and snapshots and changes IP; since Mumbai/Asia regions are unavailable, Paris stays fixed.)*
2. **Hostinger Domain Readiness (`bolpurshantifoundation.in`):**
   - **hPanel → Domains → Domain portfolio:** Confirm `bolpurshantifoundation.in` status is **Active / Registered** and record the expiry date.
   - **CRITICAL 7-DAY `.IN` RULE:** Open **Manage → Domain ownership / Overview** and confirm registrant details belong accurately to the Foundation/authorised owner. Check the registrant inbox (including Spam) for Hostinger's email from `@hostingerdomains.com` / `@hostinger-domains.com` and click the verification link **within 7 days** (mandatory for all `.in` domains and India-based registrants — unverified domains get suspended; NIXI may also request phone/KYC verification).
   - Enable **2FA** on Hostinger account; save recovery codes securely; verify **auto-renewal** (attempts ~27 days before expiry) and valid payment method; leave domain/transfer lock **ON**.
   - **Back up current DNS zone:** Screenshot/export any existing DNS records in Hostinger hPanel. *(Confirmed: there are **no** existing mailboxes on `@bolpurshantifoundation.in`, so no existing `MX` records need migrating.)*
   - Do **not** buy any separate Hostinger shared-hosting / Website Builder plan.
3. **Create Free Cloudflare Account (`$0`, No Credit Card):**
   - Sign up at [dash.cloudflare.com](https://dash.cloudflare.com) (no card needed).
   - Enable **2FA** on Cloudflare.
   - **Add domain** → enter `bolpurshantifoundation.in` → select the **Free (`$0`)** plan. Do **not** change Hostinger nameservers yet — we switch nameservers in **§5.6A** after the VPS is built and verified!

---

### 5.2 Provision & Harden the Paris VPS (Ubuntu 24.04 LTS)

1. **OS & SSH Key Check in hPanel:**
   - **If your Paris VPS is already active on Ubuntu 24.04 LTS (Plain OS):** Do **not** reinstall the OS — just add your Ed25519 `.pub` key under **hPanel → VPS → Settings → SSH keys**. *(Only reinstall **Ubuntu 24.04 LTS 64-bit, Plain OS only** if a control-panel/app bundle or older OS is installed.)*
   - Set/save a strong unique **root password** in your password manager (break-glass only).
   - Generate a dedicated **Ed25519 SSH key** in Windows PowerShell and paste the **`.pub` public key only** into hPanel **Add SSH key**:
     ```powershell
     $SshDir = "$env:USERPROFILE\.ssh"
     New-Item -ItemType Directory -Force -Path $SshDir | Out-Null
     $KeyPath = "$SshDir\bsf_prod_hostinger_ed25519"
     ssh-keygen -t ed25519 -C "bsf-prod-hostinger" -f $KeyPath
     Get-Content "$KeyPath.pub" | Set-Clipboard
     ```
   - Connect once as `root` *(omit `-i ...` only if using password login before key install)*:
     ```powershell
     ssh -i "$env:USERPROFILE\.ssh\bsf_prod_hostinger_ed25519" root@<VPS_PUBLIC_IP>
     ```
2. **Update OS, Set IST Timezone, Create `deploy` User & Harden SSH:**
   ```bash
   apt update && apt upgrade -y
   timedatectl set-timezone Asia/Kolkata
   apt install -y fail2ban unattended-upgrades
   adduser deploy
   usermod -aG sudo deploy

   mkdir -p /home/deploy/.ssh
   if [ -f /root/.ssh/authorized_keys ]; then
     cp /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
   else
     nano /home/deploy/.ssh/authorized_keys   # Paste the single-line .pub key and save
   fi
   chmod 700 /home/deploy/.ssh
   chmod 600 /home/deploy/.ssh/authorized_keys
   chown -R deploy:deploy /home/deploy/.ssh
   ```
   - **Keep the `root` window open!** In a **second** PowerShell window, test:
     ```powershell
     ssh -i "$env:USERPROFILE\.ssh\bsf_prod_hostinger_ed25519" deploy@<VPS_PUBLIC_IP>
     ```
   - Only **after** `deploy` login succeeds, disable root & password SSH via drop-in config (Ubuntu 24.04 `50-cloud-init.conf` overrides plain `sshd_config` edits):
     ```bash
     printf 'PermitRootLogin no\nPasswordAuthentication no\n' | sudo tee /etc/ssh/sshd_config.d/01-bsf-hardening.conf
     sudo sshd -t && sudo systemctl restart ssh
     sudo sshd -T | grep -E '^(permitrootlogin|passwordauthentication)'
     ```
     Confirm it prints `permitrootlogin no` and `passwordauthentication no`. Stay logged in as `deploy` from here on.
3. **Optional 2 GB Emergency Swap Cushion (Recommended Safety Net on 4 GB RAM):**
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
4. **Enable Both Firewalls (Allow SSH, HTTP, HTTPS Only):**
   - **Hostinger hPanel Cloud Firewall:** hPanel → **VPS → Security → Firewall** → allow TCP **`22`**, **`80`**, **`443`** only → activate.
   - **Ubuntu UFW:**
     ```bash
     sudo ufw allow OpenSSH
     sudo ufw allow 'Nginx Full'
     sudo ufw enable
     sudo ufw status
     ```
   *(Never expose ports `3000`, `4000`, or `5432` publicly.)*
5. **Install Node.js 24 LTS, Git, Nginx `1.24.0`, Certbot & PM2:**
   ```bash
   sudo apt install -y ca-certificates curl gnupg
   curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
   sudo apt install -y nodejs git nginx certbot python3-certbot-nginx build-essential
   sudo npm install -g pm2
   node -v && npm -v && nginx -v && pm2 -v
   ```
   Confirm `node -v` shows `v24.x` (native `zlib.zstdCompressSync` for patient archiving) and check `nginx -v` (stock Ubuntu 24.04 is **`1.24.0`**, so §5.5 uses **`listen 443 ssl http2;`**, **not** `http2 on;`).
6. *(Optional)* In hPanel → **VPS → Security → Malware Scanner**, enable **Monarx** detection.

---

### 5.3 Provision External Production Services

#### 5.3A Supabase Production (`bsf-prod` — West EU / Paris **`eu-west-3`**)
1. Open [Supabase Dashboard](https://supabase.com/dashboard) → **New project** *(uses slot #2 of 2 active Free Tier projects — `$0`, no card; leave `bsf-preprod` untouched!)*.
   - **Name:** `bsf-prod` | **Region:** **`West EU (Paris)` — `eu-west-3`** *(Specific Region; cannot be changed later!)*.
   - Generate a strong DB password and store it in your password manager (URL-encode `@ # $ % /` in connection strings).
2. Copy the exact **IPv4 Session Pooler (`:5432`)** connection string from **Connect → Session Pooler** verbatim (never Direct IPv6 host, never Transaction Pooler `:6543`, never guess `aws-0-` vs `aws-1-`). Retain `?sslmode=require&uselibpqcompat=true`.
3. Create **two isolated buckets** (*Storage → Files → New bucket*):
   - **`bsf-prod-media`** → **Public bucket = ON**
   - **`bsf-prod-invoices`** → **Public bucket = OFF** *(strictly private — PDFs + `patient-photos/`)*
4. Generate S3 credentials (*Project Settings → Storage → S3 Access Keys → New access key*):
   - `STORAGE_ENDPOINT` = **`https://<PROD_REF>.storage.supabase.co/storage/v1/s3`** *(recommended direct storage hostname)*
   - `STORAGE_REGION` = **`eu-west-3`**
   - `STORAGE_PUBLIC_BASE_URL` = **`https://<PROD_REF>.supabase.co/storage/v1/object/public/bsf-prod-media`** *(no `.storage`, no trailing `/`)*
5. Run the quick latency sanity check from your Paris VPS (save measured results in your handover; see [`production-region-topology.md`](production-region-topology.md#3-post-creation-latency-verification-commands-run-from-live-paris-vps)):
   ```bash
   sudo apt-get install -y postgresql-client netcat-openbsd curl mtr-tiny
   nc -vz <EXACT_POOLER_HOST> 5432
   psql "<PROD_SESSION_POOLER_URL>" -XAtqc 'SELECT 1'
   curl -sS -o /dev/null -w 'DNS=%{time_namelookup}s TCP=%{time_connect}s TLS=%{time_appconnect}s TOTAL=%{time_total}s\n' \
     "https://<PROD_REF>.storage.supabase.co/storage/v1/s3"
   ```
   > **`[x]` Completed `2026-12-29`:** `bsf-prod` (`zeorfbyduznlqxdezlep`, `https://zeorfbyduznlqxdezlep.supabase.co`) created in **`eu-west-3`** (Data API **OFF**, auto-grant API **OFF**, auto-RLS **ON**, GitHub integration skipped). Pooler: **`aws-0-eu-west-3.pooler.supabase.com:5432`** (`15.188.134.6`). Buckets: `bsf-prod-media` (Public) + `bsf-prod-invoices` (Private). Direct S3 endpoint: `https://zeorfbyduznlqxdezlep.storage.supabase.co/storage/v1/s3`. Verified from Paris VPS (`191.45.19.210`): TCP `:5432` succeeded, `psql` TLS login `postgres|t` (`BYPASSRLS = true`), established query RTT **`9.808–10.021 ms`** (`\timing on`, note: omit `&uselibpqcompat=true` for Ubuntu 24.04 `psql` while retaining it in `.env`), S3 probe `HTTP=403` (expected unauthenticated), DNS `6.6 ms`, TCP `7.6 ms`, TLS `23.3 ms`, total `78.0 ms`. *(DB password rotated after accidental chat paste; secrets stored privately.)*

#### 5.3B **New** Backblaze B2 Account — EU Central (`eu-central-003`, Amsterdam)
> **Why a new account:** Backblaze B2 permanently locks an account's region at sign-up. Creating a separate EU Central account for Production gives fast ~10–15 ms archive/restore from Paris, EU-only residency, **and a separate `10 GB` always-free quota** (Pre-Prod's US East account stays untouched!).

1. Sign up at [backblaze.com/sign-up/cloud-storage](https://www.backblaze.com/sign-up/cloud-storage) with a **separate email address** (no credit card required for private buckets). **Select Region: `EU Central` during sign-up!** *(Verify the console shows `eu-central-003` — endpoint `https://s3.eu-central-003.backblazeb2.com`; always use the exact displayed value.)*
2. **Bucket 1 — Production DB Backups (`bsf-db-backups-prod`):**
   - Private · Object Lock = **Disabled** · Lifecycle = **Keep only the last version of the file**.
   - **Application Keys → Add a New Application Key:** Name `bsf-prod-db-backups`, **Allow access to `bsf-db-backups-prod` only**, Access = **Read and Write**. Save `keyID` (`BACKUP_S3_ACCESS_KEY`) & `applicationKey` (`BACKUP_S3_SECRET_KEY`).
3. **Bucket 2 — Production Patient & Finance Archives (`bsf-patient-admission-archive-prod`):**
   - Private · Object Lock = **Disabled** · Lifecycle = **Keep only the last version of the file**.
   - **Application Keys → Add a New Application Key:** Name `bsf-prod-admission-archive`, **Allow access to `bsf-patient-admission-archive-prod` only**, Access = **Read and Write**. Save `keyID` (`ADMISSION_ARCHIVE_S3_ACCESS_KEY`) & `applicationKey` (`ADMISSION_ARCHIVE_S3_SECRET_KEY`).
4. Generate **two fresh, separate** 64-char hex keys (§3.2): **`BACKUP_ENCRYPTION_KEY`** (#4) and **`ADMISSION_ARCHIVE_ENCRYPTION_KEY`** (#5). **Save offline escrow copies of both outside GitHub and outside the VPS!** *(Without them, encrypted files cannot be decrypted.)*
   > **`[x]` Completed `2026-12-29`:** New dedicated Backblaze B2 account created in **EU Central (`eu-central-003`, Amsterdam)** — exact S3 endpoint **`https://s3.eu-central-003.backblazeb2.com`** (verified on bucket card). Buckets created: **`bsf-db-backups-prod`** (Private, `SSE-B2` default encryption enabled, Object Lock **Disabled**, Lifecycle **Keep only the last version of the file**) + **`bsf-patient-admission-archive-prod`** (same settings). Separate bucket-scoped Read & Write App Keys created (`bsf-prod-db-backups`, `bsf-prod-admission-archive`) and stored privately alongside two fresh, separate 64-char hex encryption keys (`BACKUP_ENCRYPTION_KEY` #4 & `ADMISSION_ARCHIVE_ENCRYPTION_KEY` #5) with offline escrow. Verified from Paris VPS (`191.45.19.210`): **`HTTP=403`** (expected unauthenticated), DNS **`1.228 ms`**, TCP **`11.184 ms`**, TLS **`26.796 ms`**, total **`36.909 ms`**.

#### 5.3C Resend Production Domain (`bolpurshantifoundation.in`, Sending Region `eu-west-1`)
1. Sign in to [resend.com](https://resend.com) (Free Tier: `$0`, no card, `3,000/mo`, `100/day`, up to `3` verified domains).
2. **Domains → Add Domain** → enter **`bolpurshantifoundation.in`** (root apex) → choose **Region: `eu-west-1` (Ireland)** *(routes dispatch closer to Paris VPS; note Resend still stores all customer/log data in the United States)*.
3. Keep the displayed **SPF (`MX` + `TXT` on `send.`)** and **DKIM (`TXT`)** records open — you will paste them into **Cloudflare DNS** in **§5.6A** (or click Resend's **Sign in to Cloudflare** button once Cloudflare nameservers are active!).
4. Create a **dedicated Production API Key** (*Sending access*, restricted to `bolpurshantifoundation.in`) → save as `RESEND_API_KEY`. *(Note: Resend hides domain restriction until the domain is verified in §5.6A — create with `All domains` first so §5.4 can boot, then optionally tighten to `bolpurshantifoundation.in` right after §5.6A verification.)*
5. **Sender & Reply-To rule (no mailbox on `@bolpurshantifoundation.in`):**
   - `MAIL_FROM=Bolpur Shanti Foundation <notifications@bolpurshantifoundation.in>` *(never `@gmail.com`)*
   - `MAIL_REPLY_TO=<your_monitored_gmail_or_inbox>` *(ensures guardian replies reach a real inbox!)*
   - `ADMIN_NOTIFICATION_EMAIL=<your_monitored_admin_inbox>`
   > **`[x]` Completed `2026-12-29`:** Root apex **`bolpurshantifoundation.in`** added in Resend (**`eu-west-1` Ireland** sending region; Custom Return-Path default `send`; click tracking **OFF**; open tracking **OFF**; DNS verified in **§5.6A**). Dedicated Production API key `bsf-prod-email` (`Sending access`, initially `All domains` — **restricted in place to `bolpurshantifoundation.in` in §5.6A**) created and saved privately; `MAIL_FROM` (`Bolpur Shanti Foundation <notifications@bolpurshantifoundation.in>`), `MAIL_REPLY_TO`, and `ADMIN_NOTIFICATION_EMAIL` saved privately.

#### 5.3D GitHub `production` Environment & Repository Secret Cutover
> **Timing tip:** Complete this right before running Production go-live verification (§5.7) — while Phase 1 is still active on Pre-Prod, keep `BSF_ACTIVE_TARGET_ENVIRONMENT=preprod` until cutover day!

1. **GitHub → Settings → Environments → New environment → `production`:**
   - **Database & Storage Secrets:** `BSF_DATABASE_URL` (`eu-west-3` `:5432`), `BSF_SUPABASE_S3_ENDPOINT` (`https://<PROD_REF>.storage.supabase.co/storage/v1/s3`), `BSF_SUPABASE_S3_REGION=eu-west-3`, `BSF_SUPABASE_S3_ACCESS_KEY_ID`, `BSF_SUPABASE_S3_SECRET_ACCESS_KEY`, `BSF_SUPABASE_INVOICE_BUCKET=bsf-prod-invoices`, `BSF_SUPABASE_MEDIA_BUCKET=bsf-prod-media`.
   - **Email Secrets:** `BSF_EMAIL_PROVIDER=resend`, `BSF_RESEND_API_KEY` (Prod key), `BSF_MAIL_FROM=Bolpur Shanti Foundation <notifications@bolpurshantifoundation.in>` *(must be saved as an **Environment Secret**)*, `BSF_MAIL_REPLY_TO=<monitored_inbox>`.
   - **DB Backup & Restore Drill Secrets** *(isolated in `production` env — never overwrite `preprod`!)*: `BACKUP_DATABASE_URL` (`eu-west-3` `:5432`), `BACKUP_ENCRYPTION_KEY` (Prod #4), `BACKUP_S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com`, `BACKUP_S3_REGION=eu-central-003`, `BACKUP_S3_BUCKET=bsf-db-backups-prod`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`.
   - **Admission & Finance Archive B2 Secrets (all 6 mandatory in Production — zero fallback!):** `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (Prod #5), `ADMISSION_ARCHIVE_S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com`, `ADMISSION_ARCHIVE_S3_REGION=eu-central-003`, `ADMISSION_ARCHIVE_S3_BUCKET=bsf-patient-admission-archive-prod`, `ADMISSION_ARCHIVE_S3_ACCESS_KEY`, `ADMISSION_ARCHIVE_S3_SECRET_KEY`.
   - **Environment Variables:** `BACKUP_KEY_PREFIX=backups/postgres`, `BACKUP_RETENTION_DAYS=5`, `BACKUP_RETENTION_WEEKS=0`, `BACKUP_RETENTION_MONTHS=1`, `RESEND_DAILY_SEND_LIMIT=90`, `DATABASE_STORAGE_LIMIT_MB=500`, `OBJECT_STORAGE_LIMIT_MB=1000`, `STORAGE_MONITOR_COOLDOWN_HOURS=24`, `INVOICE_RETENTION_DRY_RUN=true` *(set `false` once ready for live scheduled 3-month PDF purges — scheduled runs delete live PDFs by default!)*, `FINANCE_B2_ARCHIVE_RETENTION_MONTHS=24` *(use `72`/`84` for 6–7 yr statutory accounting retention)*, `FINANCE_CLEANUP_DRY_RUN=true` *(set `false` only after confirming dry-run counts!)*, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=false`. Optional: `DIRECT_URL`, `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` (`:5432` only), `ADMISSION_ARCHIVE_MAX_OBJECT_BYTES=67108864`, `FINANCE_ARCHIVE_MAX_OBJECT_BYTES=67108864`.
2. **At Cutover Day — Switch Repository-level Secrets & Variables** (*Settings → Secrets and variables → Actions*):
   - Variable `BSF_ACTIVE_TARGET_ENVIRONMENT` → **`production`** *(routes scheduled crons including `db-backup.yml` & `db-restore-drill.yml` to the `production` Environment! Note: manual `workflow_dispatch` dropdowns default to `preprod` — always pick `production` explicitly!)*
   - Secret `BACKEND_HEALTH_URL` → **`https://admin.bolpurshantifoundation.in/api/v1/health`**
   > **`[x]` Completed `2026-12-29` (Environment Setup; repo cutover deferred to §5.7):** GitHub **`production`** Environment created with all protection rules OFF/default (so scheduled crons run unattended), **`24` Environment secrets** populated (`7` DB/Storage `eu-west-3` + `4` Email `eu-west-1` + `7` DB Backup `bsf-db-backups-prod` + `6` Archive B2 `bsf-patient-admission-archive-prod`), and **`12` Environment variables** configured (`BACKUP_KEY_PREFIX`, retention `5/0/1`, `RESEND_DAILY_SEND_LIMIT=90`, limits `500/1000 MB`, cooldown `24h`, `INVOICE_RETENTION_DRY_RUN=true`, `FINANCE_CLEANUP_DRY_RUN=true`, `FINANCE_B2_ARCHIVE_RETENTION_MONTHS=84` *(7-yr statutory accounting retention; confirmed `2026-12-29`)*, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=false`). Optional `DIRECT_URL` / `ADMISSION_ARCHIVE_LOCK_DATABASE_URL` skipped. Repo-level `BSF_ACTIVE_TARGET_ENVIRONMENT` remains **`preprod`** and `BACKEND_HEALTH_URL` remains untouched until **§5.7** cutover day. All deferred §5.3D items tracked in §5.7.

---

### 5.4 Clone Repository, Configure `.env` Files & Build Sequentially

Logged in as `deploy` on the Paris VPS:

1. **Clone:**
   ```bash
   sudo mkdir -p /var/www/bsf-website
   sudo chown -R deploy:deploy /var/www/bsf-website
   git clone https://github.com/SayokChoudhury/BSF_Website.git /var/www/bsf-website
   cd /var/www/bsf-website
   ```
2. **Create `apps/backend/.env`:**
   ```bash
   cp apps/backend/.env.example apps/backend/.env
   nano apps/backend/.env
   ```
   Fill **fresh Production values** (never copy Pre-Prod secrets!):
   ```env
   NODE_ENV=production
   PORT=4000
   APP_URL=https://admin.bolpurshantifoundation.in
   FRONTEND_ORIGIN=https://bolpurshantifoundation.in
   BSF_ACTIVE_TARGET_ENVIRONMENT=production

   DATABASE_URL=postgresql://postgres.<PROD_REF>:<URL_ENCODED_PASS>@<EXACT_EU_WEST_3_POOLER_HOST>:5432/postgres?sslmode=require&uselibpqcompat=true
   DIRECT_URL=
   ADMISSION_ARCHIVE_LOCK_DATABASE_URL=

   SESSION_SECRET=<fresh-64-hex-1>
   PREVIEW_SECRET=<fresh-64-hex-2>
   REVALIDATE_WEBHOOK_URL=http://127.0.0.1:3000/api/revalidate
   REVALIDATE_SECRET=<fresh-64-hex-3>

   STORAGE_ENDPOINT=https://<PROD_REF>.storage.supabase.co/storage/v1/s3
   STORAGE_REGION=eu-west-3
   STORAGE_BUCKET=bsf-prod-media
   STORAGE_INVOICE_BUCKET=bsf-prod-invoices
   STORAGE_INVOICE_PRESIGN_TTL_SECONDS=180
   STORAGE_ACCESS_KEY=<prod-s3-key-id>
   STORAGE_SECRET_KEY=<prod-s3-secret>
   STORAGE_PUBLIC_BASE_URL=https://<PROD_REF>.supabase.co/storage/v1/object/public/bsf-prod-media

   MAIL_PROVIDER=resend
   RESEND_API_KEY=<prod-resend-api-key>
   RESEND_DAILY_SEND_LIMIT=90
   RESEND_WEBHOOK_SECRET=
   MAIL_FROM=Bolpur Shanti Foundation <notifications@bolpurshantifoundation.in>
   ADMIN_NOTIFICATION_EMAIL=<monitored-admin-inbox@gmail.com>
   MAIL_REPLY_TO=<monitored-reply-inbox@gmail.com>

   INITIAL_SUPER_ADMIN_EMAIL=<initial-super-admin@gmail.com>
   INITIAL_SUPER_ADMIN_PASSWORD=<strong-12+-char-temp-password>

   TRUST_PROXY_HOPS=1
   PG_POOL_MAX=5
   SHARP_MEMORY_CACHE_MB=50
   SHARP_CONCURRENCY=1
   DB_KEEPALIVE_INTERVAL_MINUTES=0

   # Dedicated EU Central B2 keys — Production enforces ZERO fallback to BACKUP_* or STORAGE_*!
   ADMISSION_ARCHIVE_ENCRYPTION_KEY=<fresh-64-hex-5>
   # Optional decrypt-only previous key(s) for zero-downtime BSFARC01 key rotation (leave blank otherwise)
   ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS=
   ADMISSION_ARCHIVE_S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com
   ADMISSION_ARCHIVE_S3_REGION=eu-central-003
   ADMISSION_ARCHIVE_S3_BUCKET=bsf-patient-admission-archive-prod
   ADMISSION_ARCHIVE_S3_ACCESS_KEY=<b2-archive-key-id>
   ADMISSION_ARCHIVE_S3_SECRET_KEY=<b2-archive-app-key>
   ADMISSION_ARCHIVE_MAX_OBJECT_BYTES=67108864
   FINANCE_ARCHIVE_MAX_OBJECT_BYTES=67108864

   GITHUB_ACTIONS_DISPATCH_TOKEN=<fine-grained-pat>
   GITHUB_REPOSITORY_OWNER=SayokChoudhury
   GITHUB_REPOSITORY_NAME=BSF_Website
   GITHUB_WORKFLOW_REF=master
   GITHUB_TARGET_ENVIRONMENT=production
   GITHUB_STATEMENT_WORKFLOW_FILE=financial-statement-worker.yml
   GITHUB_EMAIL_WORKFLOW_FILE=financial-email-worker.yml
   ```
   Lock permissions:
   ```bash
   chmod 600 /var/www/bsf-website/apps/backend/.env
   ```
   > **Important `ecosystem.config.cjs` Precedence Note:** `ecosystem.config.cjs` sets `NODE_ENV`, `PORT`, `HOST`, `TRUST_PROXY_HOPS`, `PG_POOL_MAX`, `SHARP_MEMORY_CACHE_MB=50`, and `SHARP_CONCURRENCY=1` directly in `process.env`. Because `process.loadEnvFile` does **not** override already-set `process.env` keys, if you ever change those 7 values later, edit [`ecosystem.config.cjs`](file:///d:/BSF%20Website/ecosystem.config.cjs) (not only `.env`) and run `pm2 reload ecosystem.config.cjs --update-env`.
   >
   > **Prisma Connection Note:** Always run Prisma commands from inside `apps/backend`. Per [`prisma.config.ts`](file:///d:/BSF%20Website/apps/backend/prisma.config.ts), leaving `DIRECT_URL` blank automatically uses `DATABASE_URL` (`:5432` Session Pooler).
3. **Create `apps/frontend/.env.local`:**
   ```bash
   cp apps/frontend/.env.example apps/frontend/.env.local
   nano apps/frontend/.env.local
   ```
   ```env
   NODE_ENV=production
   PORT=3000
   NEXT_PUBLIC_SITE_URL=https://bolpurshantifoundation.in
   NEXT_PUBLIC_API_URL=https://admin.bolpurshantifoundation.in
   API_BASE_URL=http://127.0.0.1:4000
   REVALIDATE_SECRET=<exact-match-fresh-64-hex-3>
   PREVIEW_SECRET=<exact-match-fresh-64-hex-2>
   # Recommended in production so next.config.ts remotePatterns & /api/favicon lock to exact storage origin
   STORAGE_PUBLIC_BASE_URL=https://<PROD_REF>.supabase.co/storage/v1/object/public/bsf-prod-media
   NEXT_IMAGE_UNOPTIMIZED=true
   ```
   Lock permissions:
   ```bash
   chmod 600 /var/www/bsf-website/apps/frontend/.env.local
   ```
4. **Build Backend First, Migrate & Seed ONCE, Then Build Frontend (Sequential on `1 vCPU`!):**
   ```bash
   cd /var/www/bsf-website/apps/backend
   npm ci --no-audit --no-fund
   npm --prefix admin-ui ci --no-audit --no-fund
   npx --no-install prisma generate
   NODE_OPTIONS="--max-old-space-size=1024" npm run build
   npx --no-install prisma migrate deploy
   npx --no-install prisma db seed

   cd /var/www/bsf-website/apps/frontend
   npm ci --no-audit --no-fund
   NODE_OPTIONS="--max-old-space-size=1024" npm run build
   ```
   *(Run `prisma db seed` **ONLY once** on initial database setup!)*
   > **`[x]` Completed `2026-12-29`:** Cloned `https://github.com/SayokChoudhury/BSF_Website.git` (`master` @ `104e36c`, public HTTPS — no Deploy Key needed) into `/var/www/bsf-website` (`deploy:deploy`). Created & verified **`apps/backend/.env`** (`49` keys, `chmod 600`, `2,518 B`, SHA-256 verified before trailing LF, local `%TEMP%\bsf-prod-backend.env` deleted) and **`apps/frontend/.env.local`** (`8` keys, `chmod 600`, `371 B`, `PREVIEW_SECRET` & `REVALIDATE_SECRET` matched byte-for-byte internally on VPS). Both **`ADMIN_NOTIFICATION_EMAIL`** and **`MAIL_REPLY_TO`** set to `bolpurshantifoundation@gmail.com` (**`BSF_MAIL_REPLY_TO`** updated in GitHub `production` env to match). Dedicated PAT `bsf-prod-vps-dispatch` (`SayokChoudhury/BSF_Website`, `Actions: Read and write`, no expiration) configured. Sequential builds passed on `1 vCPU`: backend (`npm ci` `558` pkgs, `admin-ui` `92` pkgs, `prisma generate` `7.10.1`, NestJS + `admin-ui` `1.03s`, Zod `env.schema.js` OK, `AdmissionArchiveStorageService` OK, `argon2` + `sharp` `libvips 8.18.8` OK), **all 4 migrations applied** + **one-time `prisma db seed` clean** (`Database schema is up to date!`), frontend (`npm ci` `707` pkgs, Next.js `16.4.6` Turbopack build, `BUILD_ID=5uqelRQhTXjnxPd6fLunA`, `5m/15m` cache). Resources after build: `3.3 GiB` RAM free, `42G` disk free (`13%`). *(Note: `prisma generate` on Linux added 4 trailing spaces on 2 blank lines of `apps/backend/src/generated/prisma/internal/prismaNamespace.ts` — harmless whitespace-only diff.)*

---

### 5.5 Start PM2 & Tune Nginx `1.24.0`

1. **Start both apps via [`ecosystem.config.cjs`](file:///d:/BSF%20Website/ecosystem.config.cjs) (single fork instance per app):**
   ```bash
   cd /var/www/bsf-website
   pm2 start ecosystem.config.cjs
   pm2 install pm2-logrotate
   pm2 set pm2-logrotate:max_size 10M
   pm2 set pm2-logrotate:retain 7
   pm2 set pm2-logrotate:compress true
   pm2 save
   pm2 startup
   ```
   Copy & execute the `sudo env ...` command printed by `pm2 startup`. Verify locally:
   ```bash
   curl -s http://127.0.0.1:4000/api/v1/health
   curl -I http://127.0.0.1:3000
   pm2 status
   free -h
   ```
   Confirm both apps show **`online`** and `/api/v1/health` returns `"db":"up"`.
2. **Tune `/etc/nginx/nginx.conf` for 1 vCPU & Compression:**
   ```bash
   sudo sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf
   ```
   Inside the `http { ... }` block of `sudo nano /etc/nginx/nginx.conf`, ensure these lines are uncommented/present *(do **not** include `font/woff2` — `.woff2` is already Brotli-compressed, so gzipping it wastes `1 vCPU`!)*:
   ```nginx
   gzip on;
   gzip_vary on;
   gzip_proxied any;
   gzip_comp_level 5;
   gzip_min_length 256;
   gzip_types text/plain text/css text/xml application/json application/javascript application/xml+rss image/svg+xml;
   ```
3. **Create Initial HTTP Nginx Site Config (Separating Public Website vs. Admin Portal):**
   *(In §5.6B we add the Cloudflare Origin CA HTTPS block for Public Website; in §5.6C Certbot automatically adds Let's Encrypt HTTPS for `admin.*`!)*
   ```bash
   sudo nano /etc/nginx/sites-available/bsf-website
   ```
   ```nginx
   # Upstream keepalive pools reduce TCP setup overhead on loopback calls
   upstream bsf_frontend_upstream {
       server 127.0.0.1:3000;
       keepalive 16;
   }

   upstream bsf_backend_upstream {
       server 127.0.0.1:4000;
       keepalive 16;
   }

   # Public Website HTTP (Cloudflare Origin CA HTTPS block added in §5.6B)
   server {
       listen 80;
       server_name bolpurshantifoundation.in www.bolpurshantifoundation.in;
       server_tokens off;
       return 301 https://bolpurshantifoundation.in$request_uri;
   }

   # Admin Portal + API HTTP (Let's Encrypt Certbot upgrades this to HTTPS in §5.6C)
   server {
       listen 80;
       server_name admin.bolpurshantifoundation.in;
       server_tokens off;

       client_max_body_size 10m;
       add_header X-Robots-Tag "noindex, nofollow" always;

       location / {
           proxy_pass http://bsf_backend_upstream;
           proxy_http_version 1.1;
           proxy_set_header Connection "";
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_read_timeout 180s;
           proxy_send_timeout 180s;
       }
   }
   ```
   Enable and test:
   ```bash
   sudo ln -sf /etc/nginx/sites-available/bsf-website /etc/nginx/sites-enabled/bsf-website
   sudo rm -f /etc/nginx/sites-enabled/default
   sudo nginx -t && sudo systemctl reload nginx
   ```
   > **`[x]` Completed `2026-12-29`:** PM2 started `bsf-backend` (id `0`, fork, `204.4 MB`, `0` restarts) and `bsf-frontend` (id `1`, fork, `136.3 MB`, `0` restarts) from `ecosystem.config.cjs`, installed `pm2-logrotate` `3.0.1` (`max_size=10M`, `retain=7`, `compress=true`), saved `/home/deploy/.pm2/dump.pm2`, and enabled `/etc/systemd/system/pm2-deploy.service` (`enabled`; `inactive` until next reboot since PM2 daemon was already running). Backed up `/etc/nginx/nginx.conf.bak`, tuned `/etc/nginx/nginx.conf` (`worker_processes 1;`, `gzip_vary on;`, `gzip_proxied any;`, `gzip_comp_level 5;`, `gzip_min_length 256;`, `gzip_types` incl. `text/javascript` & `image/svg+xml`, excl. `font/woff2`), installed `/etc/nginx/sites-available/bsf-website`, enabled symlink, removed `default`, and reloaded Nginx `1.24.0` (`1` `www-data` worker confirmed). Verified: loopback `127.0.0.1:4000/api/v1/health` `200` (`"db":"up"`), `/api/docs` `404`, `127.0.0.1:3000` `200` (`x-nextjs-stale-time: 60`); Nginx `Host:` probes returned `301` → `https://bolpurshantifoundation.in/test?a=1` (apex) & `/` (`www`, `server_tokens off`), `admin.*` `/api/v1/health` `200` (`X-Robots-Tag: noindex, nofollow`, `"db":"up"`), `/api/docs` `404`, `/admin/login` `200`. Resources: `730 MiB` RAM used / `3.1 GiB` available, empty PM2 error logs. *(Optional defense-in-depth & CSP notes tracked in §5.7 Deferred Tracker.)*

---

### 5.6 Granular DNS & SSL Cutover (Public Website vs. Admin Portal Separated)

#### 5.6A — Cloudflare Nameserver Switch & Exact DNS Record Table

1. **Enter DNS records inside Cloudflare FIRST** (before switching nameservers at Hostinger, so cutover is seamless!). Open **Cloudflare → `bolpurshantifoundation.in` → DNS → Records** and add:

   | Type | Name | Content / Value | Proxy Status | Notes |
   | :--- | :--- | :--- | :--- | :--- |
   | **`A`** | `@` | `<VPS_PUBLIC_IP>` | **Proxied (Orange cloud)** | Public Website canonical apex (`https://bolpurshantifoundation.in`) |
   | **`A`** | `www` | `<VPS_PUBLIC_IP>` | **Proxied (Orange cloud)** | Redirects `301` → apex |
   | **`A`** | `admin` | `<VPS_PUBLIC_IP>` | **DNS only (Grey cloud)** | **Admin Portal + API** — bypasses Cloudflare (`0` patient data through CF, `0` `Error 524` risk, real visitor IPs preserved) |
   | **`TXT` / `MX` / `CNAME`** | Exact host labels from **Resend §5.3C** | Exact values from Resend **Domains → `bolpurshantifoundation.in`** | **DNS only (Grey cloud)** *(for any `CNAME`)* | DKIM (`resend._domainkey`) + Resend Forge `CNAME`s (`rsend`, `send`) *(or legacy SES `MX` + `TXT` on `send.`)*. *(Or click Resend's **Sign in to Cloudflare** button for 1-click setup!)* |
   | **`TXT`** | `_dmarc` | `v=DMARC1; p=none` | N/A | Monitoring policy. Do **not** add an external `rua=mailto:...` Gmail address (ignored without `_report._dmarc` authorization). |

   * Keep DNS **IPv4-only** (`A` records — remove any stale `AAAA` records for `@`, `www`, `admin` unless IPv6 listeners are added and tested in Nginx).
   * If any `CAA` record exists, confirm it permits `letsencrypt.org` (for `admin.*`).
2. **Switch Nameservers at Hostinger:**
   - Copy the **2 assigned Cloudflare nameservers** shown in Cloudflare (**DNS → Records** / **Overview**).
   - Open **Hostinger hPanel → Domains → Domain portfolio → `bolpurshantifoundation.in` → Manage → DNS / Nameservers → Change nameservers** → choose *Use custom nameservers* → paste both Cloudflare nameservers → save.
   - Wait until Cloudflare shows status **Active** (typically 15 min – 24 h). Verify in Windows PowerShell:
     ```powershell
     nslookup bolpurshantifoundation.in 1.1.1.1
     nslookup www.bolpurshantifoundation.in 1.1.1.1
     nslookup admin.bolpurshantifoundation.in 1.1.1.1
     ```
     * `@` and `www` will resolve to **Cloudflare IPs** (expected — Orange-cloud!).
     * `admin` **must** resolve to **`<VPS_PUBLIC_IP>`** directly (expected — Grey-cloud!).
3. Return to **Resend → Domains → `bolpurshantifoundation.in` → Verify DNS Records** and wait until SPF + DKIM show **Verified** (green).
   - *(Follow-up — tighten `RESEND_API_KEY`)* Once **Verified**, restrict **`bsf-prod-email`** in place via the Resend Dashboard UI (`API Keys → Edit`) from `All domains` to **`bolpurshantifoundation.in`** (or rotate to a new `Sending access` key restricted to `bolpurshantifoundation.in` if editing is unavailable).

   > **`[x]` Completed `2026-12-29`:** Pre-cutover Hostinger MCP read-only audit confirmed 5 default parking/placeholder records only (no `AAAA`, `CAA`, real mailbox `MX`, or verification `TXT`; no DNS snapshots; `is_locked: true`, `.in` contact `verified`, exp. `2027-12-28`). Configured **Cloudflare DNS** (`Auto` TTL) with `A @` & `A www` → `191.45.19.210` (**Proxied / Orange**), `A admin` → `191.45.19.210` (**DNS only / Grey**), `TXT _dmarc` → `v=DMARC1; p=none` (replaced Hostinger `p=reject`), kept apex anti-spoofing `TXT @` → `v=spf1 -all` + null `MX @` → `0 .`, and added **Resend Forge (`eu-west-1`)** records: `TXT resend._domainkey` (DKIM), `CNAME rsend` → `rsend-euw1.forge.rmta.net` (**DNS only / Grey**), and `CNAME send` → `send.forge.rmta.net` (**DNS only / Grey**). Switched nameservers at Hostinger via Hostinger MCP from `aurora.dns-parking.com` / `nebula.dns-parking.com` → **`joel.ns.cloudflare.com`** / **`mimi.ns.cloudflare.com`**. Verified propagation on both **`1.1.1.1`** and **`8.8.8.8`** DoH (`@`/`www` → Cloudflare `104.21.50.92` & `172.67.203.232`, `admin` → `191.45.19.210` with no `AAAA`, direct `http://admin.bolpurshantifoundation.in/api/v1/health` `200 OK` + `X-Robots-Tag: noindex, nofollow`, all Resend Forge & `_dmarc` records exact). Cloudflare Overview **`Active`** (Universal SSL warnings cleared; only expected informational `admin` IP-exposure warning remains), Resend `bolpurshantifoundation.in` **`Verified` (green)**, and **`bsf-prod-email`** restricted **in place** via Resend Dashboard UI (`Sending access` → `bolpurshantifoundation.in`; key value unchanged so no `.env`/GitHub secret edit needed).

---

#### 5.6B — Public Website SSL & Edge Rules (`bolpurshantifoundation.in` & `www` — Orange-Cloud)

> **Why Origin CA instead of Certbot HTTP-01 here:** Plain Certbot HTTP-01 can fail behind Orange-cloud proxies when `Always Use HTTPS` / WAF intercepts `/.well-known/acme-challenge/`. A free **Cloudflare Origin CA certificate** lasts up to **15 years** with zero renewal failures.

1. **Generate Free Origin CA Cert in Cloudflare:**
   - **Cloudflare → SSL/TLS → Origin Server → Create Certificate**.
   - Keep *Generate private key and CSR with Cloudflare* · Key type: RSA (2048) · Hostnames: **`bolpurshantifoundation.in`**, **`*.bolpurshantifoundation.in`** · Validity: **15 years** → click **Create**.
2. **Install Origin Cert on the Paris VPS:**
   ```bash
   sudo mkdir -p /etc/ssl/cloudflare
   sudo nano /etc/ssl/cloudflare/bsf-origin.pem   # Paste "Origin Certificate", save
   sudo nano /etc/ssl/cloudflare/bsf-origin.key   # Paste "Private Key", save
   sudo chmod 644 /etc/ssl/cloudflare/bsf-origin.pem
   sudo chmod 600 /etc/ssl/cloudflare/bsf-origin.key
   ```
3. **Add Public Website HTTPS Server Blocks in `/etc/nginx/sites-available/bsf-website`:**
   *(Notice **`listen 443 ssl http2;`** — required syntax on Ubuntu 24.04 Nginx `1.24.0`. Do **not** use `http2 on;`, which crashes `nginx -t` on `1.24.0`!)*
   ```nginx
   # Redirect www HTTPS -> canonical apex HTTPS
   server {
       listen 443 ssl http2;
       server_name www.bolpurshantifoundation.in;
       server_tokens off;

       ssl_certificate     /etc/ssl/cloudflare/bsf-origin.pem;
       ssl_certificate_key /etc/ssl/cloudflare/bsf-origin.key;
       ssl_protocols       TLSv1.2 TLSv1.3;

       return 301 https://bolpurshantifoundation.in$request_uri;
   }

   # Canonical Public Website HTTPS -> Next.js (127.0.0.1:3000)
   server {
       listen 443 ssl http2;
       server_name bolpurshantifoundation.in;
       server_tokens off;

       ssl_certificate     /etc/ssl/cloudflare/bsf-origin.pem;
       ssl_certificate_key /etc/ssl/cloudflare/bsf-origin.key;
       ssl_protocols       TLSv1.2 TLSv1.3;

       error_page 502 503 504 /maintenance.html;
       location = /maintenance.html {
           root /var/www/bsf-website/apps/frontend/public;
           internal;
       }

       # Immutable hashed Next.js assets (do NOT use `always`, so 404/500 errors are never cached 1 yr!)
       location /_next/static/ {
           proxy_pass http://bsf_frontend_upstream;
           proxy_http_version 1.1;
           proxy_set_header Connection "";
           proxy_set_header Host $host;
           add_header Cache-Control "public, max-age=31536000, immutable";
       }

       location / {
           proxy_pass http://bsf_frontend_upstream;
           proxy_http_version 1.1;
           proxy_set_header Connection "";
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```
   Test and reload Nginx:
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```
4. **Configure Cloudflare SSL & Cache Rules (Exact Settings — Zero Code Churn!):**
   - **SSL/TLS → Overview:** Set encryption mode to **`Full (strict)`**.
   - **SSL/TLS → Edge Certificates:** Turn **Always Use HTTPS = ON**.
   - **Caching → Cache Rules → Create rule** (Rule #1 and Rule #2 below are **mutually exclusive**, so rule order cannot conflict):
     - **Rule #1 — Bypass dynamic HTML & API routes** (keeps Publish & `Website ON/OFF` instant!):
       - *Expression:* `(http.host eq "bolpurshantifoundation.in" and not starts_with(http.request.uri.path, "/_next/static/") and not starts_with(http.request.uri.path, "/images/"))`
       - *Cache eligibility:* **`Bypass cache`**
     - **Rule #2 — Cache static assets at edge:**
       - *Expression:* `(http.host eq "bolpurshantifoundation.in" and (starts_with(http.request.uri.path, "/_next/static/") or starts_with(http.request.uri.path, "/images/")))`
       - *Cache eligibility:* **`Eligible for cache`** · *Edge TTL:* Respect origin headers.
   - **Important React/Next.js compatibility check:** Under **Speed → Settings**, leave **Rocket Loader = OFF** (it can break React 19 hydration!). Cloudflare **Brotli** works safely alongside Nginx gzip. Under **Security → Settings**, keep default DDoS protection ON and avoid aggressive Bot Fight rules that block `/robots.txt`, `/sitemap.xml`, or Googlebot.

   > **`[x]` Completed `2026-12-29`:** Generated free 15-year **Cloudflare Origin CA** RSA-2048 cert (`Dec 29 2026` → `Dec 25 2041`, SAN `bolpurshantifoundation.in` & `*.bolpurshantifoundation.in`, pubkey `SHA2-256` matched `35b93ec2fc750b2fc924cee187fccb2595dfe91106b2c2b098f90e728f2d306b`), installed at `/etc/ssl/cloudflare/bsf-origin.pem` (`644`) & `bsf-origin.key` (`600`, `root:root`). Backed up `/etc/nginx/sites-available/bsf-website.pre-5.6b.bak`, installed updated `/etc/nginx/sites-available/bsf-website` (`2,736 B`, pure LF, `listen 443 ssl http2;`, `TLSv1.2 TLSv1.3`, no `always` on `/_next/static/` `immutable`), verified `maintenance.html` readable by `www-data` (`OK`), reloaded Nginx `1.24.0`, and passed loopback checks (`HTTP/2 301` `www` → apex query preserved, `HTTP/2 200` apex, `HTTP/1.1 200` `admin.*` `X-Robots-Tag: noindex, nofollow`). Configured Cloudflare: **`Full (strict)`** (selected directly), **Always Use HTTPS = ON**, **Cache Rules** #1 (`Bypass dynamic HTML and API`) & #2 (`Cache Next static and images`, `Use cache-control header if present, bypass cache if not`), **Rocket Loader = OFF** (`Speed → Settings`), and **Bot Fight Mode = OFF**. Verified live public HTTPS over normal DNS (routed via Mumbai **`-BOM`**; Free plan Anycast does not guarantee Kolkata `-CCU`): `http://` `301` → `https://`, `https://www` `301` → apex (query preserved), apex HTML `200` **`cf-cache-status: DYNAMIC`** (overrides Next.js `s-maxage=300`), `/_next/static/chunks/3ubhpf1eujdrm.css` `200` `max-age=31536000, immutable` **`HIT`** (`Age: 133`), `/_next/static/does-not-exist.css` `404` `private, no-cache, no-store` **`BYPASS`**, `/images/site-background-default.webp` `200` `max-age=14400` **`REVALIDATED`**, `/robots.txt` & `/sitemap.xml` `200` **`DYNAMIC`**.

---

#### 5.6C — Admin Portal & API SSL (`admin.bolpurshantifoundation.in` — Grey-Cloud DNS-Only)

> **Why separate Let's Encrypt Certbot here:** `admin.bolpurshantifoundation.in` bypasses Cloudflare, so browsers connect straight to Nginx on the Paris VPS. It **must** present a publicly trusted certificate (Let's Encrypt — **not** the Cloudflare Origin CA cert!).

1. **Confirm DNS First, Then Issue Let's Encrypt Cert Strictly for `admin.bolpurshantifoundation.in`:**
   - First confirm `nslookup admin.bolpurshantifoundation.in 1.1.1.1` returns **`<VPS_PUBLIC_IP>`** directly (not a Cloudflare IP — otherwise Certbot HTTP-01 fails).
   - *(Do **not** pass `-d bolpurshantifoundation.in` or `-d www.bolpurshantifoundation.in` to Certbot!)*
   ```bash
   sudo certbot --nginx -d admin.bolpurshantifoundation.in
   ```
2. **Verify HTTP/2 & Auto-Renewal:**
   - Open `sudo nano /etc/nginx/sites-available/bsf-website` and confirm the Certbot-added `admin.bolpurshantifoundation.in` `443` listener reads **`listen 443 ssl http2;`** *(reload if you edit it)*.
   - Confirm auto-renewal succeeds:
     ```bash
     sudo nginx -t && sudo systemctl reload nginx
     sudo certbot renew --dry-run
     ```
3. *(Optional — Resend Delivery/Bounce Webhook)* In **Resend Dashboard → Webhooks → Add Webhook**:
   - URL: **`https://admin.bolpurshantifoundation.in/api/v1/webhooks/email/resend`**
   - Events: `email.sent`, `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed` *(note: Resend Free allows **1** webhook per account)*
   - Copy Signing Secret (`whsec_...`) → paste into `apps/backend/.env` as `RESEND_WEBHOOK_SECRET` → run `pm2 reload bsf-backend --update-env`. *(VPS `.env` only — not used by GitHub Actions workflows.)*

   > **`[x]` Completed `2026-12-29`:** Confirmed `admin.bolpurshantifoundation.in` `A` → `191.45.19.210` on both `1.1.1.1` and `8.8.8.8` DoH (no `AAAA`). Backed up `/etc/nginx/sites-available/bsf-website.pre-5.6c.bak` and issued Let's Encrypt cert strictly for `admin.bolpurshantifoundation.in` (`bolpurshantifoundation@gmail.com`). Updated Certbot's `443` listener (line 89) to **`listen 443 ssl http2;`** (all 3 `443` blocks now `http2;`), preserved `client_max_body_size 10m;` and `add_header X-Robots-Tag "noindex, nofollow" always;`, and uncommented global **`server_tokens off;`** in `/etc/nginx/nginx.conf` (line 21 — covers Certbot's port-`80` redirect across renewals). Verified `nginx -t` OK, `certbot renew --dry-run` **success**, and `certbot.timer` active (next run `Wed 2026-12-30 10:19:40 IST`). Verified live public HTTPS (trusted Let's Encrypt cert, direct Nginx — zero Cloudflare): `http://` `301` → `https://` (`Server: nginx`), `/api/v1/health` `200` (`"db":"up"`, `no-store`, `X-Robots-Tag: noindex, nofollow`), `/api/docs` `404`, `/admin/login` `200` (`Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`), and `/` `200` (`X-Robots-Tag: noindex, nofollow`). **Resend Webhook configured:** replaced the Pre-Prod webhook (Resend Free allows 1 webhook; Pre-Prod email sending stays intact — only Pre-Prod `/admin/finance/delivery-logs` stops auto-transitioning post-send; unknown `email_id`s return `200 matched:false` safely) with `https://admin.bolpurshantifoundation.in/api/v1/webhooks/email/resend` (`email.sent`, `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`), saved the new `whsec_...` as `RESEND_WEBHOOK_SECRET` in VPS `apps/backend/.env` (`chmod 600`), and reloaded `bsf-backend` (`"db":"up"`). Unsigned `POST` probe returned **`401 Unauthorized`** (`"Missing required Svix webhook signature headers."`, `Server: nginx`, `X-Robots-Tag: noindex, nofollow`, `X-RateLimit-Limit: 60`) — proving secret loaded and Svix enforcement active.

---

### 5.7 Post-Cutover Verification, Drills & Go-Live Sign-Off

1. **Immediate Security & Content Setup:**
   - Open `https://admin.bolpurshantifoundation.in/admin/login`, sign in with `INITIAL_SUPER_ADMIN_EMAIL`, and **immediately rotate the password**. Create individual staff accounts (`ADMIN`, `CONTENT_MANAGER`, `ENQUIRY_MANAGER`).
   - Replace `[PLACEHOLDER]` copy (`INF-01`–`INF-05`) and configure **Invoice Signatory (Authority)** (Name, Designation, Signature) under `/admin/settings` → **Identity & Logo**. Also review **Bolpur Contact & Map**, **Social Links**, and **SEO Defaults** tabs before proceeding to **§5.8** (Google indexing).
2. **Cutover Smoke Test Checklist:**
   - [x] `https://bolpurshantifoundation.in` shows valid SSL padlock (`www` returns `301` → apex); DevTools Network shows `cf-cache-status: HIT` on repeat `/_next/static/*` requests and `DYNAMIC` (uncached) on HTML. *(Verified `2026-12-30` via curl: `HTTP/2 301` `www` → apex, apex `HTTP/2 200` `cf-cache-status: DYNAMIC`, `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`.)*
   - [x] `https://admin.bolpurshantifoundation.in/api/v1/health` returns `200 OK` (`"db":"up"`); `/api/docs` returns `404`. *(Verified `2026-12-29` in §5.6C.)*
   - [x] `https://admin.bolpurshantifoundation.in/admin/login` **HTTPS (`443`)** response headers include `X-Robots-Tag: noindex, nofollow` (verify Certbot preserved it in §5.6C). *(Verified `2026-12-29` in §5.6C.)*
   - [ ] All 12+ public routes, `/sitemap.xml`, and `/robots.txt` load cleanly with zero CORS/console errors.
   - [ ] Submit 1 test enquiry on `/enquire` → `BSF-...` code displays, alert email arrives in `ADMIN_NOTIFICATION_EMAIL`, **Reply** targets `MAIL_REPLY_TO`, triage & close test enquiry.
   - [ ] Test password-reset email delivery to an **external** Gmail/Yahoo/Rediffmail/Hotmail inbox.
   - [ ] Publish a test notice → public site refreshes within seconds via loopback `127.0.0.1:3000/api/revalidate` → unpublish/remove.
   - [ ] Verify `/admin/dashboard` (3-query consolidation), `/admin/login` lazy chunks + self-hosted fonts (`0` requests to `fonts.googleapis.com`), and `Cache-Control: immutable` on `/admin/assets/*`.
   - [ ] Verify **`Website ON / OFF`** (`site_availability`) as `SUPER_ADMIN` (`OFF` shows Maintenance screen immediately + `POST /api/v1/enquiries` returns `503` + `/admin` & `/api/v1/health` remain online + non-`SUPER_ADMIN` gets `403`); turn back **ON**.
3. **Database Migrations & Read-Only Audit:**
   - [x] Confirm all **5 committed migrations** are applied (`npx --no-install prisma migrate status`): *(Verified `2026-12-30` on `f2ab6f7`: `5 migrations found — Database schema is up to date!`; live `pg_indexes` confirmed `idx_audit_logs_auth_failures_created_id_desc`.)*
     - `20261230000000_init_squashed_schema` *(already includes `webhook_events`!)*
     - `20261231000000_episode_finance_link_and_patient_id_hardening`
     - `20261231100000_episode_lifecycle_and_patient_id_hardening`
     - `20261231120000_media_asset_focus_controls`
     - `20261231150000_audit_logs_auth_failure_idx` *(additive partial index for `POST-M9`)*
   - [x] All `34` RBAC permissions verified; `apps/backend/prisma/pre-deploy-audit.sql` returns `0` anomalies on queries 1–5. *(Verified `2026-12-30`: `34` permissions, `0 rows` on queries 1–5, `0` legacy null-episode tx/statements, `0` stranded `PROCESSING` email jobs.)*
4. **Backup, Archive, Advisory Lock & Scheduler Drills (`production`):**
   - [ ] Confirm Repository Variable `BSF_ACTIVE_TARGET_ENVIRONMENT=production`, `BACKEND_HEALTH_URL` points to `https://admin.bolpurshantifoundation.in/api/v1/health`, and `BACKUP_*` secrets live inside **Environment `production`** (`eu-west-3` + `eu-central-003`).
   - [x] Trigger `db-keepalive.yml`, `db-backup.yml` (`target_environment=production` → `bsf-db-backups-prod`), `db-restore-drill.yml` (`target_environment=production`), and `archive-recovery-drill.yml` (all green with `ALLOW_UNCONFIGURED_WORKFLOW_SKIP=false`). *(Verified `2026-12-30`: runs `52690223417`, `52690228675`, `52690796558`, `52690233279` all `success`.)*
   - [x] Trigger `storage-usage-monitor.yml`, `invoice-retention-purge.yml` (`dry_run=true`), `admission-archive-reconcile.yml` (`dry_run=true`), and `finance-retention-cleanup.yml` (`dry_run=true`) with `target_environment=production`. *(Verified `2026-12-30`: runs `52690238308`, `52690243048`, `52690247761`, `52690254672` all `success`.)*
   - [ ] Confirm Production archive B2 key supports `ListObjectVersions`, `PutObject`, `GetObject`, `HeadObject`, and versioned `DeleteObject`. Run synthetic Archive → Restore proof on `bsf-patient-admission-archive-prod` (EU Central): verify `0` versions & `0` delete markers remain post-restore (**Show Hidden / Versions** enabled in B2); verify `GET /api/v1/admin/admissions/archives/lock-status` (`{ locked: false }` when idle) and two-tab HTTP `409` countdown modal while locked; verify `patientId` rename guard (`409` when archived), Admissions/Finance search DB suggestions, and Resend webhook replay deduplication (`webhook_events`).
   - [ ] Run manual `financial-statement-scheduler.yml` → `financial-email-scheduler.yml` (§6.3), then remove synthetic test batch/campaign/patient.
   - [ ] Confirm **offline key escrow** for Production `BACKUP_ENCRYPTION_KEY` (#4) and `ADMISSION_ARCHIVE_ENCRYPTION_KEY` (#5).
   - [ ] Tag initial release: `git tag -a v1.0.0 -m "Initial production release" && git push origin v1.0.0`.
   - [ ] **Known Go-Live Privacy & Storage Gate:** Review [`production-region-topology.md`](production-region-topology.md#4-known-free-tier-operational-risks--go-live-gates) — complete Indian legal/DPDP review and implement an independent encrypted backup of Supabase Storage **file bytes** (`bsf-prod-media` + `bsf-prod-invoices`) before long-term reliance on live patient photos/PDFs.

#### Deferred & Revisit-Later Tracker (Consolidated From §5.1–§5.6)

- [x] **§5.6A — Cloudflare DNS & NS Switch *(done `2026-12-29`)*:** Entered `@`, `www`, `admin`, Resend Forge (`resend._domainkey`, `rsend`, `send`), `_dmarc` (`p=none`), and kept apex `TXT @` / null `MX @`; switched Hostinger NS to `joel.ns.cloudflare.com` / `mimi.ns.cloudflare.com`; verified on `1.1.1.1` & `8.8.8.8`; Cloudflare **`Active`**.
- [x] **§5.6A — Resend Domain Verification *(done `2026-12-29`)*:** `bolpurshantifoundation.in` (`eu-west-1`, Resend Forge) shows **`Verified` (green)** in Resend.
- [x] **§5.6A — Resend API Key Restriction *(done `2026-12-29`)*:** Edited **`bsf-prod-email`** in place via Resend Dashboard UI from `All domains` to **`Sending access` → `bolpurshantifoundation.in`** (key value unchanged; no VPS `.env` or GitHub `production` update needed — live send verified in §5.7).
- [x] **§5.6C — Resend Webhook *(done `2026-12-29`)*:** Replaced Pre-Prod webhook (Resend Free 1-webhook slot) with `https://admin.bolpurshantifoundation.in/api/v1/webhooks/email/resend` (`email.sent`, `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`); `RESEND_WEBHOOK_SECRET` set in VPS `apps/backend/.env` (`chmod 600`); unsigned `POST` returns `401` Svix signature error; idle `RESEND_WEBHOOK_SECRET` removed from Railway Pre-Prod (`2026-12-29`).
- [x] **§5.3A / §5.4 Reminder *(done for VPS `.env` `2026-12-29`)*:** Rotated `bsf-prod` DB password (URL-encoded) and `&uselibpqcompat=true` are active in VPS `apps/backend/.env` and verified via `prisma migrate deploy` / `db seed`. *(Keep `&uselibpqcompat=true` in GitHub Secrets; omit only for manual Ubuntu 24.04 `psql`.)*
- [ ] **§5.4 / Annual Rotation — `GITHUB_ACTIONS_DISPATCH_TOKEN`:** Dedicated PAT `bsf-prod-vps-dispatch` (`SayokChoudhury/BSF_Website`, `Actions: Read and write`) was created with **no expiration** — rotate manually once a year (or immediately on suspected exposure).
- [ ] **§6.1 Note — `prismaNamespace.ts` whitespace diff:** Linux `prisma generate` leaves 4 trailing spaces on 2 blank lines of `apps/backend/src/generated/prisma/internal/prismaNamespace.ts`. If `git pull` ever warns on it, run `git checkout -- apps/backend/src/generated/prisma/internal/prismaNamespace.ts` before pulling.
- [x] **§5.7 — Repo-Level Cutover (`BSF_ACTIVE_TARGET_ENVIRONMENT` *(done `2026-12-29`)*):** Switched repository-level Variable `BSF_ACTIVE_TARGET_ENVIRONMENT` from `preprod` → **`production`** so scheduled crons (backups, restore drills, storage monitor, financial schedulers, retention jobs, archive reconcile) target `production`. *(Remember: manual `workflow_dispatch` dropdowns still default to `preprod`!)*
- [x] **§5.7 — Repo-Level Keepalive URL (`BACKEND_HEALTH_URL` *(done `2026-12-29`)*):** Updated repository-level Secret `BACKEND_HEALTH_URL` → `https://admin.bolpurshantifoundation.in/api/v1/health` and configured external `cron-job.org` keepalive for Pre-Prod (`https://bsf-api-preprod.up.railway.app/api/v1/health`). *(Confirm green `db-keepalive.yml` run in §5.7.4 drills.)*
- [x] **§5.7 / Post-Cutover — Dry-Run Flips (`production` vars *(done `2026-12-30`)*):** Owner confirmed both `INVOICE_RETENTION_DRY_RUN` and `FINANCE_CLEANUP_DRY_RUN` are set to **`false`** in GitHub `production` Environment variables (live scheduled 3-month PDF purges and retention cleanup enabled).
- [x] **Post-Cutover — Statutory Retention Review (`production` var *(done `2026-12-29`)*):** Confirmed `FINANCE_B2_ARCHIVE_RETENTION_MONTHS` is set to **`84`** (7 years) in GitHub `production` Environment variables.
- [ ] **Post-Launch Security (§5.1 deferred):** Enable **2FA** on **Hostinger** and **Cloudflare**, and save recovery codes offline.
- [x] **Optional Defense-in-Depth (§5.5 note *(done `2026-12-29`, commit `617b43d`)*):** Added optional `HOST` in `env.schema.ts`/`main.ts` (blank on Railway Pre-Prod so default binding is unchanged) and pinned `HOST: '127.0.0.1'` in `ecosystem.config.cjs`. Rebuilt & restarted `bsf-backend` on VPS (`ss -tlnp`: strictly `127.0.0.1:4000`, `bsf-frontend` untouched on `127.0.0.1:3000`; public `/` & `admin.*` verified `200`). *(Still verify `pm2-deploy.service` once after first planned reboot.)*
- [x] **Optional Cleanup (§5.5 note *(done `2026-12-29`, commit `617b43d`)*):** Removed unused `https://fonts.googleapis.com` (`styleSrc`) and `https://fonts.gstatic.com` (`fontSrc`) from `helmet` CSP in `apps/backend/src/main.ts`. Verified live CSP header on both Railway Pre-Prod and Production (`admin.bolpurshantifoundation.in/admin/login`) — `font-src 'self' data:`, `style-src 'self' 'unsafe-inline'`, self-hosted `.woff2` returns `200 font/woff2`.
- [ ] **§5.8 — Post-Launch Google Search Console, SEO & Local Visibility:** Immediately after signing off §5.7, complete **§5.8A–§5.8H** (live crawl/header checks, Cloudflare bot rules, Pre-Prod `bsf-website-woad.vercel.app` indexing guard, Google Search Console `Domain` TXT verification + `sitemap.xml` submission + URL Inspection requests, Rich Results / PageSpeed baseline, Google Business Profile, optional Bing Webmaster Tools import, and `site:` monitoring).

#### Phase 2 Production Go-Live Sign-Off Record

| Role | Name | Go-Live Date | Status (`Live & Verified` / `Blocked`) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Technical Lead / Deployer | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |
| Bolpur Shanti Foundation Representative | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |

> **Next Step Immediately After §5.7 Sign-Off:** Completing §5.7 makes `https://bolpurshantifoundation.in` live and technically crawlable, **not** automatically visible in Google Search. Continue directly to **§5.8** below.

---

### 5.8 Post-Launch Google Search Console, SEO & Local Visibility

> **Entry Gate:** Run §5.8 **after** §5.7 cutover is live with **`Website ON`** (`maintenanceMode: false`), valid HTTPS on `bolpurshantifoundation.in` and `admin.bolpurshantifoundation.in`, and `[PLACEHOLDER]` copy (`INF-01`–`INF-05`) replaced. Do **not** wait for Google indexing to sign off §5.7 technical go-live — Google typically takes days to weeks to crawl and rank a brand-new `.in` domain.

#### 5.8A — Pre-Submission Technical SEO, Content & Header Verification

1. **Verify Live Production Content & `/admin/settings` Tabs (Before Google Crawls):**
   - Sign in at `https://admin.bolpurshantifoundation.in/admin/login` → open **`/admin/settings`** and review these 4 tabs (`buildOrganizationJsonLd` in `apps/frontend/src/lib/seo.ts` silently omits any value starting with `[PLACEHOLDER`):
     - **Identity & Logo** (`site_identity`): Official name, tagline, established year (`2018`), square **Logo** and **Favicon** *(Google recommends a square favicon ≥ `48×48 px` or a multiple such as `96×96` / `192×192 px`)*.
     - **Bolpur Contact & Map** (`contact_info`): Verified full street address, city (`Bolpur`), district (`Birbhum`), state (`West Bengal`), active phone numbers, official email, office hours, **Google Maps Share Link** (`googleMapsLink`), and **Google Maps Embed URL** (`googleMapsEmbedUrl`).
     - **Social Links** (`social_links`): Verified `https://` URLs for active profiles (Facebook, Instagram, YouTube, LinkedIn) — populates JSON-LD `sameAs`. Leave inactive networks blank rather than using placeholder URLs.
     - **SEO Defaults** (`seo_defaults`):
       - **Default Title** (clear brand + service + location, ~50–60 chars).
       - **Title Template** (keep **`%s`** placeholder, e.g., `%s | Bolpur Shanti Foundation`, so individual pages format properly).
       - **Default Description** (natural summary of services + Bolpur, Birbhum, West Bengal, ~150–160 chars).
       - **Default OG Image** (optional landscape image, ideally `1200×630 px`, for WhatsApp/Facebook/LinkedIn share previews).
   - Confirm **Website ON / OFF** (`site_availability`) is **ON** (`maintenanceMode: false`) — if left OFF, Googlebot will crawl the Maintenance Screen on every URL and may classify pages as `Soft 404`.
   - Confirm `INF-01`–`INF-05` `[PLACEHOLDER]` text is replaced across all published pages, services, team bios, announcements, blog posts, contact, donate, FAQ, privacy policy, and terms — and confirm consent-approved images have descriptive alt text.
2. **Verify Built-In Crawl Endpoints & Headers (Run in VPS Bash — on Windows PowerShell use `curl.exe` instead of `curl`):**
   ```bash
   # 1. Confirm www redirects 301 -> canonical apex HTTPS
   curl -sI https://www.bolpurshantifoundation.in/ | grep -iE '^(HTTP/|location:)'

   # 2. Confirm robots.txt returns 200, allows /, disallows /api/ & /preview, and points to Production sitemap
   curl -i https://bolpurshantifoundation.in/robots.txt

   # 3. Confirm sitemap.xml returns 200 XML and uses ONLY https://bolpurshantifoundation.in URLs
   curl -sD - https://bolpurshantifoundation.in/sitemap.xml | head -n 40
   curl -s https://bolpurshantifoundation.in/sitemap.xml | grep -E 'localhost|vercel\.app|http://|www\.' || echo "OK: clean canonical URLs"

   # 4. Confirm homepage HTML emits canonical, description, OG tags & Organization JSON-LD (no noindex!)
   curl -s https://bolpurshantifoundation.in/ | grep -iE '<title>|canonical|name="description"|property="og:|name="robots"|application/ld\+json' | head -n 30

   # 5. Confirm Admin Portal HTTPS (443) sends X-Robots-Tag: noindex, nofollow (NOT missing after Certbot!)
   curl -sI https://admin.bolpurshantifoundation.in/ | grep -i 'x-robots-tag'
   curl -sI https://admin.bolpurshantifoundation.in/admin/login | grep -i 'x-robots-tag'

   # 6. Simulate Googlebot user-agent (confirm HTTP 200, no 403/503 challenge)
   curl -sI -A "Googlebot/2.1 (+http://www.google.com/bot.html)" https://bolpurshantifoundation.in/robots.txt | head -n 10
   curl -sI -A "Googlebot/2.1 (+http://www.google.com/bot.html)" https://bolpurshantifoundation.in/sitemap.xml | head -n 10
   ```
   - **Expected pass criteria:**
     - `robots.txt` returns `HTTP 200` with `Allow: /`, `Disallow: /api/`, `Disallow: /preview`, and `Sitemap: https://bolpurshantifoundation.in/sitemap.xml` — and **no** `X-Robots-Tag: noindex`.
     - `sitemap.xml` prints `OK: clean canonical URLs` (zero `localhost:3000`, `vercel.app`, `http://`, or `www.` URLs) and includes all `14` static routes (`/`, `/about`, `/services`, `/process`, `/enquire`, `/team`, `/gallery`, `/announcements`, `/donate`, `/blog`, `/contact`, `/faq`, `/privacy-policy`, `/terms`) plus published `/services/<slug>`, `/announcements/<slug>`, and `/blog/<slug>` entries. *(If any `localhost:3000` appears, `NEXT_PUBLIC_SITE_URL` was wrong when `bsf-frontend` was built in §5.4 — fix `apps/frontend/.env.local` and rebuild `bsf-frontend`.)*
     - Homepage HTML has `<link rel="canonical" href="https://bolpurshantifoundation.in/">`, **no** `<meta name="robots" content="noindex">`, and an `application/ld+json` `Organization` block containing real Foundation details.
     - Both `admin.bolpurshantifoundation.in` HTTPS checks print **`x-robots-tag: noindex, nofollow`**. *(If missing, add `add_header X-Robots-Tag "noindex, nofollow" always;` inside the `443` `server { ... }` block for `admin.bolpurshantifoundation.in` in `/etc/nginx/sites-available/bsf-website`, then run `sudo nginx -t && sudo systemctl reload nginx`.)*
     - Both Googlebot user-agent probes return **`HTTP 200`** (not `403`, `429`, `503`, or a Cloudflare challenge page).

#### 5.8B — Cloudflare Settings Check (Prevent Accidental Crawler Blocks)

Open **Cloudflare → `bolpurshantifoundation.in`**:
- [ ] **Security → Settings / Bots:** Confirm **Bot Fight Mode** is **OFF** (or verified search-engine bots are explicitly allowed). After testing, check **Security → Events** for any blocks/challenges against `/robots.txt`, `/sitemap.xml`, or Googlebot IPs.
- [ ] **Caching → Cache Rules:** Confirm **Rule #1** bypasses cache for HTML, `/robots.txt`, `/sitemap.xml`, and API routes so published changes and sitemap updates reach Google immediately; **Rule #2** caches only `/_next/static/` and `/images/`.
- [ ] **SSL/TLS → Overview & Edge Certificates:** Confirm **`Full (strict)`** and **Always Use HTTPS = ON** (prevents duplicate `http://` indexing).
- [ ] **Speed → Settings:** Confirm **Rocket Loader = OFF** (keeps React 19 hydration intact for Googlebot's JavaScript renderer).
- [ ] **Rules → Redirect Rules:** Confirm no rule redirects or loops `/robots.txt` or `/sitemap.xml`.

#### 5.8C — Prevent Pre-Production (`bsf-website-woad.vercel.app`) From Competing in Search

> **Important Codebase Gap:** `apps/frontend/src/app/robots.ts` and `apps/frontend/src/lib/seo.ts` do **not** emit `noindex` on Vercel Production deployments, and there is no `vercel.json` header override. *(Vercel automatically adds `X-Robots-Tag: noindex` to preview URLs, **not** to the main `bsf-website-woad.vercel.app` alias.)*

- **Never** submit `https://bsf-website-woad.vercel.app/` to Google Search Console or link to it publicly.
- Pick **one** safeguard once Production is stable:
  1. **Recommended (zero code change):** In Vercel → Project **`bsf-website-woad`** → **Settings → Deployment Protection**, enable protection (if supported by your plan) or pause/restrict public access to Pre-Prod when not actively testing.
  2. **Optional code-level safeguard (future commit):** Gate `X-Robots-Tag: noindex, nofollow` in `apps/frontend/next.config.ts` `headers()` strictly on `process.env.VERCEL === "1"` (and optionally return `disallow: "/"` in `robots.ts` when `process.env.VERCEL === "1"`), ensuring Production on Hostinger VPS is never affected.
- Verify on Vercel that `NEXT_PUBLIC_SITE_URL` is set to `https://bsf-website-woad.vercel.app` (or if it ever gets indexed, apply safeguard #1 or #2 first, then request temporary removal in Search Console).

#### 5.8D — Google Search Console (GSC): Verify Domain, Submit Sitemap & Request Indexing

1. **Sign In With the Official Foundation Account:**
   - Open [search.google.com/search-console](https://search.google.com/search-console) using the **Foundation's official/long-term Google account** (2FA enabled — do **not** tie sole ownership to a temporary personal account).
2. **Add a `Domain` Property (Recommended Over `URL prefix`):**
   - Click the property dropdown (top-left) → **+ Add property**.
   - Select the **left card: `Domain`** (covers `http://`, `https://`, apex, and `www.` in one property).
   - Enter **`bolpurshantifoundation.in`** *(no `https://`, no `www.`, no trailing `/`)*. Do **not** add a separate property for `admin.bolpurshantifoundation.in`.
   - Click **Continue** and copy the displayed DNS verification value (`google-site-verification=...`).
3. **Add the Verification `TXT` Record in Cloudflare DNS:**
   - Open **Cloudflare → `bolpurshantifoundation.in` → DNS → Records → Add record**:
     - **Type:** `TXT`
     - **Name:** `@`
     - **Content:** paste the exact `google-site-verification=...` string
     - **TTL:** `Auto` *(TXT records have no Orange/Grey proxy switch)*
   - Click **Save**. **Never delete this `TXT` record** — Google periodically re-verifies domain ownership.
   - Wait 1–5 minutes and confirm propagation in Windows PowerShell:
     ```powershell
     nslookup -type=TXT bolpurshantifoundation.in 1.1.1.1
     ```
     Confirm the `google-site-verification=` string appears in the output.
4. **Verify Ownership & Add Backup Owner:**
   - Back in Google Search Console → click **Verify** → confirm green **`Ownership verified`**.
   - Go to **Settings → Users and permissions → Add user** → add a second trusted Foundation **Owner** account (2FA enabled) so access is never lost.
5. **Submit `sitemap.xml`:**
   - Left sidebar → **Indexing → Sitemaps**.
   - Under **Add a new sitemap**, enter **`sitemap.xml`** (next to `https://bolpurshantifoundation.in/`) → click **Submit**.
   - Confirm Status reads **`Success`** and **Discovered pages** matches `14` static routes + your published services, announcements, and blog articles. *(If it briefly shows `"Couldn't fetch"` immediately after submitting, wait 10–30 min up to 24 h and refresh after confirming §5.8A passed.)*
6. **Inspect & Request Initial Indexing for Priority Pages:**
   - Paste each URL below into the top **Inspect any URL** bar → click **Test Live URL** → verify **`URL is available to Google`** → click **View Tested Page → Screenshot** (confirm real page rendered, **not** the Maintenance Screen or a blank/error page) → click **Request Indexing**:
     1. `https://bolpurshantifoundation.in/`
     2. `https://bolpurshantifoundation.in/about`
     3. `https://bolpurshantifoundation.in/services` *(plus top individual `/services/<slug>` pages)*
     4. `https://bolpurshantifoundation.in/process`
     5. `https://bolpurshantifoundation.in/enquire`
     6. `https://bolpurshantifoundation.in/contact`
     7. `https://bolpurshantifoundation.in/faq`
     8. `https://bolpurshantifoundation.in/team`, `/gallery`, `/announcements`, `/blog`, `/donate` *(as daily quota allows — Google limits manual requests per day; `sitemap.xml` covers remaining pages automatically)*.

#### 5.8E — Structured Data, Speed Baseline & Social Share Preview Checks

- [ ] **Rich Results Test:** Open [search.google.com/test/rich-results](https://search.google.com/test/rich-results) → test `https://bolpurshantifoundation.in/` → confirm `Organization` JSON-LD parses with **zero errors** and displays real Foundation name, URL, logo, address, phone, email, opening hours, and `sameAs` links. *(Optional deeper check: [validator.schema.org](https://validator.schema.org/).)*
- [ ] **PageSpeed Insights / Core Web Vitals Baseline:** Open [pagespeed.web.dev](https://pagespeed.web.dev/) → run Mobile & Desktop tests on `https://bolpurshantifoundation.in/` → record baseline **LCP**, **CLS**, and **INP**. *(Because the VPS is in Paris and `NEXT_IMAGE_UNOPTIMIZED=true`, keep uploaded hero/gallery images compressed as WebP so mobile LCP stays fast for Kolkata/Bolpur visitors.)*
- [ ] **Social Share Preview Check:** Share `https://bolpurshantifoundation.in/` in a test WhatsApp chat (or [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) / [LinkedIn Post Inspector](https://www.linkedin.com/post-inspector/)) → confirm title, description, favicon, and OG image render cleanly.

#### 5.8F — Local Search Visibility: Google Business Profile (High Impact for Bolpur / Birbhum)

> **Why this matters:** For local searches like *"de-addiction centre in Bolpur"* or *"rehabilitation centre Birbhum"*, a verified **Google Business Profile** (Maps listing) drives visibility much faster than organic web SEO alone.

- [ ] Open [business.google.com](https://business.google.com) under the **Foundation's official Google account** and check/claim the existing **Bolpur Shanti Foundation** listing on Google Maps (referenced by `https://maps.app.goo.gl/Hx8QxezjzisvRviJ6` in `apps/frontend/src/lib/public-settings.ts`; create one only if no listing exists).
- [ ] Set **Website** to **`https://bolpurshantifoundation.in`** (exact canonical HTTPS, no `www.`).
- [ ] Match **NAP (Name, Address, Phone)** and **Opening Hours** character-for-character with **`/admin/settings` → Bolpur Contact & Map**.
- [ ] Select the most accurate primary & secondary categories (e.g., *Rehabilitation Center* / *Addiction Treatment Center*), write a clear service description mentioning **Bolpur, Birbhum, West Bengal**, and complete Google's verification process (video/postcard/phone as prompted).
- [ ] Upload real, consent-approved facility exterior/interior/logo photos (**never** include identifiable patient photos without explicit written consent).
- [ ] Confirm the verified listing's short Share link matches `googleMapsLink` in `/admin/settings` → **Bolpur Contact & Map**.

#### 5.8G — Optional Secondary Search Engines (Bing / DuckDuckGo / Yahoo / Copilot)

- [ ] Open [bing.com/webmasters](https://www.bing.com/webmasters/) → sign in → choose **Import from Google Search Console** (1-click sync of the verified `bolpurshantifoundation.in` domain and `sitemap.xml`).

#### 5.8H — Expected Indexing Timeline, Monitoring Queries & SEO Troubleshooting

| Timeframe After §5.8D | Expected Result |
| :--- | :--- |
| **`0–24 hours`** | `sitemap.xml` shows **`Success`**; live URL Inspection tests pass. |
| **`2–7 days`** | Homepage and exact brand searches (e.g., `"Bolpur Shanti Foundation"`, `site:bolpurshantifoundation.in`) typically start appearing. |
| **`2–6+ weeks`** | Interior pages index; non-brand local queries (e.g., *"rehabilitation centre Bolpur"*, *"de-addiction centre Birbhum"*) begin ranking — reinforced by verified Google Business Profile and legitimate local citations/links. |

**Spot-Check Search Queries (Run 7–14 Days After Launch, Then Monthly):**
- `site:bolpurshantifoundation.in` → confirms public canonical HTTPS URLs are indexed.
- `site:admin.bolpurshantifoundation.in` → **must return `0` results**.
- `site:bsf-website-woad.vercel.app` → confirm Pre-Prod is not competing with Production.

> **Known `sitemap.ts` Limit (Codebase Note):** `apps/frontend/src/app/sitemap.ts` currently fetches `{ page: 1, limit: 100 }` for **announcements** and **blog articles**. If published entries in either collection ever exceed **100**, update `sitemap.ts` to paginate through all pages so older articles remain listed in `sitemap.xml`.

| Symptom in Search Console / Google | Likely Cause | Fix |
| :--- | :--- | :--- |
| **Sitemap status: `"Couldn't fetch"`** | First-fetch delay, Cloudflare challenge, or non-200/non-XML response. | Re-run §5.8A `curl` checks (confirm `HTTP 200` + `application/xml` for Googlebot); wait up to 24 h and re-submit `sitemap.xml`. |
| **`"Discovered – currently not indexed"` or `"Crawled – currently not indexed"`** | Normal on new domains, thin/duplicate text, or leftover `[PLACEHOLDER]` copy. | Confirm unique real copy & clear internal links on each page; ensure `Website ON`; re-check after 1–4 weeks. |
| **`Soft 404` or Maintenance Screen in screenshot** | `Website OFF` (`maintenanceMode: true`) or `bsf-backend` unreachable when crawled. | Switch **Website ON**, verify `pm2 status` & `127.0.0.1:4000/api/v1/health`, then **Test Live URL → Request Indexing**. |
| **`www.` or `http://` URLs indexed** | Redirect or `NEXT_PUBLIC_SITE_URL` mismatch. | Confirm `www` → `301` apex, Cloudflare **Always Use HTTPS = ON**, and `NEXT_PUBLIC_SITE_URL=https://bolpurshantifoundation.in` baked into `bsf-frontend` build. |
| **`admin.bolpurshantifoundation.in` appears in Google** | HTTPS `443` Nginx block missing `X-Robots-Tag: noindex, nofollow`. | Add `add_header X-Robots-Tag "noindex, nofollow" always;` inside the `443` block for `admin.*`, reload Nginx, and request removal in GSC *(do **not** block via `robots.txt` `Disallow: /` alone — Google must read the `noindex` header!)*. |
| **Favicon / site name not showing in Google results** | Icon too small, non-square, or Google's separate favicon cache lag. | Upload square favicon ≥ `48×48 px` (`96×96` / `192×192` recommended) in `/admin/settings` → **Identity & Logo**; allow days–weeks to refresh. |
| **Pre-Prod `.vercel.app` URL shows in search** | Vercel Production alias is indexable by default. | Apply **§5.8C** option #1 or #2 first, then use Search Console **Removals** (if added/verified) so it stays out permanently. |

#### §5.8 Post-Launch SEO & Search Visibility Record

| Milestone | Owner | Date | Status (`Done` / `Pending`) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| §5.8A Live `robots.txt`, `sitemap.xml`, JSON-LD & `admin.*` `X-Robots-Tag` verified | Sayok / Assistant | `2026-12-30` | `[x] Done` | `14` canonical `<loc>`s, Googlebot `200` on both, `admin.*` `noindex, nofollow`. *(Polish note: `og:title` repeats brand suffix; `sameAs` uses `tinyurl.com` links.)* |
| §5.8B Cloudflare bot / cache / Rocket Loader rules checked | Sayok / Assistant | `2026-12-29` | `[x] Done` | Verified in §5.6B: `Full (strict)`, Always Use HTTPS ON, Cache Rules #1/#2 active, Rocket Loader OFF, Bot Fight Mode OFF. |
| §5.8C Pre-Prod `bsf-website-woad.vercel.app` indexing safeguard decided | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |
| §5.8D GSC `Domain` property verified + `sitemap.xml` `Success` + core URLs requested | Sayok | `2026-12-30` | `[x] Done` | `google-site-verification` TXT live on Cloudflare/Google DoH (`v=spf1 -all` preserved); `https://bolpurshantifoundation.in/sitemap.xml` submitted → **`Success` (`29` discovered pages)**. *(Remember to add backup Owner & request indexing on priority URLs.)* |
| §5.8E Rich Results Test (`0` errors) + PageSpeed baseline + OG preview checked | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |
| §5.8F Google Business Profile claimed/verified + NAP synced | Sayok | `2026-12-30` | `[x] Done` | Verified live `contact_info` matches GBP (`Bolpur Shanti Foundation`, `Kalikapur Colony Bus Stand, Bolpur Palitpur Road, Kalikapur, West Bengal 731204`, `Open 24 hours`, `+91-8637528332` / `+91-6296200796`, Maps share & embed updated). |
| §5.8G Bing Webmaster Tools imported *(optional)* | Sayok | `2026-12-30` | `[x] Done` | Imported from Google Search Console. |
| §5.8H `site:` checks verified (`bolpurshantifoundation.in` visible; `admin.*` = `0`) | `[Pending]` | `[YYYY-MM-DD]` | `[ ] Pending` | |

---

## 6. DAY-2 OPERATIONS, BACKUPS, TROUBLESHOOTING & RECOVERY

### 6.1 Routine Update, Schema Migration & 2-Minute Rollback Playbook

> **Two rules:** (1) Always run Prisma commands from `apps/backend` using **`npx --no-install prisma ...`** (pinned to `7.10.1`). (2) **Never** run `migrate dev` or `migrate reset` on Pre-Prod or Production.

| What Changed | Rebuild `bsf-frontend` | Rebuild `bsf-backend` | `prisma generate` | `prisma migrate deploy` | `prisma db seed` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Public Website only (`apps/frontend/*`) | **Yes** | Skip | No | No | No |
| Backend or Admin UI only (`apps/backend/*`) | Skip | **Yes** | No | No | No |
| Both apps changed | **Yes** | **Yes** | No | No | No |
| Database schema (`schema.prisma` + new migration) | Only if FE changed | **Yes** | **Yes** | **Yes** (Pre-Prod → Prod) | No |
| Roles/permissions/seed (`prisma/seed.ts`) | No | Only if code changed | If schema changed | If schema changed | **Yes** (idempotent) |

#### Step A — Local Verification & Push (Windows PowerShell)
```powershell
cd "D:\BSF Website\apps\backend"
# If schema.prisma changed:
npx.cmd --no-install prisma validate
npx.cmd --no-install prisma generate
npx.cmd --no-install prisma migrate deploy
# Always verify:
npm.cmd run lint; npm.cmd test; npm.cmd run build; npm.cmd run test:e2e
# If apps/frontend changed:
npm.cmd --prefix "D:\BSF Website\apps\frontend" run build

cd "D:\BSF Website"
git add -A; git commit -m "fix(scope): summary"; git push origin master
```

#### Step B — Pre-Production Update (Vercel + Railway)
1. Push to `master` auto-deploys Vercel & Railway; wait for green status.
2. If `schema.prisma` or `seed.ts` changed:
   ```powershell
   cd "D:\BSF Website\apps\backend"
   railway.cmd run npx --no-install prisma migrate status
   railway.cmd run npx --no-install prisma migrate deploy
   # Only if seed.ts changed: railway.cmd run npx --no-install prisma db seed
   ```
3. Smoke-test `https://bsf-website-woad.vercel.app/` and `https://bsf-api-preprod.up.railway.app/api/v1/health`.

#### Step C — Production Update (Paris VPS — Always Stop PM2 Before Building!)
1. **Back up DB first:** GitHub → **Actions → `db-backup.yml` → Run workflow** — **switch `target_environment` from `preprod` (default) to `production`** (mandatory before schema changes).
2. *(Optional for major releases)* Turn **Website OFF** in `/admin/settings` (keeps `/admin` online!).
3. SSH as `deploy` and save rollback commit:
   ```bash
   cd /var/www/bsf-website
   git rev-parse --short HEAD   # <-- WRITE THIS DOWN
   git pull origin master
   ```
4. Run **only** the matching block *(stopping `bsf-frontend` briefly serves Nginx's static `/maintenance.html` until restart; `npm ci` on `apps/backend` installs the `playwright` JS package only — never Chromium binaries)*:
   - **Backend / Admin UI only:**
     ```bash
     pm2 stop bsf-backend
     cd /var/www/bsf-website/apps/backend
     npm ci --no-audit --no-fund && npm --prefix admin-ui ci --no-audit --no-fund
     npx --no-install prisma generate
     NODE_OPTIONS="--max-old-space-size=1024" npm run build
     npx --no-install prisma migrate status
     npx --no-install prisma migrate deploy   # if schema changed
     # npx --no-install prisma db seed       # only if seed.ts changed
     cd /var/www/bsf-website && pm2 start ecosystem.config.cjs --only bsf-backend --update-env
     ```
   - **Frontend only:**
     ```bash
     pm2 stop bsf-frontend
     cd /var/www/bsf-website/apps/frontend
     npm ci --no-audit --no-fund
     NODE_OPTIONS="--max-old-space-size=1024" npm run build
     cd /var/www/bsf-website && pm2 start ecosystem.config.cjs --only bsf-frontend --update-env
     ```
   - **Both apps:** run `pm2 stop all`, execute both builds sequentially above, then `pm2 start ecosystem.config.cjs --update-env`.
   - **Env-only edits:** Backend or server-only frontend vars → `pm2 reload bsf-backend --update-env` (or `pm2 reload bsf-frontend --update-env`). Any **`NEXT_PUBLIC_*`** edit in `apps/frontend/.env.local` is baked in at build time and requires rebuilding `bsf-frontend`. Changing any of the 7 keys pinned in `ecosystem.config.cjs` (`NODE_ENV`, `PORT`, `HOST`, `TRUST_PROXY_HOPS`, `PG_POOL_MAX`, `SHARP_MEMORY_CACHE_MB`, `SHARP_CONCURRENCY`) requires editing `ecosystem.config.cjs` and running `pm2 reload ecosystem.config.cjs --update-env`.
5. Verify: `pm2 status && free -h && curl -s http://127.0.0.1:4000/api/v1/health && curl -I http://127.0.0.1:3000`. Turn **Website ON** if toggled off.

#### Step D — 2-Minute Rollback on Production
```bash
cd /var/www/bsf-website
pm2 stop all
git checkout <PREVIOUS_COMMIT_OR_TAG>
cd /var/www/bsf-website/apps/backend
# npm ci --no-audit --no-fund && npm --prefix admin-ui ci --no-audit --no-fund   # only if package-lock.json changed
# npx --no-install prisma generate                                              # only if schema.prisma changed
NODE_OPTIONS="--max-old-space-size=1024" npm run build
cd /var/www/bsf-website/apps/frontend
# npm ci --no-audit --no-fund                                                   # only if package-lock.json changed
NODE_OPTIONS="--max-old-space-size=1024" npm run build
cd /var/www/bsf-website && pm2 start ecosystem.config.cjs --update-env
curl -s http://127.0.0.1:4000/api/v1/health
```
*(Run `git checkout master` before your next deploy. Additive migrations stay safe during code rollbacks; for destructive DB incidents, restore from B2 via §6.2.)*

---

### 6.2 Keepalive Polling, Encrypted Backblaze B2 Backups & Emergency Restore

* **Keepalive (prevents Supabase 7-day inactivity pause):** `.github/workflows/db-keepalive.yml` calls `BACKEND_HEALTH_URL` every 12h (`11 2,14 * * *` UTC = **`07:41 AM & 07:41 PM IST`**; `SELECT 1`, `no-store`). Optional free backup: [cron-job.org](https://cron-job.org) every 6–12h.
* **Backup flow (`.github/workflows/db-backup.yml` daily `01:47 AM IST` / `17 20 * * *` UTC):** Connects over IPv4 TLS (`BACKUP_DATABASE_URL`, `:5432` Session Pooler — never `:6543`), streams `pg_dump --format=custom --no-owner --no-acl` through **AES-256-GCM** (`BACKUP_ENCRYPTION_KEY`) + SHA-256, uploads `.dump.enc` + `.meta.json` to **private B2** (`bsf-db-backups-preprod` US East / `bsf-db-backups-prod` EU Central), and prunes to **`5` daily + `1` monthly** (`6` objects max).
* **Monthly CI restore drill (`.github/workflows/db-restore-drill.yml`, `19 22 1 * *` UTC = `03:49 AM IST` on the 2nd):** Restores latest snapshot into ephemeral `postgres:17-alpine` and verifies `prisma migrate status`.
* **Emergency Manual Restore (inside `apps/backend`, after `pm2 stop bsf-backend`):**
  > [!CAUTION]
  > `--clean --if-exists` overwrites target tables. Always test into an empty/temp DB first if unsure.
  - **Windows PowerShell:**
    ```powershell
    $env:BACKUP_DATABASE_URL="<PROD_EU_WEST_3_SESSION_POOLER_URL>"
    $env:BACKUP_ENCRYPTION_KEY="<prod-64-char-hex-key-4>"
    $env:BACKUP_S3_ENDPOINT="https://s3.eu-central-003.backblazeb2.com"  # or us-east-005 for Preprod
    $env:BACKUP_S3_REGION="eu-central-003"                                # or us-east-005 for Preprod
    $env:BACKUP_S3_BUCKET="bsf-db-backups-prod"                           # or bsf-db-backups-preprod
    $env:BACKUP_S3_ACCESS_KEY="<b2-key-id>"
    $env:BACKUP_S3_SECRET_KEY="<b2-app-key>"
    npm.cmd run db:backups:list
    npm.cmd run db:restore -- --key "backups/postgres/<YYYY>/<MM>/bsf_db_<TIMESTAMP>.dump.enc" --confirm-target "postgres"
    npx.cmd --no-install prisma migrate status
    ```
  - **Linux Bash (Paris VPS SSH — `/var/www/bsf-website/apps/backend`):**
    ```bash
    export BACKUP_DATABASE_URL="<PROD_EU_WEST_3_SESSION_POOLER_URL>"
    export BACKUP_ENCRYPTION_KEY="<prod-64-char-hex-key-4>"
    export BACKUP_S3_ENDPOINT="https://s3.eu-central-003.backblazeb2.com"
    export BACKUP_S3_REGION="eu-central-003"
    export BACKUP_S3_BUCKET="bsf-db-backups-prod"
    export BACKUP_S3_ACCESS_KEY="<b2-key-id>"
    export BACKUP_S3_SECRET_KEY="<b2-app-key>"
    npm run db:backups:list
    npm run db:restore -- --key "backups/postgres/<YYYY>/<MM>/bsf_db_<TIMESTAMP>.dump.enc" --confirm-target "postgres"
    npx --no-install prisma migrate status
    ```
  Then `pm2 start bsf-backend` and verify `/admin`.

---

### 6.3 Monthly Financial Automation & Manual Scheduler Testing

* Full technical reference: [`docs/financial-automation/deployment-runbook.md`](financial-automation/deployment-runbook.md), [`github-actions-setup.md`](financial-automation/github-actions-setup.md), [`troubleshooting.md`](financial-automation/troubleshooting.md).
* Headless Chromium/Playwright + `qpdf` **never** run on the `1 vCPU` VPS — all PDF rendering runs off-VPS on GitHub Actions (`CONCURRENCY=1`, zero-PII stdout logs).
* Official monthly/discharge PDFs archive in private `bsf-prod-invoices` (`eu-west-3`; `60–300s` presigned URLs); guardian emails attach the `< 5 MB` PDF directly via Resend (`RESEND_DAILY_SEND_LIMIT=90` auto-rolls #91+ across UTC midnight).
* **Manual Test (`workflow_dispatch`, any day of the month):**
  1. Confirm matching GitHub Environment (`preprod` or `production`) secrets and Repository Variable `BSF_ACTIVE_TARGET_ENVIRONMENT`. Ensure test patients have `guardianEmailVerified = true` and activity in the target month. *(Pass optional `billing_month=YYYY-MM` to test current-month admissions mid-month.)*
  2. GitHub **Actions → Financial Statement Monthly Scheduler (IST)** → **Run workflow** → verify `worker:monthly-reconcile` auto-triggers `financial-statement-worker.yml` when `pendingInvoiceJobs > 0`.
  3. Wait until batch shows **`COMPLETED`** in `/admin/finance/batches` → run **Financial Email Monthly Dispatcher (IST)** → verify `financial-email-worker.yml` sends PDFs addressed to the **Guardian name** and `/admin/finance/delivery-logs` updates cleanly.
  4. Delete synthetic test batches/campaigns afterward so the next 1st-of-month cron starts clean.

---

### 6.4 Active Automated Workflows Reference (All 12 Operational Workflows)

| Workflow | Schedule (IST) / Trigger | Purpose & Safety Controls | Secrets Scope |
| :--- | :--- | :--- | :--- |
| `db-keepalive.yml` | Every 12h (`07:41 AM` & `07:41 PM IST`) | Keeps free-tier Supabase active via `/api/v1/health` (`11 2,14 * * *` UTC) | **Repo** (`BACKEND_HEALTH_URL`) |
| `db-backup.yml` | Daily **`01:47 AM IST`** | Encrypted `.dump.enc` (`5 daily + 1 monthly`) to B2 (`17 20 * * *` UTC; `workflow_dispatch` defaults to `preprod`) | **Env** (`BACKUP_*`, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP`) |
| `db-restore-drill.yml` | Monthly **2nd, `03:49 AM IST`** | Ephemeral `postgres:17-alpine` restore + `migrate status` (`19 22 1 * *` UTC; `workflow_dispatch` defaults to `preprod`) | **Env** (`BACKUP_*`, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP`) |
| `storage-usage-monitor.yml` | Daily **`08:07 AM IST`** | Alerts active `SUPER_ADMIN` emails (`70/80/90%` DB, `60/70/80%` S3; `37 2 * * *` UTC) | **Env** (`BSF_*`, limits) |
| `financial-statement-scheduler.yml` | Monthly **1st, `10:37 AM IST`** | Ensures `MONTHLY:YYYY-MM` batch & triggers PDF worker (`7 5 1 * *` UTC) | **Env** (`BSF_DATABASE_URL`) |
| `financial-statement-worker.yml` | Dispatched (`workflow_dispatch` / scheduler) | Off-VPS Playwright + `qpdf` PDF renderer (`CONCURRENCY=1`, zero-PII logs) | **Env** (`BSF_DATABASE_URL`, `BSF_SUPABASE_*`) |
| `financial-email-scheduler.yml` | Monthly **1st, `12:37 PM IST`** + Daily **`05:45 AM IST`** drain | Monthly ensures guardian campaign & triggers email worker (`7 7 1 * *` UTC); daily drain (`15 0 * * *` UTC with `--skip-campaign-ensure`) clears quota-deferred (>90/day) jobs | **Env** (`BSF_DATABASE_URL`) |
| `financial-email-worker.yml` | Dispatched (`workflow_dispatch` / scheduler) | Resend direct `< 5 MB` PDF delivery (`RESEND_DAILY_SEND_LIMIT=90` rollover) | **Env** (`BSF_*`, `BSF_MAIL_FROM` secret, `BSF_MAIL_REPLY_TO`) |
| `invoice-retention-purge.yml` | Monthly **3rd, `02:45 AM IST`** | Purges PDFs >3 cal. months IST (**executes live on schedule** unless `vars.INVOICE_RETENTION_DRY_RUN=true`) | **Env** (`BSF_*`, `INVOICE_RETENTION_DRY_RUN`) |
| `finance-retention-cleanup.yml` | Monthly **3rd, `03:15 AM IST`** | Exports `finance-ledger.json.enc` to B2 first, clears settled rows, prunes >`FINANCE_B2_ARCHIVE_RETENTION_MONTHS` (`24` default; stays dry-run until `FINANCE_CLEANUP_DRY_RUN=false`) | **Env** (`BSF_*`, `ADMISSION_ARCHIVE_*`) |
| `admission-archive-reconcile.yml` | Weekly **Sun `04:13 AM IST`** | Clears stale locks (>15m) & retries pending B2 deletes (**executes live on schedule**; manual `dry_run` defaults `true`) | **Env** (`BSF_*`, `ADMISSION_ARCHIVE_*`, `ALLOW_UNCONFIGURED_WORKFLOW_SKIP`) |
| `archive-recovery-drill.yml` | Monthly **3rd, `04:00 AM IST`** + manual | Synthetic crypto, bucket-isolation & lock-codec drill (`30 22 2 * *` UTC) | None |

*(Strict Production guard: `admission-archive-storage.service.ts` enforces zero fallback in Production — when `NODE_ENV=production` and `BSF_ACTIVE_TARGET_ENVIRONMENT` is unset, it strictly resolves to `'production'` and requires all 6 `ADMISSION_ARCHIVE_*` vars. `worker-main.ts --confirm-env` aborts if bucket name conflicts with target env.)* *(CI workflows `frontend-ci.yml` and `backend-ci.yml` run on PRs/pushes to `master`.)*

#### Production Remediation Pre-Flight & Release Coordination Checklist
- **Mandatory Env Pre-Flight (`CRIT-6`, `HIGH-S10`):** Before deploying backend updates, confirm production `.env` (and GitHub Actions `production` environment) explicitly set `NODE_ENV=production` (also set in `ecosystem.config.cjs`), `BSF_ACTIVE_TARGET_ENVIRONMENT=production`, `E2E_TEST_MODE` unset/`false`, and all 6 dedicated `ADMISSION_ARCHIVE_*` variables. Non-loopback `http://` URLs are rejected in production; loopback `REVALIDATE_WEBHOOK_URL=http://127.0.0.1:3000/api/revalidate` and frontend `API_BASE_URL=http://127.0.0.1:4000` remain intentionally supported. `@nestjs/observe` stays disabled unless both `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` are set.
- **Frontend Image & Favicon Origin (`HIGH-S8`, `HIGH-S9`):** Set `STORAGE_PUBLIC_BASE_URL` / `NEXT_PUBLIC_STORAGE_BASE_URL` in production frontend `.env` so `next.config.ts` narrows `remotePatterns` to the exact storage host (with `dangerouslyAllowLocalIP: false` in production) and `/api/favicon` strictly allowlists that origin (`redirect: 'error'`, `512 KB` cap, raster MIME allowlist, `nosniff`). `next.config.ts` emits baseline security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`, `Content-Security-Policy: frame-ancestors 'self'`); HSTS remains managed at TLS/Cloudflare/Nginx termination.
- **Coordinated Releases:** Deploy backend + bundled `/admin` UI + frontend together for `HIGH-S5` (`CsrfGuard` on `POST /api/v1/auth/refresh` & `/logout`, `AuthOriginGuard` on `/login`, `/forgot-password`, `/reset-password`, paired with `X-CSRF-Token` in `admin-ui/src/lib/api-client.ts`), `DONE-3` (draft preview endpoints & frontend routes), `HIGH-F1` (new statements write immutable `_v{n}.pdf` S3 keys; pre-existing DB `storageKey` rows remain downloadable untouched), and Wave 8 follow-ups: `POST-H1` (`ResetPasswordPage.tsx` strips `?token=` from URL bar + log redaction), `POST-H3` (superseded PDF resend upgrade & retry skip UI), `POST-H7` (`LogoutOriginGuard` strictly requires same-origin `Origin`/`Referer` on `POST /api/v1/auth/logout` without requiring `bsf_csrf`; inline error banner in `AdminLayout.tsx`), and `DONE-63` (scoped email dispatch + queued-leftovers banner calling `delivery-logs/queued-summary` and `drain-queued`). *(When `HIGH-C2` is implemented later, it will also require a coordinated backend + `/admin` deploy.)*
- **GitHub Actions Workflow Inputs (`POST-H4`, `DONE-63`):** `financial-email-worker.yml` supports `skip_campaign_ensure` (set `true` on daily `15 0 * * *` drain and manual resend/retry/send dispatches) plus scoped `campaign_id` / `delivery_job_id` inputs; scheduled crons (`7 7 1 * *`, `15 0 * * *`) remain global. Ensure updated workflow files are pushed to `master` before dispatching from the backend.
- **Resend Webhook & Statement Versioning (`POST-H6`, `DONE-64`):** `ResendWebhookController` returns `503` strictly for unmatched events that are both `category=statement`-tagged and carry a valid `created_at` within 5 minutes (non-statement/untagged/timestamp-missing unmatched events return `200 ignored: true`). Queuing a matching non-discharge statement now reuses the existing row and increments `versionNumber` (`v1 → v2 → v3`) while preserving `_v1.pdf` until superseded/purged.
- **Favicon Fallback (`POST-H2`):** `/api/favicon` prefers exact configured `STORAGE_PUBLIC_BASE_URL` / `NEXT_PUBLIC_STORAGE_BASE_URL` / `NEXT_PUBLIC_API_URL` origins, falling back strictly to HTTPS `*.supabase.co/storage/v1/object/public/...` and `*.r2.dev` only when no storage base URL env var is set.
- **One-Time Stranded Email Job Check (`CRIT-3`, read-only SQL):** Before/after deploying worker lease hardening, check for any historically stranded rows:
  ```sql
  SELECT id, campaign_id, queue_status, delivery_status, attempt_count, max_attempts, lock_expires_at
  FROM email_delivery_jobs
  WHERE queue_status = 'PROCESSING' AND lock_expires_at < NOW();
  ```
- **Database Restore Safety (`CRIT-5`, `HIGH-A11`):** `pg_restore` runs with `--single-transaction` (`backup.service.ts`); verify required PostgreSQL extensions (e.g., `pgcrypto` if enabled) exist in the target DB before restoring. `apps/backend/prisma/preprod-squash-sync.sql` aborts if any post-squash migration row exists and only deletes entries strictly `< '20261230000000_init_squashed_schema'`.
- **Archive Key Rotation (`HIGH-A10`, `POST-H8`):** To rotate `ADMISSION_ARCHIVE_ENCRYPTION_KEY` without breaking older `BSFARC01` archives, place the outgoing key(s) in `ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS` first (supports comma-separated bare hex keys defaulting to `BSFARC01`, `KEYID:HEX`, or JSON string/array entries), deploy the new primary key, confirm old archives decrypt cleanly, and only remove the previous key after all old objects are re-encrypted or expired.

---

### 6.5 Routine 5-Minute Maintenance Calendar

| Frequency | Where to Check | Healthy Signal |
| :--- | :--- | :--- |
| **Daily / Weekly** | GitHub **Actions** + `SUPER_ADMIN` inbox | Green checks on keepalive, nightly backup, and storage monitor (`OK`). |
| **Monthly (1st–3rd)** | `/admin/finance/batches`, `/campaigns`, `/admissions/archives`, GitHub **Actions** | Monthly batch `COMPLETED`, emails `ACCEPTED`/`DELIVERED`, retention jobs green, restore drill green. |
| **Monthly Quotas** | Supabase Usage · **Both** B2 accounts · Resend Overview | Supabase DB `<500 MB`, Storage `<1 GB`, egress `<5 GB` uncached + `<5 GB` cached; Preprod B2 `<10 GB` (US East) & Prod B2 `<10 GB` (EU Central); Resend bounce low; renew `GITHUB_ACTIONS_DISPATCH_TOKEN` before expiry! |
| **Monthly VPS** | `ssh deploy@<VPS_PUBLIC_IP>` | `pm2 status` both `online`, `df -h` `<80%`, `free -h` healthy, `sudo apt update && sudo apt upgrade -y`. |
| **Monthly SEO / Search** | [Google Search Console](https://search.google.com/search-console) + Google Search | `sitemap.xml` `Success`, `0` critical indexing/structured-data errors, `site:admin.bolpurshantifoundation.in` = `0` (`sitemap.ts` paginates `limit: 50` across all pages). |

---

### 6.6 Plain-English Troubleshooting Guide

| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| **CORS error on `/enquire` or API calls** | `FRONTEND_ORIGIN` mismatch (e.g., `www.` or trailing `/`). | Set `FRONTEND_ORIGIN=https://bolpurshantifoundation.in` (exact, no trailing `/`) and reload backend. |
| **`nginx: [emerg] unknown directive "http2"`** | Used `http2 on;` on Ubuntu 24.04 Nginx `1.24.0`. | Change to **`listen 443 ssl http2;`** and run `sudo nginx -t && sudo systemctl reload nginx`. |
| **Cloudflare `Error 525` / `526` on public site** | Origin CA cert missing/wrong path or `Full (strict)` mismatch. | Confirm `/etc/ssl/cloudflare/bsf-origin.{pem,key}` match Cloudflare cert, `chmod 600` on `.key`, `nginx -t`, and `@`/`www` are Orange-cloud. |
| **Browser SSL warning on `admin.*`** | `admin.*` was accidentally set to Orange-cloud or served the Origin CA cert. | Keep `admin` **Grey-cloud (DNS-only)** and run `sudo certbot --nginx -d admin.bolpurshantifoundation.in`. |
| **Publish / `Website ON/OFF` looks stale on public site** | Cloudflare cached HTML, or `REVALIDATE_WEBHOOK_URL`/`SECRET` mismatch. | Verify Cloudflare Cache Rule #1 bypasses HTML (only `/_next/static/*` & `/images/*` cached) and `REVALIDATE_WEBHOOK_URL=http://127.0.0.1:3000/api/revalidate` + matching `REVALIDATE_SECRET`. |
| **`413 Request Entity Too Large` on upload** | Nginx default `1 MB` cap. | Confirm `client_max_body_size 10m;` in `admin.*` server block. |
| **`[Startup Blocked]` on boot** | Missing/invalid `.env` field (e.g. `SESSION_SECRET <32`, `MAIL_PROVIDER`, `RESEND_API_KEY`, `INITIAL_SUPER_ADMIN_PASSWORD`). | Read exact Zod field in Railway logs or `pm2 logs bsf-backend --lines 50`. |
| **`db-backup.yml` fails (`Network is unreachable` / `InvalidAccessKeyId` / missing secrets)** | Direct IPv6 DB URL, `:6543` port, un-encoded password, wrong B2 region/key, wrong `target_environment` dropdown, or `BACKUP_*` placed at Repository level instead of inside **`preprod` / `production` Environment**. | Store `BACKUP_*` inside **Environment `preprod`** (US East) and **Environment `production`** (EU Central); select matching `target_environment` on manual runs; use `:5432` Session Pooler URL with URL-encoded password. |
| **`[Admission Archive Config Blocked]`** | Missing any of the 6 `ADMISSION_ARCHIVE_*` vars in Production (zero fallback enforced). | Populate all 6 explicitly in VPS `.env` and GitHub `production` env. |
| **Resend `401`/`403` or restricted recipient** | Invalid key, unverified domain, or Preprod `onboarding@resend.dev` sent to non-owner email. | Preprod: owner email only. Prod: verify `bolpurshantifoundation.in` green in Resend (`eu-west-1`) and set `MAIL_REPLY_TO`. |
| **`prisma db seed` fails (`P2021`) or prompts `prisma@8.x`** | Migrations not applied yet, or ran plain `npx prisma` outside `apps/backend`. | `cd apps/backend`, cancel `prisma@8.x` prompt (`n`), run `npx --no-install prisma migrate deploy` then `db seed`. |
| **`P3018` / `P3009` failed migration** | Table existed outside `_prisma_migrations`. | Verify SQL matches `schema.prisma` (`IF NOT EXISTS`), run `npx --no-install prisma migrate resolve --rolled-back <name>` (or `--applied`) then `migrate deploy`. |
| **Build stops with `Killed` / `exit 137`** | Memory spike during build on `KVM 1`. | Run `pm2 stop all`, build one app at a time with `NODE_OPTIONS="--max-old-space-size=1024"`, add optional 2 GB swap (§5.2 step 3). |
| **Stuck `PROCESSING` statement job / `deferredLockBusyCount > 0`** | Runner timed out (`lock_expires_at` clears in 5 min) or admin was archiving concurrently. | Retry after 5 min in `/admin/finance/batches`; `deferredLockBusyCount` auto-clears next run. |
| **Missing patient photo after privacy move** | Legacy photo still in public bucket. | Run `npm run migrate:patient-photos -- --dry-run` then `--execute`. |
| **`Storage Usage Monitor` alert email** | Approaching `500 MB` DB or `1 GB` Storage free cap. | Check category MBs; run `invoice-retention-purge.yml` / `finance-retention-cleanup.yml` with `dry_run=true` first, or upgrade Supabase tier. |

---

### 6.7 Emergency Recovery Playbook (Plain English)

> **Your data never lives on the VPS:** records stay in **Supabase `eu-west-3`**, backups & archives stay in **Backblaze B2 `eu-central-003`**.

* **Part A — Pre-Production Down (Vercel / Railway):** Check Railway Deployments/Logs/Metrics → **Restart / Redeploy** previous green build.
* **Part B — Production VPS Down / Frozen:**
  1. hPanel → VPS → check CPU/RAM/Disk graphs → click **Reboot** → wait 2–3 min.
  2. If still down, open **Browser terminal** (or `ssh deploy@<VPS_PUBLIC_IP>`) → inspect `pm2 status; free -h; df -h; pm2 logs --lines 40 --nostream`.
  3. Recover: `pm2 flush && cd /var/www/bsf-website && (pm2 resurrect || pm2 start ecosystem.config.cjs) && pm2 reload ecosystem.config.cjs --update-env && sudo nginx -t && sudo systemctl restart nginx`.
  4. Total VPS loss: provision fresh Ubuntu 24.04 VPS, update `A` records (`@`, `www`, `admin`) in Cloudflare DNS only if IP changed, repeat §5.2 → §5.4 (**skip `prisma db seed`!**) → §5.5 → §5.6B/C. Zero data loss.
* **Part C — Supabase Outage / Paused:** Open [supabase.com/dashboard](https://supabase.com/dashboard) → click **Restore project** if paused; check [status.supabase.com](https://status.supabase.com); check DB `<500 MB` quota; restore from B2 (§6.2) only for data corruption.
* **Part D — GitHub Actions Failure:** Open failed run → check red log line → verify Environment vs Repository secret placement, PAT expiration (`GITHUB_ACTIONS_DISPATCH_TOKEN`), `:5432` URL, or B2 key permissions.
* **Part E — "Back Online?" 4-Step Check:** (1) `https://admin.bolpurshantifoundation.in/api/v1/health` shows `"db":"up"`; (2) public site loads over HTTPS; (3) `/admin` login + admissions/finance work; (4) `db-keepalive.yml` green.

---

### 6.8 `Website ON / OFF` Maintenance Mode Behaviour

There are **two separate** maintenance screens: (1) manual DB toggle (`site_availability.maintenanceMode`, `SUPER_ADMIN` only, audit-logged as `WEBSITE_MAINTENANCE_MODE_TOGGLED`, instant cache bust via `revalidateTag('settings', { expire: 0 })` + `revalidatePath('/', 'layout')`); (2) Nginx static fallback (`/maintenance.html` on HTTP `502/503/504` when `bsf-frontend` stops — never flips `maintenanceMode`).

| Surface / Failure Case | Behaviour |
| :--- | :--- |
| While `Website OFF` (`true`) | Public routes show custom Maintenance Screen; `POST /api/v1/enquiries` returns **`503`**; **`/admin`, Draft Preview (`/api/preview`), `/api/v1/health`, and all GitHub Actions workers stay 100% online.** |
| Live (`false`) & `bsf-frontend` crashes | `maintenanceMode` stays `false`; Nginx serves static `public/maintenance.html`; recovers automatically to live site. |
| Live (`false`) & `bsf-backend` glitches | `maintenanceMode` stays `false`; frontend serves `lastKnownGoodSettings` (live site). |
| `OFF` (`true`) & VPS restarts | Stays `OFF` (persisted in Supabase) until `SUPER_ADMIN` switches it back `ON`. |
| Entire VPS powers off | Connection timeout unless fronted by Cloudflare (public site shows Cloudflare error page; `admin.*` times out). |

---

## 7. LIVING DOCUMENT CHANGE LOG

| Version | Date | Author | Summary of Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-03` | Sayok | Created initial two-phase deployment plan (Vercel + Railway → dedicated VPS). |
| `1.1`–`1.21` | `2026-12-09`–`2026-12-23` | Sayok | Migrated email to Resend HTTPS API; added DB keepalive, encrypted Backblaze B2 backups (`bsf-db-backups-preprod` / `-prod`), separate Asia DB strategy, Step 64 off-VPS PDF/email workers & manual scheduler tests, Phases B–J monitoring/archival/retention cleanup (`bsf-patient-admission-archive-*`), `FINANCE_B2_ARCHIVE_RETENTION_MONTHS`, and maintenance runbooks. |
| `1.22`–`1.23` | `2026-12-24`–`2026-12-25` | Sayok | Selected **Hostinger KVM 1 (`1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth`)** on Ubuntu 24.04; hardened SSH drop-in, firewalls, swap, Node 24 LTS, PM2 logrotate, and lock/webhook verification addendum. |
| `1.24`–`1.26` | `2026-12-28` | Sayok | Confirmed Hostinger as both VPS and domain registrar; drafted initial region topology notes (subsequently corrected to Paris, France). |
| **`2.0`** | **`2026-12-29`** | Sayok | **Full sequential rewrite & latency refactor:** Corrected VPS location to **Paris, France** (no Mumbai/Asia availability); locked **Supabase `eu-west-3` (Paris)**, **new Backblaze B2 EU Central (`eu-central-003`) account** for Production (Preprod stays US East), **Cloudflare Free (`Option A2`: Public Orange-cloud + Origin CA 15-yr cert + uncached HTML; `admin.*` Grey-cloud DNS-only + Let's Encrypt)**, domain **`bolpurshantifoundation.in`** (7-day `.in` verification), Resend root apex **`bolpurshantifoundation.in`** (`eu-west-1` send / US storage + `MAIL_REPLY_TO`, no `@bolpurshantifoundation.in` mailbox), loopback `API_BASE_URL=http://127.0.0.1:4000` & `REVALIDATE_WEBHOOK_URL=http://127.0.0.1:3000/api/revalidate`, Ubuntu 24.04 Nginx `1.24.0` **`listen 443 ssl http2;`**, gzip (excluding `font/woff2`) & upstream keepalive; created [`docs/production-region-topology.md`](production-region-topology.md); merged post-changelog Addendum, removed duplicate swap/fallback/stale-migration clutter, added all 4 migrations (incl. `20261231120000_media_asset_focus_controls`), and documented Preprod-safe optimizations (`cacheLife.cms` `60/300/900`, `DashboardService` `11→3`, `admin-ui` route splitting + self-hosted fonts + `1y immutable` `/admin/assets/*`). |
| **`2.1`** | **`2026-12-29`** | Sayok | **Workflow & Nginx accuracy audit:** Corrected `BACKUP_*` secret scope from Repository → **Environment (`preprod` / `production`)** matching `db-backup.yml` & `db-restore-drill.yml`; corrected all 5 cron IST times & added `financial-statement-worker.yml`, `financial-email-worker.yml`, and `archive-recovery-drill.yml` schedule to §6.4; documented `INVOICE_RETENTION_DRY_RUN`, `BSF_MAIL_FROM` Secret scope, `ecosystem.config.cjs` env precedence, `pm2-logrotate` caps, `X-Robots-Tag` on `admin.*`, Linux bash `db:restore` block, active-VPS SSH fallback, `curl` check, `nslookup` gate before Certbot, Rocket Loader OFF warning, removed `always` on `/_next/static/` `immutable` header, removed `font/woff2` from `gzip_types`, and added B2 key-capability + search-suggestions verification items. |
| **`2.2`** | **`2026-12-29`** | Sayok | **Phase 1 Sign-Off recorded:** Marked Pre-Production Sign-Off `Approved` (`2026-12-29`) and started Phase 2 Production Deployment (`§5.1`). |
| **`2.3`** | **`2026-12-29`** | Sayok | **Added §5.8 Post-Launch Google Search Console, SEO & Local Visibility:** Inserted sequential §5.8A–§5.8H directly after §5.7 Go-Live Sign-Off (pre-submission `curl`/header checks incl. `admin.*` HTTPS `X-Robots-Tag`, `/admin/settings` SEO tab review, Cloudflare bot/cache/Rocket Loader checks, Pre-Prod `bsf-website-woad.vercel.app` indexing safeguard, GSC `Domain` TXT verification + `sitemap.xml` submission + URL Inspection, Rich Results / PageSpeed / OG checks, Google Business Profile NAP alignment, optional Bing import, timeline/troubleshooting table, and `sitemap.ts` `limit: 100` note); linked §5.8 from §5.7 and §6.5. |
| **`2.4`** | **`2026-12-30`** | Engineering | **Production Remediation Wave 7 Sync:** Added pre-flight env checklist (`CRIT-6`, `HIGH-S10`), coordinated release notes (`HIGH-S5`, `DONE-3`, `HIGH-F1`), read-only `CRIT-3` stranded-job SQL check, `--single-transaction` restore & `preprod-squash-sync.sql` guards (`CRIT-5`, `HIGH-A11`), `ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS` rotation procedure (`HIGH-A10`), daily `15 0 * * *` UTC email drain cron in §6.4 (`DONE-4`), frontend `STORAGE_PUBLIC_BASE_URL` / security headers notes (`HIGH-S8`, `HIGH-S9`), and updated `sitemap.ts` pagination note (`DONE-2`). |
| **`2.5`** | **`2026-12-30`** | Engineering | **RBAC & Video Thumbnail Hardening Sync (`HIGH-S3`, `HIGH-C3`):** Recorded `UsersRbacService` delegated separation-of-duties guards (`SUPER_ADMIN`-only assignment/revocation/deactivation) and `video-thumbnail.ts` SSRF/DNS/redirect/256 KB stream hardening in `docs/edgeCases.md` & `docs/architecturePlan.md` (zero env or deploy changes required). |
| **`2.6`** | **`2026-12-30`** | Engineering | **Wave 8 & Scoped Dispatch Sync (`DONE-51`–`DONE-64`):** Added coordinated release notes for `POST-H1`, `POST-H3`, `POST-H7`, and `DONE-63`, `skip_campaign_ensure` / scoped dispatch workflow inputs (`POST-H4`, `DONE-63`), Resend `category=statement` webhook retry scoping (`POST-H6`), `v1 → v2` statement reuse (`DONE-64`), `/api/favicon` storage host fallback (`POST-H2`), and multi-key `BSFARC01` keyring format (`POST-H8`). |
| **`2.7`** | **`2026-12-30`** | Engineering | **Batch C Medium Fixes (`DONE-65`):** Fixed 15/19 Medium items (`POST-M1`–`POST-M7`, `POST-M9`, `POST-M12`–`POST-M16`, `POST-M18`, `POST-M19`); added strictly additive migration `20261231150000_audit_logs_auth_failure_idx` (run `prisma migrate deploy` on next VPS/Railway deploy). |
