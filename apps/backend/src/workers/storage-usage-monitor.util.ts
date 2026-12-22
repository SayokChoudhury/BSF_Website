import { Logger } from '@nestjs/common';
import { Resend } from 'resend';
import {
  isPrivatePatientPhotoKey,
  normalizeObjectKey,
} from '../infrastructure/storage/invoice-s3.util.js';
import type { WorkerPrismaService } from './worker-prisma.service.js';

export type StorageAlertSeverity = 'OK' | 'WARNING' | 'HIGH' | 'CRITICAL';

export interface StorageUsageBucketObject {
  bucket: string;
  key: string;
  sizeBytes: number;
}

export interface StorageCategoryBreakdown {
  publicMediaBytes: number;
  patientPhotosBytes: number;
  invoicesBytes: number;
  otherBytes: number;
  totalBytes: number;
}

export interface StorageMonitorResult {
  environment: string;
  checkedAtIso: string;
  databaseBytes: number;
  databaseLimitBytes: number;
  databasePercent: number;
  databaseSeverity: StorageAlertSeverity;
  storageBreakdown: StorageCategoryBreakdown;
  storageLimitBytes: number;
  storagePercent: number;
  storageSeverity: StorageAlertSeverity;
  overallSeverity: StorageAlertSeverity;
  previousSeverity: StorageAlertSeverity;
  notificationAction: 'ALERT_SENT' | 'RECOVERY_SENT' | 'COOLDOWN_SKIPPED' | 'NONE';
  recipientCount: number;
}

export interface StorageMonitorEnvConfig {
  environment: string;
  databaseLimitMb: number;
  objectStorageLimitMb: number;
  cooldownHours: number;
  mailFrom?: string;
  resendApiKey?: string;
  extraAlertEmails?: string[];
}

export interface StorageMonitorDeps {
  listBucketObjects: (bucket: string) => Promise<StorageUsageBucketObject[]>;
  sendEmail: (input: {
    to: string[];
    subject: string;
    text: string;
    html: string;
  }) => Promise<void>;
}

const SEVERITY_RANK: Record<StorageAlertSeverity, number> = {
  OK: 0,
  WARNING: 1,
  HIGH: 2,
  CRITICAL: 3,
};

export function classifyDatabaseSeverity(percent: number): StorageAlertSeverity {
  if (percent >= 90) return 'CRITICAL';
  if (percent >= 80) return 'HIGH';
  if (percent >= 70) return 'WARNING';
  return 'OK';
}

export function classifyObjectStorageSeverity(
  percent: number,
): StorageAlertSeverity {
  if (percent >= 80) return 'CRITICAL';
  if (percent >= 70) return 'HIGH';
  if (percent >= 60) return 'WARNING';
  return 'OK';
}

export function maxSeverity(
  a: StorageAlertSeverity,
  b: StorageAlertSeverity,
): StorageAlertSeverity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

