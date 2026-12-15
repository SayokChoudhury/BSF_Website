import { Injectable } from '@nestjs/common';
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

/**
 * Append-only audit log service. Intentionally exposes NO update or delete methods.
 */
@Injectable()
export class AuditLogsService {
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

    return this.prisma.auditLog.create({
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
