# Deployment & Operations Runbook (Pre-Production & Production Preparation)

> [!CAUTION]
> **Production Freeze Guard:** Never push directly to production, apply production database migrations, modify production secrets, send real patient statements, or run real guardian campaigns without explicit owner authorization.

---

## 1. Environment Matrix (Strictly Isolated)

| Layer | Local Dev | Pre-Production (Phase 1) | Production (Phase 2) |
| :--- | :--- | :--- | :--- |
| **Frontend** | Next.js `:3000` | Vercel Free | GoDaddy `1 vCPU / 2 GB` VPS (PM2 + Nginx) |
| **Backend API** | NestJS `:4000` | Railway Free | GoDaddy `1 vCPU / 2 GB` VPS (PM2 + Nginx) |
| **Database** | Docker Postgres (`bsf_db`) | Supabase Free Tier (`ap-northeast-1`, `bsf-preprod`) | Separate Free Asia DB (`bsf-prod`, `ap-south-1`/`ap-southeast-1`) |
| **Media Bucket** | RustFS `bsf-media` | `bsf-preprod-media` (`ap-northeast-1`, Milestone 11) | `bsf-prod-media` (Public CDN media + photos) |
| **Invoice Bucket (NEW)** | RustFS `bsf-invoices` *(private)* | **`bsf-preprod-invoices` (`ap-northeast-1`, STRICTLY PRIVATE)** | **`bsf-prod-invoices` (STRICTLY PRIVATE)** |
| **Background PDF/Email Worker** | Local CLI (`tsx src/workers/worker-main.ts`) | GitHub Actions (`preprod` Environment, public repo unlimited min) | GitHub Actions (`production` Environment — gated) |
| **Email Transport** | Docker Mailpit (`:1025`) | Existing **Resend Free Tier** (`re_...` pre-prod key) | Existing **Resend Free Tier** (verified custom domain) |

---

## 2. Step-by-Step Setup Checklists

### 2.1 Private Invoice Bucket Setup in Supabase Storage (No Credit Card)
1. Open your **Supabase Project** (Pre-Prod **`ap-northeast-1`**) -> **Storage** -> **New bucket**.
2. Name: `bsf-preprod-invoices` (Pre-Prod) or `bsf-prod-invoices` (Prod, kept in separate Supabase project!).
3. Ensure **Public bucket** is turned **OFF (Private)**. Keep RLS strict (`service_role` / S3 keys only; zero anonymous policies).
4. Record the Supabase Storage S3 Endpoint, Region (**`ap-northeast-1`** for Pre-Prod; region-matched for Prod), Access Key ID, and Secret Access Key safely.

### 2.2 Pre-Production Database Migration Checklist (`Phase 9` Protocol)
1. Confirm `DIRECT_URL` points to Pre-Production IPv4 Session Pooler (`:5432`, `?sslmode=require&uselibpqcompat=true`) — verify NOT production!
2. Take a fresh Step 63 encrypted `pg_dump` backup first.
3. Inspect the generated Prisma migration SQL cleanly (verify additive tables, FKs, `ON UPDATE CASCADE`, and partial unique indexes).
4. Validate migration & rollback cleanly against local disposable `bsf_test_db`.
5. Run `npx prisma migrate deploy` and `npx prisma db seed` (to seed new RBAC permissions idempotently onto `SUPER_ADMIN` and `ADMIN`).
6. Verify `/admin/finance/statements` loads cleanly in Pre-Production Admin UI.

### 2.3 GitHub Environments & Secrets Configuration
Create two GitHub Environments under **Settings -> Environments**: `preprod` and `production` (enable **Required reviewers** on `production`!). Never store real values in docs; populate:
- `BSF_DATABASE_URL` (IPv4 Session Pooler `:5432`)
- `BSF_SUPABASE_S3_ENDPOINT`, `BSF_SUPABASE_S3_REGION`, `BSF_SUPABASE_S3_ACCESS_KEY_ID`, `BSF_SUPABASE_S3_SECRET_ACCESS_KEY`
- `BSF_SUPABASE_INVOICE_BUCKET` (`bsf-preprod-invoices` / `bsf-prod-invoices`)
- `BSF_SUPABASE_MEDIA_BUCKET` (`bsf-preprod-media` / `bsf-prod-media`)
- `BSF_EMAIL_PROVIDER=resend`, `BSF_RESEND_API_KEY`, `BSF_MAIL_FROM`

And on **Backend VPS / Railway `.env`** ONLY:
- `STORAGE_INVOICE_BUCKET`
- `GITHUB_ACTIONS_DISPATCH_TOKEN` *(fine-grained PAT: single repo, Actions read/write only)*
- `GITHUB_REPOSITORY_OWNER`, `GITHUB_REPOSITORY_NAME`
- `GITHUB_STATEMENT_WORKFLOW_FILE=financial-statement-worker.yml`
- `GITHUB_EMAIL_WORKFLOW_FILE=financial-email-worker.yml`
- `RESEND_DAILY_SEND_LIMIT=90`

---

## 3. Free-Tier Consumption & Suspension Monitoring
- **Monthly Review Check (1st–3rd of Month):**
  - Check **GitHub Billing -> Actions usage**: confirm <200 min/month consumed out of 2,000 free private minutes.
  - Check **Resend Dashboard -> Usage & Logs**: verify `< 100/day` and `< 3,000/month`.
  - Check **Supabase Dashboard -> Database & Storage**: confirm `< 500 MB` DB and `< 1 GB` storage.
  - Check **Admin Portal -> `/admin/finance/batches` & `/admin/finance/delivery-logs`**: confirm `COMPLETED` batches and retry any `FAILED` deliveries cleanly.
