import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AdmissionArchiveStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
  type Prisma,
} from '../../generated/prisma/client.js';
import { AdmissionArchiveStorageService } from '../../infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import {
  isPrivatePatientPhotoKey,
  normalizeObjectKey,
  resolveMediaKeyFromUrlOrKey,
  sanitizeKeySegment,
} from '../../infrastructure/storage/invoice-s3.util.js';
import { ObjectStorageService } from '../../infrastructure/storage/object-storage.service.js';
import { sanitizeWorkerError } from '../../workers/queue-backoff.util.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import {
  AdmissionArchiveLockService,
  type ArchiveLockHandle,
} from './admission-archive-lock.service.js';
import {
  hashPatientId,
  parsePatientIdYearSeq,
} from './patient-id.util.js';
import type {
  PermanentDeletePatientInput,
  PermanentDeletePatientResponse,
} from './dto/patient-deletion.dto.js';

function matchesExactPatientFolder(
  objectKey: string,
  patientFolders: ReadonlySet<string>,
  safePatientIds?: ReadonlySet<string>,
): boolean {
  const segments = normalizeObjectKey(objectKey).split('/');
  for (const segment of segments) {
    if (patientFolders.has(segment)) {
      return true;
    }
    if (safePatientIds) {
      for (const safeId of safePatientIds) {
        if (segment.endsWith(`_${safeId}`)) {
          return true;
        }
      }
    }
  }
  return false;
}

function buildPatientFolderSet(
  patientNames: ReadonlySet<string>,
  patientIds: ReadonlySet<string>,
): Set<string> {
  const folders = new Set<string>();
  for (const name of patientNames) {
    const safeName = sanitizeKeySegment(name, 'Patient', 60);
    for (const id of patientIds) {
      const safeId = sanitizeKeySegment(id, 'ID', 40);
      folders.add(`${safeName}_${safeId}`);
    }
  }
  return folders;
}

function resolveActiveEnvironmentName(
  env: NodeJS.ProcessEnv = process.env,
): 'preprod' | 'production' {
  const explicit = env.BSF_ACTIVE_TARGET_ENVIRONMENT?.trim().toLowerCase();
  if (explicit === 'production') return 'production';
  if (explicit === 'preprod' || explicit === 'pre-prod') return 'preprod';
  const bucket = env.ADMISSION_ARCHIVE_S3_BUCKET?.trim().toLowerCase() ?? '';
  if (bucket.includes('prod') && !bucket.includes('preprod')) {
    return 'production';
  }
  return env.NODE_ENV === 'production' ? 'production' : 'preprod';
}

function extractOrphanedB2Keys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const keys: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim().length > 0) {
      keys.push(item.trim());
    }
  }
  return keys;
}

@Injectable()
export class PatientDeletionService {
  private readonly logger = new Logger(PatientDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorageService,
    private readonly archiveStorage: AdmissionArchiveStorageService,
    private readonly auditLogs: AuditLogsService,
    private readonly archiveLock: AdmissionArchiveLockService,
  ) {}

