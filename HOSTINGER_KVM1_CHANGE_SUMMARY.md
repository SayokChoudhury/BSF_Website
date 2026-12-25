# BSF Website — Hostinger KVM 1 Production Target Update

**Date:** 2026-12-24  
**Target:** Hostinger KVM 1 — 1 vCPU, 4 GB RAM, 50 GB NVMe (India location if available at checkout)

## Summary

The production VPS target has been updated from the previously documented GoDaddy 1 vCPU / 2 GB RAM configuration to Hostinger KVM 1. The project remains a two-phase deployment:

- **Pre-production:** Vercel frontend + Railway backend, with the existing pre-production database and storage resources.
- **Production:** Next.js frontend and NestJS backend/Admin Portal on Hostinger KVM 1.

The hosting change does not move application data or background workloads onto the VPS. Managed PostgreSQL, Supabase Storage, Backblaze B2, Resend, and GitHub Actions-based workers remain external.

## Resource and operational guidance recorded

- Hostinger KVM 1 has one vCPU; the move provides additional RAM, not additional CPU capacity.
- Keep one PM2 fork-mode instance per application initially.
- Keep Sharp concurrency at 1.
- Keep application builds and CPU-intensive maintenance sequential.
- Keep archive/restore batches controlled; avoid running heavy batches alongside peak application traffic.
- A 2 GB swap file is documented as optional emergency protection, not as a substitute for RAM or CPU.
- Keep PostgreSQL off the VPS.
- Keep Playwright/Chromium PDF rendering, bulk email dispatch, database backups/restore drills, and scheduled maintenance workers on GitHub Actions as already designed.
- The domain does not need to be transferred. Point DNS records at the Hostinger public IP using the provider authoritative for the current nameservers.

## Files updated

1. `README.md`
2. `apps/backend/README.md`
3. `apps/backend/src/config/env.schema.ts`
4. `apps/backend/src/infrastructure/mailer/resend-mail.provider.ts`
5. `docs/architecturePlan.md`
6. `docs/context.md`
7. `docs/deploymentPlan.md`
8. `docs/edgeCases.md`
9. `docs/financial-automation/architecture.md`
10. `docs/financial-automation/deployment-runbook.md`
11. `docs/financial-automation/discovery-report.md`
12. `docs/financial-automation/troubleshooting.md`
13. `docs/implementationPlan.md`
14. `docs/problemStatement.txt`
15. `docs/todoList.txt`
16. `ecosystem.config.cjs`

## What was not changed

- No patient, admissions, finance, archive, restore, authentication, or business logic.
- No Prisma schema or database migration.
- No GitHub Actions workflow logic.
- No production secrets, credentials, or environment values.
- No production deployment was performed.

Older GoDaddy references remain only where useful as historical decision/change-log context or where GoDaddy is described as an optional existing domain registrar/DNS provider. They no longer describe the current production VPS target.

## Validation performed

- Compared the updated project against the supplied ZIP: exactly 16 project files differ.
- Confirmed the original uploaded ZIP passes `unzip -t` integrity validation.
- Ran `node --check` against the updated `ecosystem.config.cjs`; syntax check passed.
- Checked for stale active references to the old 1 vCPU / 2 GB, 3 GB swap, and 40 GB VPS assumptions; no active target references were found. Historical change-log references are intentionally retained.
- **Follow-up audit (2026-12-25):** Cleaned up the missed `1 vCPU / 2 GB RAM` comment in `apps/frontend/.env.example` and `LOW-MEMORY` heading in `apps/backend/.env.example`, synced the remaining `Low-Memory`/`max 5` wording in `docs/implementationPlan.md` and sequential-build note in `docs/todoList.txt`, and hardened the Hostinger KVM 1 / Ubuntu 24.04 provisioning commands in `docs/deploymentPlan.md` (`v1.23`: `sshd_config.d` drop-in, hPanel SSH keys & cloud firewall, idempotent swap + `sysctl.d`, IST timezone/`fail2ban`/`unattended-upgrades`, Monarx & weekly backup/snapshot notes, Nginx IPv6/`ln -sf`/`server_tokens off;`, upfront `pm2-logrotate`, and §6.2.1 C `pm2 stop all` + `127.0.0.1`).

**Not performed:** Full backend/frontend builds, unit tests, E2E tests, live VPS provisioning, DNS changes, or production integration tests. This update is limited to deployment documentation and explanatory configuration comments; it does not constitute a production readiness sign-off.
