# Production Region Topology, Latency & Privacy Decision Record

> **Status:** Decisions Locked (`2026-12-29`) · Pre-Production Active (`Vercel + Railway + Supabase ap-northeast-1 + Backblaze B2 US East`) · Production Provisioning In Progress (`§5.1`, `§5.2`, `§5.3A–D`, `§5.4`, `§5.5`, `§5.6A–C` Complete; `bsf-prod` ref `zeorfbyduznlqxdezlep`; B2 `eu-central-003`; Cloudflare `Active` + `Full (strict)` Origin CA live; Resend `eu-west-1` `Verified` + webhook live; `admin.*` Let's Encrypt live; §5.7 verification next)
> **Related Runbook:** [`deploymentPlan.md`](deploymentPlan.md)

---

## 1. Locked Provider & Geography Map

All Production visitors and Admin Portal staff connect from **Kolkata / Bolpur, West Bengal, India**. Because Hostinger KVM 1 currently offers **no Mumbai or other Asian regions** on the account's Change Location screen, the entire Production compute, primary database, object storage, and backup/archive layer is **co-located inside Europe (France + Netherlands)** to avoid severe Europe↔Asia query multiplication.

| Component | Environment | Provider & Confirmed Region | Role & Key Setting | Data Processing / Storage Note |
| :--- | :--- | :--- | :--- | :--- |
| **Hostinger KVM 1 VPS** | Production | **Hostinger — Paris, France** (`1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth`) | Next.js Public Frontend (`:3000`), NestJS API + Admin UI (`:4000`), Nginx `1.24.0`, PM2 | Processes all HTTP requests, API calls, enquiries, patient records, and private photo proxies in France. |
| **Domain Registrar** | Production | **Hostinger — `bolpurshantifoundation.in`** | Registration, renewal, account 2FA, `.in` contact verification (`verified`, exp. `2027-12-28`) | Authoritative DNS delegated to Cloudflare Free (`joel.ns.cloudflare.com` / `mimi.ns.cloudflare.com`, `Active` `2026-12-29`). No mailbox hosted on `@bolpurshantifoundation.in`. |
| **Edge CDN & Authoritative DNS** | Production | **Cloudflare Free (`$0`, no card — Option A2)** | **Orange-cloud (Proxied):** `bolpurshantifoundation.in` & `www` (`Full (strict)`, 15-yr Origin CA cert live `2026-12-29`; HTML `DYNAMIC` / static `HIT`/`REVALIDATED`; Rocket Loader & Bot Fight Mode `OFF`). **Grey-cloud (DNS-only):** `admin.bolpurshantifoundation.in` (Let's Encrypt Certbot live `2026-12-29`, HTTP/2, global `server_tokens off`, `X-Robots-Tag: noindex, nofollow`, `certbot.timer` active). | **Zero patient/enquiry/medical/admin traffic passes through Cloudflare.** Public HTML/static assets served via Cloudflare's global edge (live traffic tested from India routed to Mumbai `-BOM`; Free-plan Anycast ISP peering is not guaranteed to hit Kolkata `-CCU`). |
| **PostgreSQL + Object Storage** | Production (`bsf-prod`) | **Supabase Free Tier — West EU (Paris), `eu-west-3`** *(no card; slot #2 of 2 active free projects; ref `zeorfbyduznlqxdezlep`)* | PostgreSQL via **IPv4 Session Pooler (`aws-0-eu-west-3.pooler.supabase.com:5432`)**, public `bsf-prod-media`, private `bsf-prod-invoices` (`patient-photos/` + PDFs). S3 endpoint: `https://zeorfbyduznlqxdezlep.storage.supabase.co/storage/v1/s3`. Data API **OFF**, auto-grant API **OFF**, auto-RLS **ON** (`postgres` verified `BYPASSRLS = true`). | DB, Auth metadata, and Storage objects all reside in `eu-west-3` (France). Support/telemetry/billing metadata may be processed outside the region. |
| **Backups & Archives** | Production | **New dedicated Backblaze B2 account — EU Central (Amsterdam), `eu-central-003`** *(no card; 10 GB free)* | Private `bsf-db-backups-prod` (DB `.dump.enc`) + private `bsf-patient-admission-archive-prod` (admission `.sql.zst.enc`, sidecars, `finance-ledger.json.enc`). Endpoint: `https://s3.eu-central-003.backblazeb2.com`. | Permanently locked to EU Central at account creation. Both Production buckets share the same EU Central endpoint/region. Isolated from Pre-Prod's US East account and 10 GB free quota. |
| **Transactional Email** | Production | **Resend Free (`$0`, no card; 3,000/mo, 100/day, up to 3 domains)** | Verified root apex **`bolpurshantifoundation.in`** (**`Verified` `2026-12-29`**, Resend Forge CNAMEs `rsend` / `send` + DKIM); sending region **`eu-west-1` (Ireland)**; key `bsf-prod-email` restricted to `bolpurshantifoundation.in`; webhook live at `https://admin.bolpurshantifoundation.in/api/v1/webhooks/email/resend` (5 events, Svix-verified `401` on unsigned `POST`; replaced Pre-Prod's 1 free slot); `MAIL_FROM=notifications@bolpurshantifoundation.in`; `MAIL_REPLY_TO=<monitored_inbox>`. | **Important:** Sending region (`eu-west-1`) only routes dispatch. Resend stores **all customer data** (metadata, message content, delivery logs, webhooks) **exclusively in the United States**. |
| **Off-VPS Workers & CI** | Both | **GitHub Actions (`ubuntu-latest`, public repo)** | Nightly `pg_dump`, monthly restore drill, Playwright/qpdf PDF rendering (`CONCURRENCY=1`), email campaigns, retention purges, storage monitor. | Execution region is not pinned by this project. Workers transiently hold decrypted DB dumps or patient PDFs on ephemeral runners before encrypting/uploading/cleaning `/tmp`. Zero-PII stdout logs and zero Artifacts do not eliminate transient processing. |
| **Pre-Production Stack** | Pre-Prod *(unchanged)* | **Vercel + Railway + Supabase `ap-northeast-1` (Tokyo) + existing Backblaze B2 US East (`us-east-005`)** | Staging/QA validation (`bsf-preprod`, slot #1 of 2 active Supabase free projects). | Never shares DB, buckets, B2 account, keys, or secrets with Production. |

---

## 2. Why This Topology Minimizes Latency

1. **Co-located Compute + DB (`Paris VPS` ↔ `Supabase eu-west-3`):**
   * NestJS is the database client, not the browser. Placing Supabase in Mumbai/Singapore/Tokyo while the VPS resides in Paris would multiply Europe↔Asia latency across every auth check, query, and private photo proxy.
   * Same-city placement (`Paris` ↔ `eu-west-3`) keeps DB round trips local (typical estimate ~1–5 ms — verify live via Section 3) so a visitor/admin in Kolkata pays the India↔France hop **once per HTTP request**, not once per SQL query.
2. **Co-located Archive/Restore (`Paris VPS` ↔ `Backblaze B2 eu-central-003`):**
   * Nightly DB backups run asynchronously on GitHub Actions, **but** Admin-triggered **Archive Dossier** and **Restore** run synchronously on the Paris VPS with `PutObject` + `HeadObject` + streaming `GetObject` SHA-256 read-back + versioned `DeleteObject`.
   * Amsterdam (`eu-central-003`) avoids transatlantic US East round trips (typical estimate ~10–15 ms vs ~85–110 ms) and gives Production its own isolated `10 GB` free B2 quota.
3. **Loopback Internal Calls (`API_BASE_URL=http://127.0.0.1:4000`, `REVALIDATE_WEBHOOK_URL=http://127.0.0.1:3000/api/revalidate`):**
   * Eliminates external DNS, Cloudflare, TLS, and Nginx hairpin round trips between Next.js and NestJS on the single VPS.
4. **Cloudflare Free Option A2 (Edge Static Caching Without Patient Data Exposure):**
   * Public site static assets (`/_next/static/*`, `/images/*`) cache at Cloudflare's edge. HTML stays uncached so CMS **Publish** and **`Website ON/OFF`** remain instant via Next.js ISR.
   * `admin.bolpurshantifoundation.in` stays **DNS-only (Grey-cloud)** so enquiry/patient/medical payloads bypass Cloudflare entirely, Cloudflare's **125-second proxy read timeout (`Error 524`)** / **30-second write timeout** never interrupt large Archive/Restore operations, and NestJS receives the real visitor IP directly (`TRUST_PROXY_HOPS=1`).
5. **Application Optimizations (Preprod-Safe):**
   * `next.config.ts` `cacheLife.cms` raised to `stale: 60, revalidate: 300, expire: 900` (15-min ceiling; on-demand revalidation remains instant).
   * `DashboardService` consolidated from **11 queries → 3 queries** so `/admin/dashboard` never queues across `PG_POOL_MAX=5`.
   * Admin UI route-level `React.lazy()` splitting (eliminates single `1.50 MiB` JS download on `/admin/login`), self-hosted `latin` fonts (`@fontsource/inter`, `@fontsource/plus-jakarta-sans`), and `Cache-Control: public, max-age=31536000, immutable` for `/admin/assets/*`.

---

## 3. Post-Creation Latency Verification Commands (Run From Live Paris VPS)

Run once after provisioning the Paris VPS and `bsf-prod` (`eu-west-3`), using non-patient test data. Record timestamp, region, median/p95, and errors in your private deployment handover. *(All RTT estimates above must be replaced with real measured figures here.)*

```bash
sudo apt-get update && sudo apt-get install -y postgresql-client netcat-openbsd curl mtr-tiny

# 1) TCP reachability to the exact Session Pooler host from Supabase Dashboard -> Connect
nc -vz <SUPABASE_POOLER_HOST> 5432

# 2) Repeated TLS PostgreSQL round trips (Paris VPS -> Supabase eu-west-3)
for i in $(seq 1 10); do
  /usr/bin/time -f "elapsed=%e sec" \
    psql "$DATABASE_URL" -XAtqc 'SELECT 1' >/dev/null || echo "DB_TEST_FAILED=$i"
done

# 3) DNS/TCP/TLS/total timing to the recommended Supabase direct S3 endpoint
curl -sS -o /dev/null -w \
  'DNS=%{time_namelookup}s TCP=%{time_connect}s TLS=%{time_appconnect}s TOTAL=%{time_total}s\n' \
  "https://<PROD_PROJECT_REF>.storage.supabase.co/storage/v1/s3"

# 4) DNS/TCP/TLS/total timing to Backblaze B2 EU Central S3 endpoint
curl -sS -o /dev/null -w \
  'DNS=%{time_namelookup}s TCP=%{time_connect}s TLS=%{time_appconnect}s TOTAL=%{time_total}s\n' \
  "https://s3.eu-central-003.backblazeb2.com"

# 5) Optional TCP route diagnostic
sudo mtr -T -P 5432 -rwzc 20 <SUPABASE_POOLER_HOST>
```

Also measure end-to-end synthetic journeys from a representative **Kolkata / Bolpur** broadband and mobile connection (p50/p95): public homepage cold load, public `/enquire` submit, Admin login, `/admin/dashboard`, admissions search, private patient photo load, media upload, presigned invoice PDF download, and a controlled B2 Archive → Restore round trip.

### Measured Production Baseline Results (`2026-12-29`)

Source: Hostinger KVM 1 Paris VPS (`191.45.19.210`).

| Check | Target | Measured Result | Notes |
| :--- | :--- | :--- | :--- |
| TCP `:5432` | `aws-0-eu-west-3.pooler.supabase.com` (`15.188.134.6`) | **Succeeded** | IPv4 Session Pooler reachable from Paris VPS. |
| `psql` TLS + `BYPASSRLS` | `postgres.zeorfbyduznlqxdezlep` (`?sslmode=require`) | **`postgres\|t`** | Confirms `postgres` bypasses auto-enabled RLS. *(Omit `&uselibpqcompat=true` for Ubuntu 24.04 `psql`; retain it in `.env`.)* |
| Established SQL RTT (`\timing on`) | `SELECT 1` (3 consecutive runs) | **`10.021 ms`, `9.895 ms`, `9.808 ms`** | Co-located Paris VPS ↔ Supabase `eu-west-3`. |
| Direct S3 HTTPS probe | `https://zeorfbyduznlqxdezlep.storage.supabase.co/storage/v1/s3` | **`HTTP=403`** · DNS `6.644 ms` · TCP `7.615 ms` · TLS `23.337 ms` · Total `78.049 ms` | `403` expected for unauthenticated request without SigV4. |
| Backblaze B2 S3 HTTPS probe | `https://s3.eu-central-003.backblazeb2.com` | **`HTTP=403`** · DNS `1.228 ms` · TCP `11.184 ms` · TLS `26.796 ms` · Total `36.909 ms` | `403` expected for unauthenticated request without SigV4. Co-located Paris VPS ↔ B2 EU Central (`eu-central-003`). |

---

## 4. Known Free-Tier Operational Risks & Go-Live Gates

| Risk / Gap | Verified Current Limit / Fact | Mitigation / Required Gate |
| :--- | :--- | :--- |
| **Supabase Free Tier** | `500 MB` DB, `1 GB` file storage, **`5 GB` uncached + `5 GB` cached egress** (independent quotas across DB, Storage, Auth, Realtime, Edge Functions), max **2 active projects** (`bsf-preprod` + `bsf-prod`), auto-pause after **1 week** inactivity, **no automatic daily backups**, no SLA. | Keep `db-keepalive.yml` (12h, `07:41 AM/PM IST`), `db-backup.yml` (daily `01:47 AM IST`, `5 daily + 1 monthly`), and `storage-usage-monitor.yml` (daily `08:07 AM IST`). Reassess upgrading to Supabase Pro before heavy clinical dependence. |
| **Supabase Storage Object Bytes Not Backed Up by `pg_dump`** | PostgreSQL dumps capture `storage.objects` **metadata only** — **not** actual uploaded media files, patient photos, or live invoice PDFs. | **Go-live gate:** Implement and restore-test an independent private, encrypted, checksummed export of `bsf-prod-media` and `bsf-prod-invoices` file bytes before live patient photos and financial PDFs become operationally irreplaceable. |
| **Backblaze B2 Free Tier** | First **`10 GB`** always free per account; free downloads up to **3× average monthly stored**; permanent region lock per account. | Separate EU Central Prod account isolates Prod's `10 GB` quota from Preprod's US East account. Keep Lifecycle = **Keep only the last version of the file** and Object Lock = **Disabled**. |
| **Resend Free Tier** | `3,000`/month, `100`/day (midnight UTC reset), up to **`3`** verified domains, no card. | `RESEND_DAILY_SEND_LIMIT=90` auto-defers recipients #91+ across UTC midnight. |
| **Cloudflare Free Tier** | `100 MB` max upload, **125 s** proxy read timeout (`Error 524`), **30 s** proxy write timeout, up to `10` Cache Rules. | `admin.*` stays **Grey-cloud (DNS-only)** so `Error 524` / write timeout never affect Admin workflows or Archive/Restore. |
| **Hostinger Single-vCPU (`KVM 1`)** | `1 vCPU / 4 GB RAM / 50 GB NVMe / 4 TB bandwidth`; free automated weekly backups (retains 2 latest) + manual snapshots. | Single PM2 fork instance per app, `SHARP_CONCURRENCY=1`, sequential builds (`pm2 stop all` first), optional 2 GB emergency swap, off-VPS PDF/backup workers. |

---

## 5. Cross-Border Privacy & Processor Review Register

The platform processes **patient admissions, addiction/medical/psychological details, guardian contacts, patient photographs, and financial records**. Map and review every processor below (current DPA, subprocessors, retention, breach notice, deletion, and international-transfer safeguards) with Indian legal counsel **before migrating real patient records**:

1. **Hostinger (Paris, France)** — API, SSR, Admin UI, transient request processing, private photo proxying, Hostinger weekly VPS backups.
2. **Supabase (`eu-west-3`, Paris, France)** — PostgreSQL database, Auth metadata, public media, private patient photos and invoice PDFs (plus global account/billing/support/telemetry).
3. **Backblaze B2 (`eu-central-003`, Amsterdam, Netherlands)** — Client-side AES-256-GCM encrypted DB backups and admission/finance archives. *(Note: encryption protects payload bytes, **not** object keys, filenames, sizes, or access metadata — review patient-name/ID-bearing object keys during legal review and consider opaque keys later if required.)*
4. **Resend (Sending: `eu-west-1` Ireland; Storage: United States)** — Outbound enquiry alerts, password resets, and guardian statement emails with attached PDFs (plus onward recipient mail providers: Gmail, Yahoo, Rediffmail, Hotmail, custom).
5. **GitHub Actions (Execution region not pinned)** — CI, keepalive, encrypted DB backups, PDF rendering, email dispatch, and retention/reconcile workers.
6. **Cloudflare Free (Public site only — Option A2)** — Public pages and static assets only; **no** enquiry, patient, medical, or admin portal traffic traverses Cloudflare.

> **Legal note:** Applicability of India's Digital Personal Data Protection (DPDP) Act/Rules (staged commencement) and SPDI Rules 2011 for sensitive personal data transfers outside India must be confirmed by Indian legal counsel for the Foundation's exact entity type and consent flows. Do not assume any foreign jurisdiction is automatically approved or prohibited.