  /**
   * Permanently deletes an entire patient record (active, discharged, or archived)
   * across all PostgreSQL tables, private invoice/photo storage, and encrypted
   * Backblaze B2 archives/finance-retention objects.
   *
   * Safety guarantees:
   * 1. Runs under global PostgreSQL advisory lock (`PATIENT_PURGE`).
   * 2. Requires exact Patient Full Name confirmation + explicit acknowledgment.
   * 3. Deletes & independently verifies ALL storage objects FIRST before removing
   *    any database rows (fail-closed: zero invisible orphaned files on S3/B2 failure).
   * 4. Deletes ALL DB rows in one atomic FK-safe transaction and prunes/recalculates
   *    affected `invoice_batches` and `email_campaigns`.
   * 5. Independently verifies 0 rows remain across every patient-bearing table.
   * 6. Appends a single zero-PII `PATIENT_RECORD_PERMANENTLY_DELETED` audit log.
   */
  async permanentlyDeletePatient(
    rawPatientId: string,
    input: PermanentDeletePatientInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PermanentDeletePatientResponse> {
    return this.archiveLock.withLockOrThrow(
      'PATIENT_PURGE',
      (lock) =>
        this.permanentlyDeletePatientUnlocked(
          rawPatientId,
          input,
          actor,
          clientInfo,
          lock,
        ),
      'PREPARING',
    );
  }

  /**
   * Executes zero-trace permanent patient deletion under an already-owned global
   * advisory lock (used directly by `permanentlyDeletePatient` and single-episode
   * delegation from `AdmissionEpisodesService.deleteEpisodeById`).
   */
  async permanentlyDeletePatientUnlocked(
    rawPatientId: string,
    input: PermanentDeletePatientInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
    lock: ArchiveLockHandle | null,
  ): Promise<PermanentDeletePatientResponse> {
    const patientId = rawPatientId.trim();
    const run = async (
      activeLock: ArchiveLockHandle | null,
    ): Promise<PermanentDeletePatientResponse> => {
      await activeLock?.setStage('PREPARING');

      const eqPatientIdInsensitive = {
        equals: patientId,
        mode: 'insensitive' as const,
      };
      // 1. Discover every DB record associated with this patientId (case-insensitive)
      const [
        profiles,
        admissions,
        episodes,
        archiveIndexes,
        archiveOps,
      ] = await Promise.all([
        this.prisma.patientFinanceProfile.findMany({
          where: { patientId: eqPatientIdInsensitive },
          select: {
            id: true,
            patientId: true,
            patientName: true,
            patientPhotoKey: true,
            patientPhotoUrl: true,
          },
        }),
        this.prisma.patientAdmission.findMany({
          where: { patientId: eqPatientIdInsensitive },
          select: {
            patientName: true,
            patientId: true,
            patientAccountId: true,
            patientPhotoKey: true,
            patientPhotoUrl: true,
          },
        }),
        this.prisma.admissionEpisode.findMany({
          where: { patientId: eqPatientIdInsensitive },
          select: {
            id: true,
            patientId: true,
            patientAccountId: true,
            patientName: true,
          },
        }),
        this.prisma.patientArchiveIndex.findMany({
          where: { patientId: eqPatientIdInsensitive },
          select: {
            id: true,
            patientId: true,
            patientAccountId: true,
            patientName: true,
            archiveStatus: true,
            archiveBucket: true,
            archiveKey: true,
            sidecarKey: true,
          },
        }),
        this.prisma.admissionArchiveOperation.findMany({
          where: { patientId: eqPatientIdInsensitive },
          select: {
            id: true,
            patientId: true,
            patientAccountId: true,
            patientName: true,
            archiveId: true,
            orphanedB2Keys: true,
          },
        }),
      ]);

      if (
        profiles.length === 0 &&
        admissions.length === 0 &&
        episodes.length === 0 &&
        archiveIndexes.length === 0 &&
        archiveOps.length === 0
      ) {
        throw new NotFoundException(
          `No patient record was found for Patient ID "${patientId}".`,
        );
      }

      const inFlightArchive = archiveIndexes.find(
        (row) =>
          row.archiveStatus === AdmissionArchiveStatus.ARCHIVING ||
          row.archiveStatus === AdmissionArchiveStatus.RESTORE_PENDING,
      );
      if (inFlightArchive) {
        throw new ConflictException(
          `Cannot permanently delete patient "${patientId}" while an archive or restore operation is in progress or awaiting reconciliation (${inFlightArchive.archiveStatus}). Wait for it to finish or reconcile before retrying.`,
        );
      }

      const canonicalName =
        admissions[0]?.patientName ??
        profiles[0]?.patientName ??
        archiveIndexes[0]?.patientName ??
        episodes[0]?.patientName ??
        archiveOps[0]?.patientName ??
        '';

      // Case-sensitive exact confirmation match against the canonical patient name
      if (input.confirmPatientName !== canonicalName) {
        throw new BadRequestException(
          'Confirmation name does not exactly match the Patient Full Name. Deletion aborted.',
        );
      }

      const accountIds = Array.from(
        new Set(
          [
            ...profiles.map((p) => p.id),
            ...admissions
              .map((a) => a.patientAccountId)
              .filter((id): id is string => Boolean(id)),
            ...episodes.map((e) => e.patientAccountId),
            ...archiveIndexes
              .map((a) => a.patientAccountId)
              .filter((id): id is string => Boolean(id)),
            ...archiveOps
              .map((o) => o.patientAccountId)
              .filter((id): id is string => Boolean(id)),
          ].filter(Boolean),
        ),
      );
      const patientNamesSet = new Set<string>([
        canonicalName,
        ...profiles.map((p) => p.patientName),
        ...admissions.map((a) => a.patientName),
        ...episodes.map((e) => e.patientName),
        ...archiveIndexes.map((a) => a.patientName),
        ...archiveOps.map((o) => o.patientName),
      ]);
      const patientNames = Array.from(patientNamesSet);
      const archiveIds = Array.from(
        new Set([
          ...archiveIndexes.map((a) => a.id),
          ...archiveOps
            .map((o) => o.archiveId)
            .filter((id): id is string => Boolean(id)),
        ]),
      );

      const statementWhere: Prisma.PatientStatementWhereInput = {
        OR: [
          { patientName: { in: patientNames } },
          ...(accountIds.length > 0
            ? [{ patientAccountId: { in: accountIds } }]
            : []),
        ],
      };
      const statements = await this.prisma.patientStatement.findMany({
        where: statementWhere,
        select: {
          id: true,
          versions: {
            select: {
              id: true,
              storageBucket: true,
              storageKey: true,
            },
          },
        },
      });
      const statementIds = statements.map((s) => s.id);

      const deliveryWhere: Prisma.EmailDeliveryJobWhereInput = {
        OR: [
          { patientName: { in: patientNames } },
          ...(accountIds.length > 0
            ? [{ patientAccountId: { in: accountIds } }]
            : []),
          ...(statementIds.length > 0
            ? [{ statementId: { in: statementIds } }]
            : []),
        ],
      };
      const deliveries = await this.prisma.emailDeliveryJob.findMany({
        where: deliveryWhere,
        select: {
          id: true,
          campaignId: true,
          providerMessageId: true,
        },
      });
      const providerMessageIds = Array.from(
        new Set(
          deliveries
            .map((d) => d.providerMessageId)
            .filter((id): id is string => Boolean(id && id.trim().length > 0)),
        ),
      );
      const affectedCampaignIds = Array.from(
        new Set(deliveries.map((d) => d.campaignId)),
      );

      const affectedBatchIds =
        statementIds.length > 0
          ? Array.from(
              new Set(
                (
                  await this.prisma.invoiceJob.findMany({
                    where: { statementId: { in: statementIds } },
                    select: { batchId: true },
                  })
                ).map((j) => j.batchId),
              ),
            )
          : [];

      // 2. Enumerate ALL storage objects across B2 archive bucket + private invoice/photo bucket
      const patientIdsSet = new Set<string>([
        patientId,
        ...profiles.map((p) => p.patientId),
        ...admissions.map((a) => a.patientId),
        ...episodes.map((e) => e.patientId),
        ...archiveIndexes.map((a) => a.patientId),
        ...archiveOps.map((o) => o.patientId),
      ].filter(Boolean));
      const patientFolders = buildPatientFolderSet(
        patientNamesSet,
        patientIdsSet,
      );
      const safePatientIds = new Set<string>(
        Array.from(patientIdsSet).map((id) =>
          sanitizeKeySegment(id, 'ID', 40),
        ),
      );

      // 2a. B2 archive & finance-retention keys (grouped by bucket)
      const b2KeysByBucket = new Map<string, Set<string>>();
      const addB2Key = (bucket: string, key: string | null | undefined) => {
        if (!key || !key.trim()) return;
        const set = b2KeysByBucket.get(bucket) ?? new Set<string>();
        set.add(normalizeObjectKey(key));
        b2KeysByBucket.set(bucket, set);
      };

      const hasKnownB2Records =
        archiveIndexes.length > 0 ||
        archiveOps.some((o) => extractOrphanedB2Keys(o.orphanedB2Keys).length > 0);

      let archiveStorageCfg: ReturnType<
        AdmissionArchiveStorageService['loadConfig']
      > | null = null;
      try {
        archiveStorageCfg = this.archiveStorage.loadConfig();
      } catch (cfgErr) {
        const isProdEnv = resolveActiveEnvironmentName() === 'production';
        if (hasKnownB2Records || isProdEnv) {
          throw new BadGatewayException(
            `Cannot verify and delete Backblaze B2 archives because archive storage is not configured: ${sanitizeWorkerError(cfgErr instanceof Error ? cfgErr.message : String(cfgErr))}`,
          );
        }
        archiveStorageCfg = null;
      }

      if (archiveStorageCfg) {
        for (const row of archiveIndexes) {
          addB2Key(row.archiveBucket, row.archiveKey);
          addB2Key(row.archiveBucket, row.sidecarKey);
        }
        for (const op of archiveOps) {
          for (const key of extractOrphanedB2Keys(op.orphanedB2Keys)) {
            addB2Key(archiveStorageCfg.bucket, key);
          }
        }
        for (const prefix of [
          `archives/${archiveStorageCfg.environment}/`,
          `finance-archives/${archiveStorageCfg.environment}/`,
        ]) {
          const listed = await this.archiveStorage.listArchiveKeysByPrefix(
            archiveStorageCfg,
            prefix,
          );
          for (const key of listed) {
            if (matchesExactPatientFolder(key, patientFolders, safePatientIds)) {
              addB2Key(archiveStorageCfg.bucket, key);
            }
          }
        }
      }

      // 2b. Private invoice PDFs & patient photos
      const defaultInvoiceBucket = this.storage.getInvoiceBucket();
      const invoiceKeysByBucket = new Map<string, Set<string>>();
      const legacyMediaKeys = new Set<string>();
      const addInvoiceKey = (bucket: string, key: string | null | undefined) => {
        if (!key || !key.trim()) return;
        const set = invoiceKeysByBucket.get(bucket) ?? new Set<string>();
        set.add(normalizeObjectKey(key));
        invoiceKeysByBucket.set(bucket, set);
      };

      for (const stmt of statements) {
        for (const version of stmt.versions) {
          if (version.storageKey) {
            addInvoiceKey(
              version.storageBucket ?? defaultInvoiceBucket,
              version.storageKey,
            );
          }
        }
      }

      const activeEnvName =
        archiveStorageCfg?.environment ?? resolveActiveEnvironmentName();
      const invoiceEnvPrefix = `invoices/${activeEnvName}/`;
      const listedInvoiceKeys = await this.storage.listPrivateInvoiceObjects(
        invoiceEnvPrefix,
        defaultInvoiceBucket,
      );
      for (const item of listedInvoiceKeys) {
        if (matchesExactPatientFolder(item.key, patientFolders, safePatientIds)) {
          addInvoiceKey(defaultInvoiceBucket, item.key);
        }
      }

      const mediaBucket =
        typeof this.storage.getMediaBucket === 'function'
          ? this.storage.getMediaBucket()
          : process.env.STORAGE_BUCKET;
      for (const photoHolder of [...admissions, ...profiles]) {
        const resolvedPhotoKey = resolveMediaKeyFromUrlOrKey(
          photoHolder.patientPhotoKey,
          photoHolder.patientPhotoUrl,
          mediaBucket,
        );
        if (!resolvedPhotoKey) continue;
        if (isPrivatePatientPhotoKey(resolvedPhotoKey)) {
          addInvoiceKey(defaultInvoiceBucket, resolvedPhotoKey);
        } else {
          legacyMediaKeys.add(resolvedPhotoKey);
        }
      }

      // 3. Delete & independently verify ALL storage objects BEFORE touching PostgreSQL
      await lock?.setStage('CLEANUP');
      let b2ArchiveObjects = 0;
      let b2ArchiveVersions = 0;
      let invoicePdfObjects = 0;
      let photoObjects = 0;

      const storageFailures: string[] = [];

      if (archiveStorageCfg) {
        for (const [bucket, keys] of b2KeysByBucket.entries()) {
          if (keys.size === 0) continue;
          lock?.assertOwned();
          const result = await this.archiveStorage.deleteAndVerifyExactKeys(
            { ...archiveStorageCfg, bucket },
            Array.from(keys),
            { abortSignal: lock?.abortSignal },
          );
          b2ArchiveObjects += result.deletedKeys.length;
          b2ArchiveVersions += result.deletedVersionsCount;
          if (result.failedKeys.length > 0) {
            storageFailures.push(
              `B2 bucket "${bucket}": ${String(result.failedKeys.length)} object(s) failed permanent deletion/verification`,
            );
          }
        }

        // Independent prefix re-scan to prove zero leftover B2 objects exist
        for (const prefix of [
          `archives/${archiveStorageCfg.environment}/`,
          `finance-archives/${archiveStorageCfg.environment}/`,
        ]) {
          const remaining = await this.archiveStorage.listArchiveKeysByPrefix(
            archiveStorageCfg,
            prefix,
          );
          const matchingRemaining = remaining.filter((k) =>
            matchesExactPatientFolder(k, patientFolders, safePatientIds),
          );
          if (matchingRemaining.length > 0) {
            storageFailures.push(
              `B2 verification failed under "${prefix}": ${String(matchingRemaining.length)} object(s) still present`,
            );
          }
        }
      }

      for (const [bucket, keys] of invoiceKeysByBucket.entries()) {
        for (const key of keys) {
          lock?.assertOwned();
          try {
            await this.storage.deleteAndVerifyPrivateInvoiceObject(key, bucket);
            if (isPrivatePatientPhotoKey(key)) {
              photoObjects += 1;
            } else {
              invoicePdfObjects += 1;
            }
          } catch (err) {
            storageFailures.push(
              `Private storage "${bucket}" object verification failed: ${sanitizeWorkerError(err instanceof Error ? err.message : String(err))}`,
            );
          }
        }
      }

      // Independent prefix re-scan on private invoice bucket
      const remainingInvoices = await this.storage.listPrivateInvoiceObjects(
        invoiceEnvPrefix,
        defaultInvoiceBucket,
      );
      const matchingRemainingInvoices = remainingInvoices.filter((item) =>
        matchesExactPatientFolder(item.key, patientFolders, safePatientIds),
      );
      if (matchingRemainingInvoices.length > 0) {
        storageFailures.push(
          `Private invoice verification failed: ${String(matchingRemainingInvoices.length)} PDF(s) still present`,
        );
      }

      for (const mediaKey of legacyMediaKeys) {
        lock?.assertOwned();
        try {
          await this.storage.deleteAndVerifyMediaObject(mediaKey);
          photoObjects += 1;
        } catch (err) {
          storageFailures.push(
            `Legacy media photo verification failed: ${sanitizeWorkerError(err instanceof Error ? err.message : String(err))}`,
          );
        }
      }

      if (storageFailures.length > 0) {
        this.logger.error(
          `Aborted permanent patient deletion before DB mutation due to storage failure(s): ${storageFailures.join(' | ')}`,
        );
        throw new BadGatewayException(
          `Permanent deletion halted before database removal because storage deletion could not be verified: ${storageFailures.join('; ')}. Database records were preserved so you can safely retry.`,
        );
      }

      // 4. Atomic FK-safe PostgreSQL deletion across ALL patient-bearing tables
      lock?.assertOwned();
      await lock?.setStage('DELETING_RECORDS');

      let batchesDeleted = 0;
      let batchesUpdated = 0;
      let campaignsDeleted = 0;
      let campaignsUpdated = 0;

      const deletedCounts = await this.prisma.$transaction(async (tx) => {
        const webhookEventsRes =
          providerMessageIds.length > 0
            ? await tx.webhookEvent.deleteMany({
                where: { providerMessageId: { in: providerMessageIds } },
              })
            : { count: 0 };

        const emailDeliveriesRes = await tx.emailDeliveryJob.deleteMany({
          where: deliveryWhere,
        });

        const invoiceJobsRes =
          statementIds.length > 0
            ? await tx.invoiceJob.deleteMany({
                where: { statementId: { in: statementIds } },
              })
            : { count: 0 };

        const statementVersionsRes =
          statementIds.length > 0
            ? await tx.patientStatementVersion.deleteMany({
                where: { statementId: { in: statementIds } },
              })
            : { count: 0 };

        const statementsRes = await tx.patientStatement.deleteMany({
          where: statementWhere,
        });

        const txRes = await tx.patientFinancialTransaction.deleteMany({
          where: {
            OR: [
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        });

        const archiveOpsRes = await tx.admissionArchiveOperation.deleteMany({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
              ...(archiveIds.length > 0
                ? [{ archiveId: { in: archiveIds } }]
                : []),
            ],
          },
        });

        const archiveIndexRes = await tx.patientArchiveIndex.deleteMany({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        });

        const admissionsRes = await tx.patientAdmission.deleteMany({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        });

        const episodesRes = await tx.admissionEpisode.deleteMany({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        });

        const profilesRes = await tx.patientFinanceProfile.deleteMany({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0 ? [{ id: { in: accountIds } }] : []),
            ],
          },
        });

        // Permanently retire every Patient ID hash (zero raw ID / zero PII) so deleted
        // IDs can never be reused manually or via auto-generation.
        if (typeof tx.retiredPatientId?.createMany === 'function') {
          const retirementRows = Array.from(
            new Map(
              Array.from(patientIdsSet)
                .map((id) => id.trim())
                .filter(Boolean)
                .map((id) => {
                  const patientIdHash = hashPatientId(id);
                  const parsed = parsePatientIdYearSeq(id);
                  return [
                    patientIdHash,
                    {
                      patientIdHash,
                      idYear: parsed?.year ?? null,
                      idSeq: parsed?.seq ?? null,
                    },
                  ] as const;
                }),
            ).values(),
          );
          if (retirementRows.length > 0) {
            await tx.retiredPatientId.createMany({
              data: retirementRows,
              skipDuplicates: true,
            });
          }
        }

        // Prune empty invoice_batches or recalculate counts on shared ones
        for (const batchId of affectedBatchIds) {
          const remainingJobs = await tx.invoiceJob.findMany({
            where: { batchId },
            select: { status: true },
          });
          if (remainingJobs.length === 0) {
            await tx.invoiceBatch.delete({ where: { id: batchId } });
            batchesDeleted += 1;
          } else {
            const completedCount = remainingJobs.filter(
              (j) => j.status === JobQueueStatus.COMPLETED,
            ).length;
            const failedCount = remainingJobs.filter(
              (j) => j.status === JobQueueStatus.FAILED,
            ).length;
            await tx.invoiceBatch.update({
              where: { id: batchId },
              data: {
                totalPatients: remainingJobs.length,
                completedCount,
                failedCount,
              },
            });
            batchesUpdated += 1;
          }
        }

        // Prune empty email_campaigns or recalculate counts on shared ones
        for (const campaignId of affectedCampaignIds) {
          const remainingDeliveries = await tx.emailDeliveryJob.findMany({
            where: { campaignId },
            select: { deliveryStatus: true },
          });
          if (remainingDeliveries.length === 0) {
            await tx.emailCampaign.delete({ where: { id: campaignId } });
            campaignsDeleted += 1;
          } else {
            const countStatus = (s: EmailDeliveryStatus) =>
              remainingDeliveries.filter((d) => d.deliveryStatus === s).length;
            await tx.emailCampaign.update({
              where: { id: campaignId },
              data: {
                totalRecipients: remainingDeliveries.length,
                verifiedRecipients: remainingDeliveries.length,
                pendingCount: countStatus(EmailDeliveryStatus.PENDING),
                acceptedCount:
                  countStatus(EmailDeliveryStatus.ACCEPTED) +
                  countStatus(EmailDeliveryStatus.SENT),
                deliveredCount: countStatus(EmailDeliveryStatus.DELIVERED),
                failedCount: countStatus(EmailDeliveryStatus.FAILED),
                bouncedCount: countStatus(EmailDeliveryStatus.BOUNCED),
              },
            });
            campaignsUpdated += 1;
          }
        }

        return {
          admissions: admissionsRes.count,
          financeProfiles: profilesRes.count,
          episodes: episodesRes.count,
          archiveIndexes: archiveIndexRes.count,
          archiveOperations: archiveOpsRes.count,
          financialTransactions: txRes.count,
          statements: statementsRes.count,
          statementVersions: statementVersionsRes.count,
          invoiceJobs: invoiceJobsRes.count,
          emailDeliveries: emailDeliveriesRes.count,
          webhookEvents: webhookEventsRes.count,
        };
      });

