-- Additive partial index for AuditLogsService.enforceMaxRowsCap() (POST-M9)
-- Scopes FIFO pruning of noisy auth failure rows without scanning security-critical audit records.
CREATE INDEX IF NOT EXISTS "idx_audit_logs_auth_failures_created_id_desc"
  ON "audit_logs" ("created_at" DESC, "id" DESC)
  WHERE "action" IN ('AUTH_LOGIN_FAILED', 'AUTH_LOGIN_LOCKED');
