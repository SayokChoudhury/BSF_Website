import { Injectable, Logger } from '@nestjs/common';
import type { AuditLog, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import {
  type ListAuditLogsQueryInput,
  resolveAuditDateRange,
} from './audit-logs.schemas.js';

export interface RecordAuditLogInput {
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Default FIFO retention cap for `audit_logs` (~4 MB typical, ~5.5 MB w/ bloat
 * based on measured ~819 bytes/row on PostgreSQL including indexes).
 */
export const DEFAULT_AUDIT_LOG_MAX_ROWS = 5_000;
export const MIN_AUDIT_LOG_MAX_ROWS = 100;
export const MAX_AUDIT_LOG_MAX_ROWS = 100_000;

export function resolveAuditLogMaxRows(raw?: string | number | null): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_AUDIT_LOG_MAX_ROWS;
  }
  const str = String(raw).trim();
  if (str.length === 0) {
    return DEFAULT_AUDIT_LOG_MAX_ROWS;
  }
  const parsed = Number(str);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_AUDIT_LOG_MAX_ROWS ||
    parsed > MAX_AUDIT_LOG_MAX_ROWS
  ) {
    return DEFAULT_AUDIT_LOG_MAX_ROWS;
  }
  return parsed;
}

const SENSITIVE_KEY_FRAGMENTS = [
  'password',
  'passwd',
  'token',
  'secret',
  'authorization',
  'cookie',
  'apikey',
  'api_key',
  'session',
  'phone',
  'mobile',
  'address',
  'emergencycontact',
  'psychiatric',
  'medication',
  'medical',
  'relapse',
  'remarks',
  'diagnosis',
  'message',
  'guardianemail',
  'recipientemail',
  'snapshotpayload',
  'statementhtml',
  'presignedurl',
  'signedurl',
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) =>
    normalized.includes(fragment),
  );
}

/**
 * Recursively strips passwords, tokens, secrets, and sensitive PII fields
 * from audit metadata before storing it in PostgreSQL.
 */
export function sanitizeAuditMetadata(
  value: unknown,
  depth = 0,
): Prisma.InputJsonValue | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (depth > 5) {
    return '[TRUNCATED]';
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditMetadata(item, depth + 1));
  }
  if (typeof value === 'object') {
    const output: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (isSensitiveKey(key)) {
        output[key] = '[REDACTED]';
      } else if (entry !== undefined) {
        output[key] = sanitizeAuditMetadata(entry, depth + 1);
      }
    }
    return output;
  }
  return typeof value === 'bigint' ? value.toString() : '[UNSERIALIZABLE]';
}

export const AUDIT_LOG_PRUNE_INTERVAL = 50;

/**
 * Append-only audit log service. Intentionally exposes NO update or delete methods.
 * Retention policy: noisy `AUTH_LOGIN_FAILED`/`AUTH_LOGIN_LOCKED` rows are capped in-place
 * via FIFO (`AUDIT_LOG_MAX_ROWS`, default 5,000) backed by partial index
 * `idx_audit_logs_auth_failures_created_id_desc`. Non-critical historical audit logs beyond
 * institutional retention windows should be archived/exported separately (never auto-evicted here).
 */
@Injectable()
export class AuditLogsService {
  private readonly logger = new Logger(AuditLogsService.name);
  private pruning = false;
  private writesSinceLastPrune = 0;
  private hasPrunedOnce = false;

  constructor(private readonly prisma: PrismaService) {}

  async record(input: RecordAuditLogInput): Promise<AuditLog> {
    const rawResourceId = input.resourceId ?? null;
    const isUuid = rawResourceId !== null && UUID_REGEX.test(rawResourceId);

    const baseMetadata: Record<string, unknown> = {
      ...input.metadata,
      ...(rawResourceId && !isUuid ? { resourceKey: rawResourceId } : {}),
    };

    const sanitizedMetadata =
      Object.keys(baseMetadata).length > 0
        ? sanitizeAuditMetadata(baseMetadata)
        : null;

    const created = await this.prisma.auditLog.create({
      data: {
        actorId:
          input.actorId && UUID_REGEX.test(input.actorId)
            ? input.actorId
            : null,
        actorEmail: input.actorEmail ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: isUuid ? rawResourceId : null,
        metadataJson: sanitizedMetadata ?? undefined,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
      },
    });

    await this.enforceMaxRowsCap();
    return created;
  }

  /**
   * In-place FIFO retention cap scoped to high-volume low-severity auth failure
   * entries so write floods never evict security-critical forensic logs
   * (`ADMIN_USER_*`, `ROLE_*`, `FINANCE_*`, `ADMISSION_*`, `SETTINGS_*`,
   * `PATIENT_RECORD_PERMANENTLY_DELETED`) or `pendingPdfDeletes` markers.
   * Failure-safe so pruning never breaks the caller's request or audit insert.
   */
  private async enforceMaxRowsCap(): Promise<void> {
    if (this.pruning || typeof this.prisma.$executeRaw !== 'function') {
      return;
    }
    if (this.hasPrunedOnce) {
      this.writesSinceLastPrune += 1;
      if (this.writesSinceLastPrune < AUDIT_LOG_PRUNE_INTERVAL) {
        return;
      }
    }
    this.pruning = true;
    this.hasPrunedOnce = true;
    this.writesSinceLastPrune = 0;
    try {
      const maxRows = resolveAuditLogMaxRows(process.env.AUDIT_LOG_MAX_ROWS);
      await this.prisma.$executeRaw`
        DELETE FROM "audit_logs"
        WHERE "id" IN (
          SELECT "id"
          FROM "audit_logs"
          WHERE "action" IN ('AUTH_LOGIN_FAILED', 'AUTH_LOGIN_LOCKED')
          ORDER BY "created_at" DESC, "id" DESC
          OFFSET ${maxRows}
        )
        AND NOT (COALESCE("metadata_json", '{}'::jsonb) ? 'pendingPdfDeletes')
        AND "action" NOT LIKE 'ADMIN_USER_%'
        AND "action" NOT LIKE 'ROLE_%'
        AND "action" NOT LIKE 'FINANCE_%'
        AND "action" NOT LIKE 'ADMISSION_%'
        AND "action" NOT LIKE 'SETTINGS_%'
        AND "action" <> 'PATIENT_RECORD_PERMANENTLY_DELETED'
      `;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`In-place audit log FIFO cap skipped: ${msg}`);
    } finally {
      this.pruning = false;
    }
  }

  async listAuditLogs(query: ListAuditLogsQueryInput): Promise<{
    data: AuditLog[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const createdAtRange = resolveAuditDateRange(query.from, query.to);

    const where: Prisma.AuditLogWhereInput = {
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.action
        ? { action: { contains: query.action, mode: 'insensitive' } }
        : {}),
      ...(query.resourceType
        ? {
            resourceType: {
              equals: query.resourceType.toUpperCase(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(createdAtRange ? { createdAt: createdAtRange } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [logs, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      data: logs,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }
}