export function categorizeStorageObjects(
  objects: StorageUsageBucketObject[],
  mediaBucket?: string,
  _invoiceBucket?: string,
): StorageCategoryBreakdown {
  const seen = new Set<string>();
  const breakdown: StorageCategoryBreakdown = {
    publicMediaBytes: 0,
    patientPhotosBytes: 0,
    invoicesBytes: 0,
    otherBytes: 0,
    totalBytes: 0,
  };

  for (const obj of objects) {
    const key = normalizeObjectKey(obj.key);
    const dedupeKey = `${obj.bucket}::${key}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    const bytes = Math.max(0, Number(obj.sizeBytes) || 0);
    breakdown.totalBytes += bytes;

    if (
      isPrivatePatientPhotoKey(key) ||
      key.startsWith('admissions/patients/')
    ) {
      breakdown.patientPhotosBytes += bytes;
    } else if (key.startsWith('invoices/')) {
      breakdown.invoicesBytes += bytes;
    } else if (
      key.startsWith('media/') ||
      (mediaBucket && obj.bucket === mediaBucket)
    ) {
      breakdown.publicMediaBytes += bytes;
    } else {
      breakdown.otherBytes += bytes;
    }
  }

  return breakdown;
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function normalizeSeverityString(raw: string | undefined): StorageAlertSeverity {
  if (raw === 'WARNING' || raw === 'HIGH' || raw === 'CRITICAL') {
    return raw;
  }
  return 'OK';
}

export async function runStorageUsageMonitor(
  prisma: WorkerPrismaService,
  buckets: { mediaBucket?: string; invoiceBucket?: string },
  config: StorageMonitorEnvConfig,
  deps: StorageMonitorDeps,
  logger = new Logger('StorageUsageMonitor'),
): Promise<StorageMonitorResult> {
  const now = new Date();

  const dbSizeRows = await prisma.$queryRaw<Array<{ size_bytes: bigint | number | string }>>`
    SELECT pg_database_size(current_database()) AS size_bytes
  `;
  const rawDbBytes = dbSizeRows[0]?.size_bytes ?? 0;
  const databaseBytes =
    typeof rawDbBytes === 'bigint' ? Number(rawDbBytes) : Number(rawDbBytes) || 0;

  const uniqueBuckets = [
    ...new Set(
      [buckets.mediaBucket, buckets.invoiceBucket].filter(
        (b): b is string => Boolean(b && b.trim()),
      ),
    ),
  ];

  const allObjects: StorageUsageBucketObject[] = [];
  for (const bucket of uniqueBuckets) {
    const objs = await deps.listBucketObjects(bucket);
    allObjects.push(...objs);
  }

  const storageBreakdown = categorizeStorageObjects(
    allObjects,
    buckets.mediaBucket,
    buckets.invoiceBucket,
  );

  const databaseLimitBytes = Math.max(1, config.databaseLimitMb) * 1024 * 1024;
  const storageLimitBytes =
    Math.max(1, config.objectStorageLimitMb) * 1024 * 1024;

  const databasePercent =
    Math.round((databaseBytes / databaseLimitBytes) * 10_000) / 100;
  const storagePercent =
    Math.round((storageBreakdown.totalBytes / storageLimitBytes) * 10_000) / 100;

  const databaseSeverity = classifyDatabaseSeverity(databasePercent);
  const storageSeverity = classifyObjectStorageSeverity(storagePercent);
  const overallSeverity = maxSeverity(databaseSeverity, storageSeverity);

  const prevState = await prisma.systemStorageAlertState.findUnique({
    where: { environment: config.environment },
  });
  const previousSeverity = normalizeSeverityString(prevState?.lastSeverity);

  const cooldownMs = Math.max(1, config.cooldownHours) * 60 * 60 * 1000;
  const lastAlertMs = prevState?.lastAlertSentAt?.getTime() ?? 0;
  const withinCooldown = now.getTime() - lastAlertMs < cooldownMs;

  let shouldSendAlert = false;
  let shouldSendRecovery = false;

  if (overallSeverity === 'OK') {
    if (previousSeverity !== 'OK') {
      shouldSendRecovery = true;
    }
  } else {
    const escalated =
      SEVERITY_RANK[overallSeverity] > SEVERITY_RANK[previousSeverity];
    if (escalated || !withinCooldown) {
      shouldSendAlert = true;
    }
  }

  let notificationAction: StorageMonitorResult['notificationAction'] =
    overallSeverity !== 'OK' ? 'COOLDOWN_SKIPPED' : 'NONE';
  let recipientCount = 0;

  if (shouldSendAlert || shouldSendRecovery) {
    const superAdmins = await prisma.adminUser.findMany({
      where: {
        isActive: true,
        roleAssignments: { some: { role: { name: 'SUPER_ADMIN' } } },
      },
      select: { email: true },
    });
    const recipients = [
      ...new Set(
        [
          ...superAdmins.map((u) => u.email),
          ...(config.extraAlertEmails ?? []),
        ]
          .map((e) => e.trim())
          .filter(Boolean),
      ),
    ];

    if (recipients.length > 0) {
      const subject = shouldSendRecovery
        ? `[BSF ${config.environment.toUpperCase()}] RESOLVED: Supabase DB & Storage Usage Returned to OK`
        : `[BSF ${config.environment.toUpperCase()}] ${overallSeverity}: Supabase Storage Usage Threshold Alert`;

      const text = [
        `Environment: ${config.environment}`,
        `Checked At (UTC): ${now.toISOString()}`,
        `Overall Status: ${overallSeverity} (Previous: ${previousSeverity})`,
        '',
        `PostgreSQL Database: ${formatMb(databaseBytes)} MB / ${String(config.databaseLimitMb)} MB (${String(databasePercent)}%) [${databaseSeverity}]`,
        `Object Storage Total: ${formatMb(storageBreakdown.totalBytes)} MB / ${String(config.objectStorageLimitMb)} MB (${String(storagePercent)}%) [${storageSeverity}]`,
        `  - Public Media: ${formatMb(storageBreakdown.publicMediaBytes)} MB`,
        `  - Patient Photographs: ${formatMb(storageBreakdown.patientPhotosBytes)} MB`,
        `  - Invoices: ${formatMb(storageBreakdown.invoicesBytes)} MB`,
        `  - Other: ${formatMb(storageBreakdown.otherBytes)} MB`,
      ].join('\n');

      const html = `
        <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.5;color:#1A2423;max-width:640px;">
          <h2 style="color:#1E5F5B;margin:0 0 8px 0;">Bolpur Shanti Foundation — Supabase Quota Monitor</h2>
          <p style="font-size:13px;color:#4A5D5B;margin:0 0 14px 0;">
            Environment: <strong>${config.environment}</strong> · Status: <strong>${overallSeverity}</strong>
          </p>
          <table style="width:100%;border-collapse:collapse;border:1px solid #D8E3E1;font-size:13px;">
            <tr style="background:#F4F7F6;">
              <th style="padding:8px 12px;text-align:left;">Resource</th>
              <th style="padding:8px 12px;text-align:right;">Usage</th>
              <th style="padding:8px 12px;text-align:right;">Percent</th>
              <th style="padding:8px 12px;text-align:right;">Status</th>
            </tr>
            <tr style="border-top:1px solid #E5ECEA;">
              <td style="padding:8px 12px;">PostgreSQL Database</td>
              <td style="padding:8px 12px;text-align:right;">${formatMb(databaseBytes)} / ${String(config.databaseLimitMb)} MB</td>
              <td style="padding:8px 12px;text-align:right;">${String(databasePercent)}%</td>
              <td style="padding:8px 12px;text-align:right;font-weight:700;">${databaseSeverity}</td>
            </tr>
            <tr style="border-top:1px solid #E5ECEA;">
              <td style="padding:8px 12px;">Object Storage Total</td>
              <td style="padding:8px 12px;text-align:right;">${formatMb(storageBreakdown.totalBytes)} / ${String(config.objectStorageLimitMb)} MB</td>
              <td style="padding:8px 12px;text-align:right;">${String(storagePercent)}%</td>
              <td style="padding:8px 12px;text-align:right;font-weight:700;">${storageSeverity}</td>
            </tr>
          </table>
          <ul style="font-size:12px;color:#4A5D5B;margin-top:12px;">
            <li>Public Media: ${formatMb(storageBreakdown.publicMediaBytes)} MB</li>
            <li>Patient Photographs: ${formatMb(storageBreakdown.patientPhotosBytes)} MB</li>
            <li>Invoices: ${formatMb(storageBreakdown.invoicesBytes)} MB</li>
            <li>Other: ${formatMb(storageBreakdown.otherBytes)} MB</li>
          </ul>
        </div>
      `;

      await deps.sendEmail({
        to: recipients,
        subject,
        text,
        html,
      });
      recipientCount = recipients.length;
      notificationAction = shouldSendRecovery ? 'RECOVERY_SENT' : 'ALERT_SENT';
    }
  }

  await prisma.systemStorageAlertState.upsert({
    where: { environment: config.environment },
    create: {
      environment: config.environment,
      lastSeverity: overallSeverity,
      lastDbBytes: BigInt(Math.round(databaseBytes)),
      lastStorageBytes: BigInt(Math.round(storageBreakdown.totalBytes)),
      lastCheckedAt: now,
      ...(shouldSendAlert ? { lastAlertSentAt: now } : {}),
      ...(shouldSendRecovery ? { lastRecoverySentAt: now } : {}),
    },
    update: {
      lastSeverity: overallSeverity,
      lastDbBytes: BigInt(Math.round(databaseBytes)),
      lastStorageBytes: BigInt(Math.round(storageBreakdown.totalBytes)),
      lastCheckedAt: now,
      ...(shouldSendAlert ? { lastAlertSentAt: now } : {}),
      ...(shouldSendRecovery ? { lastRecoverySentAt: now } : {}),
    },
  });

  logger.log(
    `Storage monitor completed env=${config.environment} dbPct=${String(databasePercent)} storagePct=${String(storagePercent)} severity=${overallSeverity} action=${notificationAction}`,
  );

  return {
    environment: config.environment,
    checkedAtIso: now.toISOString(),
    databaseBytes,
    databaseLimitBytes,
    databasePercent,
    databaseSeverity,
    storageBreakdown,
    storageLimitBytes,
    storagePercent,
    storageSeverity,
    overallSeverity,
    previousSeverity,
    notificationAction,
    recipientCount,
  };
}

export async function sendAlertViaResend(input: {
  apiKey: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const client = new Resend(input.apiKey.trim());
  for (const recipient of input.to) {
    const { error } = await client.emails.send({
      from: input.from,
      to: [recipient],
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
    if (error) {
      throw new Error(`Resend storage alert error: ${error.message}`);
    }
  }
}