      // 5. Independent post-commit zero-trace verification across PostgreSQL
      await lock?.setStage('VERIFYING_DELETION');
      const [
        remAdmissions,
        remProfiles,
        remEpisodes,
        remArchives,
        remArchiveOps,
        remTx,
        remStatements,
        remDeliveries,
        remInvoiceJobs,
        remWebhooks,
      ] = await Promise.all([
        this.prisma.patientAdmission.count({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        }),
        this.prisma.patientFinanceProfile.count({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0 ? [{ id: { in: accountIds } }] : []),
            ],
          },
        }),
        this.prisma.admissionEpisode.count({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        }),
        this.prisma.patientArchiveIndex.count({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        }),
        this.prisma.admissionArchiveOperation.count({
          where: {
            OR: [
              { patientId },
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        }),
        this.prisma.patientFinancialTransaction.count({
          where: {
            OR: [
              { patientName: { in: patientNames } },
              ...(accountIds.length > 0
                ? [{ patientAccountId: { in: accountIds } }]
                : []),
            ],
          },
        }),
        this.prisma.patientStatement.count({
          where: statementWhere,
        }),
        this.prisma.emailDeliveryJob.count({
          where: deliveryWhere,
        }),
        statementIds.length > 0
          ? this.prisma.invoiceJob.count({
              where: { statementId: { in: statementIds } },
            })
          : Promise.resolve(0),
        providerMessageIds.length > 0
          ? this.prisma.webhookEvent.count({
              where: { providerMessageId: { in: providerMessageIds } },
            })
          : Promise.resolve(0),
      ]);

      const totalRemaining =
        remAdmissions +
        remProfiles +
        remEpisodes +
        remArchives +
        remArchiveOps +
        remTx +
        remStatements +
        remDeliveries +
        remInvoiceJobs +
        remWebhooks;

      if (totalRemaining > 0) {
        this.logger.error(
          `Post-delete DB verification failed: remaining=${String(totalRemaining)}`,
        );
        throw new InternalServerErrorException(
          `Permanent deletion could not be verified: ${String(totalRemaining)} database record(s) still remain.`,
        );
      }

      const storageDeletedCounts = {
        b2ArchiveObjects,
        b2ArchiveVersions,
        invoicePdfObjects,
        photoObjects,
      };

      // 6. Append-only ZERO-PII audit log entry (no patient name/ID/email/phone/address)
      await this.auditLogs.record({
        actorId: actor.id,
        actorEmail: actor.email,
        action: 'PATIENT_RECORD_PERMANENTLY_DELETED',
        resourceType: 'PATIENT_RECORD',
        metadata: {
          verified: true,
          storageVerified: true,
          databaseVerified: true,
          deletedCounts,
          storageDeletedCounts,
          batchesDeleted,
          batchesUpdated,
          campaignsDeleted,
          campaignsUpdated,
        },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
      });

      this.logger.log(
        `Verified permanent patient deletion completed (admissions=${String(deletedCounts.admissions)}, episodes=${String(deletedCounts.episodes)}, tx=${String(deletedCounts.financialTransactions)}, stmts=${String(deletedCounts.statements)}, b2Objects=${String(b2ArchiveObjects)}, pdfs=${String(invoicePdfObjects)}, photos=${String(photoObjects)}).`,
      );

      return {
        deleted: true,
        verified: true,
        storageVerified: true,
        databaseVerified: true,
        deletedCounts,
        storageDeletedCounts,
        batchesDeleted,
        batchesUpdated,
        campaignsDeleted,
        campaignsUpdated,
      };
    };

    return run(lock);
  }
}
