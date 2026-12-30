import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  ArchiveOperationType,
  Prisma,
} from '../../generated/prisma/client.js';
import {
  ARCHIVE_ENCRYPTION_KEY_ID,
  ARCHIVE_FORMAT_VERSION,
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSqlAsync,
  decryptAndDecompressAdmissionSqlAsync,
  decryptArchiveBuffer,
  decryptArchiveSidecar,
  encryptArchiveSidecar,
  validateArchivePairConsistency,
  type ArchiveSidecarPayload,
} from '../../infrastructure/backup/admission-archive-crypto.util.js';
import {
  AdmissionArchiveStorageService,
  buildAdmissionArchiveKeys,
} from '../../infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { isS3NotFoundError } from '../../infrastructure/storage/invoice-s3.util.js';
import {
  buildFinanceRetentionArchiveKey,
  type FinanceRetentionArchivePayload,
} from '../../workers/finance-retention-cleanup.util.js';
import { sanitizeWorkerError } from '../../workers/queue-backoff.util.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { computeFinanceSummary } from '../finance/finance-summary.util.js';
import { buildDateRangeFilter } from '../../common/utils/date-range.util.js';
import {
  ARCHIVE_RECONCILE_INTER_PATIENT_YIELD_MS,
  AdmissionArchiveLockService,
  type ArchiveLockHandle,
} from './admission-archive-lock.service.js';
import {
  B2_CLEANUP_PENDING_PREFIX,
  MAX_AUTO_B2_CLEANUP_RETRIES,
  MAX_AUTO_RESTORE_RETRIES,
  STALE_ARCHIVE_LOCK_MS,
  computeNextRetryAt,
  executeWithFreshLockRetry,
  formatB2CleanupPendingMarker,
  formatRestorePendingMarker,
  isB2CleanupPendingErrorMessage,
  isNonRetryableArchiveError,
  isRetryDue,
  isSnapshotRebuildStaleMessage,
  parseB2CleanupMarker,
  parseRestorePendingMarker,
  retryArchiveOperation,
} from './admission-archive-retry.util.js';
import {
  buildPreviousTreatmentPeriodsFromEpisodes,
  describeTransactionDateRejection,
  extractEpisodeFieldsFromPatientRecord,
  findOverlappingEpisode,
  formatEpisodeOverlapMessage,
  relinkPatientTransactionsToEpisodes,
  resequencePatientEpisodes,
  resolveEpisodeIdForTransactionDate,
  serializeEpisodeForArchive,
  syncPreviousPeriodsToEpisodes,
} from './admission-episodes.util.js';
import {
  appendPreviousTreatmentPeriod,
  normalizePreviousTreatmentPeriods,
  type ArchiveAdmissionInput,
  type ArchiveOperationDetailView,
  type ArchiveOperationListItemView,
  type AdmissionArchiveListItemView,
  type FinanceRestoreSummaryView,
  type ListAdmissionArchivesQuery,
  type ListArchiveOperationsQuery,
  type RestoreAdmissionArchiveInput,
} from './dto/admissions.dto.js';
import {
  archiveCurrentMedicationsIntoHistory,
  buildFinanceRestoreSummaryView,
  isFinanceArchiveKeyForPatient,
  mergeArchivedAndLiveFinanceTransactions,
} from './finance-restore-merge.util.js';

function mapArchiveListItem(row: {
  id: string;
  episodeId?: string | null;
  episode?: { episodeSequence: number } | null;
  patientId: string;
  patientName: string;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  admissionDate: Date;
  dischargeDate: Date;
  archiveStatus: AdmissionArchiveStatus;
  archiveFormatVersion: string;
  archivedAt: Date | null;
  restoredAt: Date | null;
  updatedAt: Date;
  errorMessage?: string | null;
}): AdmissionArchiveListItemView {
  const b2Marker =
    row.archiveStatus === AdmissionArchiveStatus.RESTORED
      ? parseB2CleanupMarker(row.errorMessage)
      : { pending: false, failed: false };
  return {
    id: row.id,
    episodeId: row.episodeId ?? null,
    episodeSequence: row.episode?.episodeSequence ?? null,
    patientId: row.patientId,
    patientName: row.patientName,
    guardianName: row.guardianName,
    guardianPhoneNumber: row.guardianPhoneNumber,
    admissionDate: row.admissionDate.toISOString().slice(0, 10),
    dischargeDate: row.dischargeDate.toISOString().slice(0, 10),
    archiveStatus: row.archiveStatus,
    archiveFormatVersion: row.archiveFormatVersion,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    restoredAt: row.restoredAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
    ...(row.archiveStatus === AdmissionArchiveStatus.FAILED && row.errorMessage
      ? { errorMessage: row.errorMessage }
      : {}),
    ...(b2Marker.pending ? { b2CleanupPending: true } : {}),
    ...(b2Marker.failed ? { b2CleanupFailed: true } : {}),
  };
}

function mapOperationListItem(row: {
  id: string;
  archiveId: string | null;
  episodeId: string | null;
  episodeSequence: number | null;
  patientId: string;
  patientName: string;
  operationType: ArchiveOperationType;
  status: ArchiveOperationStatus;
  stage: string;
  initiatedById: string | null;
  initiatedByEmail: string | null;
  initiatedAt: Date;
  lastAttemptAt: Date | null;
  nextRetryAt: Date | null;
  retryCount: number;
  maxAttempts: number;
  b2UploadStatus: string | null;
  b2DeleteStatus: string | null;
  dbStatus: string | null;
  readmissionDate: Date | null;
  failureReason: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): ArchiveOperationListItemView {
  return {
    id: row.id,
    archiveId: row.archiveId,
    episodeId: row.episodeId,
    episodeSequence: row.episodeSequence,
    patientId: row.patientId,
    patientName: row.patientName,
    operationType: row.operationType,
    status: row.status,
    stage: row.stage,
    initiatedById: row.initiatedById,
    initiatedByEmail: row.initiatedByEmail,
    initiatedAt: row.initiatedAt.toISOString(),
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    nextRetryAt: row.nextRetryAt?.toISOString() ?? null,
    retryCount: row.retryCount,
    maxAttempts: row.maxAttempts,
    b2UploadStatus: row.b2UploadStatus,
    b2DeleteStatus: row.b2DeleteStatus,
    dbStatus: row.dbStatus,
    readmissionDate: row.readmissionDate
      ? row.readmissionDate.toISOString().slice(0, 10)
      : null,
    failureReason: row.failureReason,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function parseIsoDateOrNull(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  if (typeof val === 'string') {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function asNullableString(val: unknown): string | null {
  return typeof val === 'string' && val.trim().length > 0 ? val : null;
}

function asNullableInt(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val)
    ? Math.trunc(val)
    : null;
}

function getTodayIstDateOnly(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const isoDate = ist.toISOString().slice(0, 10);
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function mapArchiveReadError(
  err: unknown,
  contextLabel: string,
): never {
  if (
    err instanceof NotFoundException ||
    err instanceof BadRequestException ||
    err instanceof ConflictException ||
    err instanceof UnprocessableEntityException
  ) {
    throw err;
  }
  if (isS3NotFoundError(err)) {
    throw new NotFoundException(
      `Archive object missing in Backblaze B2 for ${contextLabel}. It may have been deleted or not yet uploaded.`,
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (
    /checksum verification failed|invalid admission archive header|truncated|decryption failed|unable to authenticate|bad decrypt|unexpected token|json/i.test(
      msg,
    )
  ) {
    throw new UnprocessableEntityException(
      `Archive integrity check failed for ${contextLabel}: ${msg}`,
    );
  }
  throw err;
}

@Injectable()
export class AdmissionArchiveService {
  private readonly logger = new Logger(AdmissionArchiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly archiveStorage: AdmissionArchiveStorageService,
    private readonly auditLogs: AuditLogsService,
    private readonly archiveLock: AdmissionArchiveLockService,
  ) { }

  private async safeCreateOperation(
    data: Prisma.AdmissionArchiveOperationUncheckedCreateInput,
  ): Promise<string | null> {
    if (typeof this.prisma.admissionArchiveOperation?.create !== 'function') {
      return null;
    }
    try {
      const row = await this.prisma.admissionArchiveOperation.create({ data });
      return row.id;
    } catch (err) {
      this.logger.warn(
        `Failed creating archive operation log (${data.operationType}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  private async safeUpdateOperation(
    operationId: string | null,
    data: Prisma.AdmissionArchiveOperationUncheckedUpdateInput,
  ): Promise<void> {
    if (
      !operationId ||
      typeof this.prisma.admissionArchiveOperation?.update !== 'function'
    ) {
      return;
    }
    try {
      await this.prisma.admissionArchiveOperation.update({
        where: { id: operationId },
        data,
      });
    } catch (err) {
      this.logger.warn(
        `Failed updating archive operation log id=${operationId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Discovers, validates, and decrypts all matching encrypted finance-retention
   * archives (`finance-archives/<env>/.../<finance-ledger.json.enc>`) in B2
   * without modifying or deleting any finance-retention object (§8, §10).
   *
   * Fails closed on any prefix scan error, object read/decrypt error, corrupted
   * payload, environment mismatch, or patient identity mismatch so a patient is
   * never marked restored with silently incomplete financial history.
   */
  private async fetchArchivedFinanceSnapshots(
    cfg: ReturnType<AdmissionArchiveStorageService['loadConfig']>,
    patient: {
      patientId: string;
      patientName: string;
      patientAccountId?: string | null;
      dischargeDate: Date;
    },
  ): Promise<{
    sourceKeys: string[];
    transactions: Array<Record<string, unknown>>;
    statementsCount: number;
    emailDeliveriesCount: number;
    readErrors: string[];
  }> {
    const candidateKeys = new Set<string>();
    candidateKeys.add(
      buildFinanceRetentionArchiveKey({
        environment: cfg.environment,
        dischargeDate: patient.dischargeDate,
        patientName: patient.patientName,
        patientId: patient.patientId,
      }),
    );

    if (typeof this.archiveStorage.listArchiveKeysByPrefix === 'function') {
      let listed: string[];
      try {
        listed = await this.archiveStorage.listArchiveKeysByPrefix(
          cfg,
          `finance-archives/${cfg.environment}/`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `Finance archive prefix scan failed (fail-closed) accountId=${patient.patientAccountId ?? 'none'}: ${msg}`,
        );
        throw new UnprocessableEntityException(
          `Could not verify archived finance ledger completeness in Backblaze B2 (prefix scan failed): ${msg}`,
        );
      }
      for (const key of listed) {
        if (
          isFinanceArchiveKeyForPatient(
            key,
            cfg.environment,
            patient.patientId,
            patient.patientAccountId,
          )
        ) {
          candidateKeys.add(key);
        }
      }
    }

    const sourceKeys: string[] = [];
    const transactions: Array<Record<string, unknown>> = [];
    const readErrors: string[] = [];
    let statementsCount = 0;
    let emailDeliveriesCount = 0;

    const normalizeName = (s: string | null | undefined) =>
      typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() : '';

    for (const key of candidateKeys) {
      try {
        let encrypted: Buffer | null = null;
        if (
          typeof this.archiveStorage.downloadArchiveObjectIfExists === 'function'
        ) {
          encrypted = await this.archiveStorage.downloadArchiveObjectIfExists(
            cfg,
            key,
          );
        }

        if (!encrypted) continue;
        const decryptedRaw = decryptArchiveBuffer(
          encrypted,
          cfg.encryptionKeyring ?? cfg.encryptionKey,
        );
        const payload = JSON.parse(
          decryptedRaw.toString('utf8'),
        ) as FinanceRetentionArchivePayload;

        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('Decrypted finance archive payload is not an object.');
        }
        if (
          payload.environment !== undefined &&
          payload.environment !== cfg.environment
        ) {
          throw new Error(
            `Finance archive environment mismatch (expected=${cfg.environment}, got=${String(payload.environment)}).`,
          );
        }
        if (payload.profile && typeof payload.profile === 'object') {
          const accountMismatch =
            Boolean(patient.patientAccountId) &&
            Boolean(payload.profile.id) &&
            payload.profile.id !== patient.patientAccountId;
          const legacyIdMatches =
            Boolean(payload.profile.patientId) &&
            payload.profile.patientId === patient.patientId;
          const legacyNameMatches =
            Boolean(payload.profile.patientName) &&
            normalizeName(payload.profile.patientName) ===
              normalizeName(patient.patientName);
          if (accountMismatch && !legacyIdMatches) {
            throw new Error(
              'Finance archive patient account identity does not match the patient being restored.',
            );
          }
          if (
            !accountMismatch &&
            payload.profile.patientId &&
            !legacyIdMatches &&
            !legacyNameMatches
          ) {
            throw new Error(
              'Finance archive patient identity does not match the patient being restored.',
            );
          }
        }
        if (!Array.isArray(payload.transactions)) {
          throw new Error(
            'Finance archive payload is missing a valid transactions array.',
          );
        }

        sourceKeys.push(key);
        for (const tx of payload.transactions) {
          if (tx && typeof tx === 'object' && !Array.isArray(tx)) {
            transactions.push(tx);
          }
        }
        if (Array.isArray(payload.statements)) {
          statementsCount += payload.statements.length;
        }
        if (
          typeof payload.emailDeliveriesCount === 'number' &&
          Number.isFinite(payload.emailDeliveriesCount) &&
          payload.emailDeliveriesCount > 0
        ) {
          emailDeliveriesCount += payload.emailDeliveriesCount;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        readErrors.push(msg);
        this.logger.warn(
          `Failed reading/validating archived finance snapshot (fail-closed) accountId=${patient.patientAccountId ?? 'none'}: ${msg}`,
        );
      }
    }

    // Fail closed on ANY unreadable, corrupted, or mismatched matching archive
    // — never silently accept partial financial history.
    if (readErrors.length > 0) {
      throw new UnprocessableEntityException(
        `Failed verifying all archived finance ledger(s) (${String(readErrors.length)} error(s)); restoration aborted to prevent incomplete financial history: ${readErrors.join('; ')}`,
      );
    }

    return {
      sourceKeys,
      transactions,
      statementsCount,
      emailDeliveriesCount,
      readErrors,
    };
  }

  async archivePatientByName(
    patientName: string,
    input: ArchiveAdmissionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    if (this.archiveLock) {
      return this.archiveLock.withLockOrThrow(
        'ARCHIVE',
        (lock) =>
          this.archivePatientByNameUnlocked(
            patientName,
            input,
            actor,
            clientInfo,
            lock,
          ),
        'PREPARING',
      );
    }
    return this.archivePatientByNameUnlocked(
      patientName,
      input,
      actor,
      clientInfo,
      null,
    );
  }

  private async archivePatientByNameUnlocked(
    patientName: string,
    input: ArchiveAdmissionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
    lock: ArchiveLockHandle | null,
  ) {
    const record = await this.prisma.patientAdmission.findUnique({
      where: { patientName },
    });
    if (!record) {
      throw new NotFoundException(
        `Admission record for "${patientName}" was not found.`,
      );
    }

    if (record.admissionStatus.trim().toLowerCase() !== 'discharged') {
      throw new BadRequestException(
        `Patient "${record.patientName}" must be marked Discharged with valid discharge date before archival (current status: ${record.admissionStatus}).`,
      );
    }

    const effectiveDischargeDate = input.dischargeDate
      ? new Date(`${input.dischargeDate}T00:00:00.000Z`)
      : record.dischargeDate;

    if (!effectiveDischargeDate) {
      throw new BadRequestException(
        'A valid Discharge Date is required before archiving a discharged patient.',
      );
    }
    if (effectiveDischargeDate.getTime() < record.admissionDate.getTime()) {
      throw new BadRequestException(
        'Discharge Date cannot be earlier than Admission Date.',
      );
    }

    const storageCfg = this.archiveStorage.loadConfig();

    const { profile, episode } = await this.prisma.$transaction(async (tx) => {
      const syncedProfile = await tx.patientFinanceProfile.upsert({
        where: { patientName: record.patientName },
        create: {
          patientId: record.patientId,
          patientName: record.patientName,
          fatherName: record.fatherName,
          guardianName: record.guardianName,
          guardianPhoneNumber: record.guardianPhoneNumber,
          guardianEmail: record.guardianEmail,
          guardianEmailVerified: record.guardianEmailVerified,
          guardianEmailVerifiedAt: record.guardianEmailVerifiedAt,
          guardianEmailVerificationNote: record.guardianEmailVerificationNote,
          guardianEmailVerifiedById: record.guardianEmailVerifiedById,
          statementEmailExcluded: record.statementEmailExcluded,
          statementEmailExclusionReason: record.statementEmailExclusionReason,
          patientPhotoUrl: record.patientPhotoUrl,
          patientPhotoKey: record.patientPhotoKey,
          admissionStatus: 'Discharged',
          admissionDate: record.admissionDate,
          dischargeDate: effectiveDischargeDate,
          lastSettledCutoffAt: record.lastSettledCutoffAt,
          fullAddress: record.fullAddress,
          assignedRoomBedNo: record.assignedRoomBedNo,
        },
        update: {
          admissionStatus: 'Discharged',
          admissionDate: record.admissionDate,
          dischargeDate: effectiveDischargeDate,
          fatherName: record.fatherName,
          fullAddress: record.fullAddress,
          assignedRoomBedNo: record.assignedRoomBedNo,
          guardianName: record.guardianName,
          guardianPhoneNumber: record.guardianPhoneNumber,
          guardianEmail: record.guardianEmail,
          guardianEmailVerified: record.guardianEmailVerified,
          guardianEmailVerifiedAt: record.guardianEmailVerifiedAt,
          guardianEmailVerificationNote: record.guardianEmailVerificationNote,
          guardianEmailVerifiedById: record.guardianEmailVerifiedById,
          statementEmailExcluded: record.statementEmailExcluded,
          statementEmailExclusionReason: record.statementEmailExclusionReason,
          lastSettledCutoffAt: record.lastSettledCutoffAt,
          patientPhotoUrl: record.patientPhotoUrl,
          patientPhotoKey: record.patientPhotoKey,
        },
      });

      const activeEpisode = record.currentEpisodeId
        ? await tx.admissionEpisode.findUnique({
          where: { id: record.currentEpisodeId },
        })
        : null;

      let ensuredEpisode = activeEpisode;
      if (!ensuredEpisode) {
        const lastEp = await tx.admissionEpisode.findFirst({
          where: { patientAccountId: syncedProfile.id },
          orderBy: { episodeSequence: 'desc' },
          select: { episodeSequence: true },
        });
        ensuredEpisode = await tx.admissionEpisode.create({
          data: {
            patientAccountId: syncedProfile.id,
            patientId: record.patientId,
            patientName: record.patientName,
            admissionDate: record.admissionDate,
            dischargeDate: effectiveDischargeDate,
            admissionStatus: 'Discharged',
            episodeSequence: (lastEp?.episodeSequence ?? 0) + 1,
            isCurrentActive: true,
          },
        });
      }

      // Sync prior periods & resequence BEFORE building B2 keys and sidecar
      // so the uploaded object key and sidecar sequence always match PostgreSQL.
      await syncPreviousPeriodsToEpisodes(tx, {
        patientAccountId: syncedProfile.id,
        patientId: record.patientId,
        patientName: record.patientName,
        previousTreatmentPeriods: record.previousTreatmentPeriods,
        excludeEpisodeId: ensuredEpisode.id,
        source: 'ARCHIVE_SYNC',
        resequence: true,
      });

      const refreshedEpisode = await tx.admissionEpisode.findUnique({
        where: { id: ensuredEpisode.id },
      });

      return { profile: syncedProfile, episode: refreshedEpisode ?? ensuredEpisode };
    });

    // Concurrency guard (§4, §13): Block concurrent ARCHIVING or RESTORE_PENDING
    // operations on the same patient/episode.
    const existingByEpisode = await this.prisma.patientArchiveIndex.findFirst({
      where: { episodeId: episode.id },
    });

    const staleCutoff = new Date(Date.now() - STALE_ARCHIVE_LOCK_MS);
    if (
      existingByEpisode &&
      existingByEpisode.archiveStatus === AdmissionArchiveStatus.ARCHIVING &&
      existingByEpisode.updatedAt.getTime() >= staleCutoff.getTime()
    ) {
      throw new ConflictException(
        `An archive operation is already in progress for "${record.patientName}" (Episode #${episode.episodeSequence}). Please wait and refresh.`,
      );
    }
    if (
      existingByEpisode &&
      existingByEpisode.archiveStatus === AdmissionArchiveStatus.RESTORE_PENDING
    ) {
      throw new ConflictException(
        `A restore operation is currently pending for "${record.patientName}" (Episode #${episode.episodeSequence}).`,
      );
    }
    if (
      existingByEpisode &&
      existingByEpisode.archiveStatus === AdmissionArchiveStatus.ARCHIVED
    ) {
      throw new ConflictException(
        `Episode #${episode.episodeSequence} for "${record.patientName}" is already archived.`,
      );
    }

    const allPatientEpisodes =
      typeof this.prisma.admissionEpisode?.findMany === 'function'
        ? await this.prisma.admissionEpisode.findMany({
            where: { patientAccountId: profile.id },
            orderBy: [{ episodeSequence: 'asc' }, { admissionDate: 'asc' }],
          })
        : [];

    const consolidatedPreviousPeriods =
      allPatientEpisodes.length > 0
        ? buildPreviousTreatmentPeriodsFromEpisodes(
            allPatientEpisodes.map((ep) => ({
              ...ep,
              isHistorical: ep.id !== episode.id,
            })),
            episode.id,
          )
        : normalizePreviousTreatmentPeriods(record.previousTreatmentPeriods);

    const { archiveKey, sidecarKey } = buildAdmissionArchiveKeys({
      environment: storageCfg.environment,
      dischargeDate: effectiveDischargeDate,
      patientName: record.patientName,
      patientId: record.patientId,
      episodeSequence: episode.episodeSequence,
    });

    const patientSnapshot = {
      ...record,
      dischargeDate: effectiveDischargeDate,
      previousTreatmentPeriods:
        consolidatedPreviousPeriods.length > 0
          ? consolidatedPreviousPeriods
          : record.previousTreatmentPeriods,
      patientAccountId: profile.id,
      currentEpisodeId: episode.id,
      needsDateReview: false,
      dateReviewNote: null,
    };

    const sqlText = buildDeterministicAdmissionSql(
      patientSnapshot as unknown as Record<string, unknown>,
    );
    const encryptedSql = await compressAndEncryptAdmissionSqlAsync(
      sqlText,
      storageCfg.encryptionKey,
    );

    const archivedAt = new Date();
    const sidecarPayload: ArchiveSidecarPayload = {
      archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
      encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
      archivedAtIso: archivedAt.toISOString(),
      patient: patientSnapshot as unknown as Record<string, unknown>,
      episode: {
        id: episode.id,
        episodeSequence: episode.episodeSequence,
        admissionDate: record.admissionDate.toISOString().slice(0, 10),
        dischargeDate: effectiveDischargeDate.toISOString().slice(0, 10),
      },
      ...(allPatientEpisodes.length > 0
        ? {
            episodes: allPatientEpisodes.map((ep) =>
              serializeEpisodeForArchive(ep),
            ),
          }
        : {}),
    };
    const encryptedSidecar = encryptArchiveSidecar(
      sidecarPayload,
      storageCfg.encryptionKey,
    );

    // Owner-approved §3.1: STRICTLY ONE independent archive record per admission episode.
    // Never reuse or overwrite another episode's `patient_archive_index` row!
    const indexData = {
      patientAccountId: profile.id,
      episodeId: episode.id,
      patientId: record.patientId,
      patientName: record.patientName,
      guardianName: record.guardianName,
      guardianPhoneNumber: record.guardianPhoneNumber,
      admissionDate: record.admissionDate,
      dischargeDate: effectiveDischargeDate,
      archiveBucket: storageCfg.bucket,
      archiveKey,
      sidecarKey,
      archiveStatus: AdmissionArchiveStatus.ARCHIVING,
      archiveChecksumSha256: encryptedSql.encryptedSha256,
      sidecarChecksumSha256: encryptedSidecar.encryptedSha256,
      archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
      encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
      errorMessage: null,
      restoredAt: null,
      restoredById: null,
      archivedById: actor.id,
    };

    const indexRow = existingByEpisode
      ? await this.prisma.patientArchiveIndex.update({
        where: { id: existingByEpisode.id },
        data: indexData,
      })
      : await this.prisma.patientArchiveIndex.create({
        data: indexData,
      });

    const operationId = await this.safeCreateOperation({
      archiveId: indexRow.id,
      patientAccountId: profile.id,
      episodeId: episode.id,
      episodeSequence: episode.episodeSequence,
      patientId: record.patientId,
      patientName: record.patientName,
      operationType: ArchiveOperationType.ARCHIVE,
      status: ArchiveOperationStatus.PROCESSING,
      stage: 'B2_UPLOAD',
      initiatedById: actor.id,
      initiatedByEmail: actor.email,
      initiatedAt: archivedAt,
      lastAttemptAt: archivedAt,
      retryCount: 1,
      maxAttempts: MAX_AUTO_RESTORE_RETRIES,
      b2UploadStatus: 'UPLOADING',
      b2DeleteStatus: 'NOT_APPLICABLE',
      dbStatus: 'LOCKED_ARCHIVING',
      metadataJson: {
        archiveBucket: storageCfg.bucket,
        archiveKey,
        sidecarKey,
        episodeSequence: episode.episodeSequence,
      },
    });

    try {
      lock?.assertOwned();
      await lock?.setStage('UPLOADING_ARCHIVE');
      await this.archiveStorage.uploadArchivePair(storageCfg, {
        archiveKey,
        archiveBuffer: encryptedSql.encryptedBuffer,
        archiveSha256: encryptedSql.encryptedSha256,
        sidecarKey,
        sidecarBuffer: encryptedSidecar.encryptedBuffer,
        sidecarSha256: encryptedSidecar.encryptedSha256,
        abortSignal: lock?.abortSignal,
      });
      lock?.assertOwned();
    } catch (uploadErr) {
      const msg =
        uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
      let orphanKeys: string[] = [];
      try {
        const cleanupRes = await this.archiveStorage.deleteArchivePair(
          storageCfg,
          { archiveKey, sidecarKey },
        );
        if (cleanupRes?.failedKeys && cleanupRes.failedKeys.length > 0) {
          orphanKeys = cleanupRes.failedKeys.map((f) => f.key);
        }
      } catch (cleanupErr) {
        orphanKeys = [archiveKey, sidecarKey];
        this.logger.warn(
          `Partial upload cleanup failed archiveId=${indexRow.id}: ${sanitizeWorkerError(cleanupErr)}`,
        );
      }

      const failNote =
        orphanKeys.length > 0
          ? `${msg} | Orphaned B2 cleanup pending: ${orphanKeys.join(', ')}`.slice(
            0,
            500,
          )
          : msg.slice(0, 500);

      await this.prisma.patientArchiveIndex.update({
        where: { id: indexRow.id },
        data: {
          archiveStatus: AdmissionArchiveStatus.FAILED,
          errorMessage: failNote,
        },
      });
      await this.safeUpdateOperation(operationId, {
        status: ArchiveOperationStatus.FAILED,
        stage: orphanKeys.length > 0 ? 'B2_PARTIAL_CLEANUP_PENDING' : 'B2_UPLOAD_FAILED',
        b2UploadStatus: 'FAILED',
        b2DeleteStatus: orphanKeys.length > 0 ? 'PENDING' : 'NOT_APPLICABLE',
        dbStatus: 'ACTIVE_PRESERVED',
        orphanedB2Keys: orphanKeys.length > 0 ? orphanKeys : undefined,
        failureReason: failNote,
        nextRetryAt: computeNextRetryAt(1, new Date()),
      });
      throw uploadErr;
    }

    lock?.assertOwned();
    let finalized: Awaited<ReturnType<typeof this.prisma.patientArchiveIndex.update>>;
    try {
      finalized = await this.prisma.$transaction(async (tx) => {
        const archived = await tx.patientArchiveIndex.update({
          where: { id: indexRow.id },
          data: {
            archiveStatus: AdmissionArchiveStatus.ARCHIVED,
            archivedAt,
            errorMessage: null,
          },
        });
        const epFields = extractEpisodeFieldsFromPatientRecord(
          patientSnapshot as unknown as Record<string, unknown>,
          { includeSnapshot: true },
        );
        await tx.admissionEpisode.update({
          where: { id: episode.id },
          data: {
            patientId: record.patientId,
            patientName: record.patientName,
            admissionDate: record.admissionDate,
            isCurrentActive: false,
            isHistorical: false,
            admissionStatus: 'Discharged',
            dischargeDate: effectiveDischargeDate,
            totalTreatmentDays: epFields.totalTreatmentDays,
            reasonForDischarge: epFields.reasonForDischarge,
            assignedCounsellor: epFields.assignedCounsellor,
            assignedRoomBedNo: epFields.assignedRoomBedNo,
            admissionType: epFields.admissionType,
            mainAddiction: epFields.mainAddiction,
            reasonForAdmission: epFields.reasonForAdmission,
            counsellorFinalRemarks: epFields.counsellorFinalRemarks,
            doctorFinalRemarks: epFields.doctorFinalRemarks,
            followUpAppointmentDate: epFields.followUpAppointmentDate,
            aftercarePlan: epFields.aftercarePlan,
            familyHandoverDetails: epFields.familyHandoverDetails,
            medicationRecords: epFields.medicationRecords,
            ...(epFields.clinicalSnapshotJson
              ? {
                clinicalSnapshotJson:
                  epFields.clinicalSnapshotJson as unknown as Prisma.InputJsonValue,
              }
              : {}),
          },
        });
        await syncPreviousPeriodsToEpisodes(tx, {
          patientAccountId: profile.id,
          patientId: record.patientId,
          patientName: record.patientName,
          previousTreatmentPeriods: record.previousTreatmentPeriods,
          excludeEpisodeId: episode.id,
          source: 'ARCHIVE_SYNC',
          resequence: true,
        });
        await tx.patientAdmission.delete({
          where: { patientName: record.patientName },
        });
        return archived;
      });
    } catch (dbErr) {
      const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
      let orphanKeys: string[] = [];
      try {
        const cleanupRes = await this.deleteArchivePairWithRetry(
          storageCfg,
          { archiveKey, sidecarKey },
          2,
        );
        if (cleanupRes.failedKeys.length > 0) {
          orphanKeys = cleanupRes.failedKeys.map((f) => f.key);
        }
      } catch (cleanupErr) {
        orphanKeys = [archiveKey, sidecarKey];
        this.logger.warn(
          `Post-DB-failure B2 archive cleanup failed archiveId=${indexRow.id}: ${sanitizeWorkerError(cleanupErr)}`,
        );
      }

      const failNote =
        orphanKeys.length > 0
          ? `DB commit failed after B2 upload (${msg}) | Orphaned B2 cleanup pending: ${orphanKeys.join(', ')}`.slice(
              0,
              500,
            )
          : `DB commit failed after B2 upload (${msg}); uploaded B2 objects were removed cleanly.`.slice(
              0,
              500,
            );

      await this.prisma.patientArchiveIndex
        .update({
          where: { id: indexRow.id },
          data: {
            archiveStatus: AdmissionArchiveStatus.FAILED,
            errorMessage: failNote,
          },
        })
        .catch(() => undefined);
      await this.safeUpdateOperation(operationId, {
        status:
          orphanKeys.length > 0
            ? ArchiveOperationStatus.CLEANUP_PENDING
            : ArchiveOperationStatus.FAILED,
        stage:
          orphanKeys.length > 0
            ? 'B2_PARTIAL_CLEANUP_PENDING'
            : 'DB_COMMIT_FAILED_ROLLED_BACK',
        b2UploadStatus: 'VERIFIED',
        b2DeleteStatus:
          orphanKeys.length > 0 ? 'PENDING' : 'DELETED_VERIFIED',
        dbStatus: 'ACTIVE_PRESERVED',
        orphanedB2Keys: orphanKeys.length > 0 ? orphanKeys : undefined,
        failureReason: failNote,
        nextRetryAt:
          orphanKeys.length > 0 ? computeNextRetryAt(1, new Date()) : null,
      });
      throw dbErr;
    }

    lock?.assertOwned();
    await this.safeUpdateOperation(operationId, {
      status: ArchiveOperationStatus.ARCHIVED,
      stage: 'COMPLETED',
      b2UploadStatus: 'VERIFIED',
      dbStatus: 'ACTIVE_REMOVED',
      completedAt: new Date(),
      nextRetryAt: null,
      failureReason: null,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_ARCHIVED',
      resourceType: 'PATIENT_ADMISSION_ARCHIVE',
      resourceId: finalized.id,
      metadata: {
        patientId: record.patientId,
        episodeId: episode.id,
        episodeSequence: episode.episodeSequence,
        archiveBucket: storageCfg.bucket,
        archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
        plaintextBytes: encryptedSql.plaintextBytes,
        compressedBytes: encryptedSql.compressedBytes,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    this.logger.log(
      `Archived admission episodeId=${episode.id} epSeq=${episode.episodeSequence} archiveId=${finalized.id}`,
    );

    return mapArchiveListItem({
      ...finalized,
      episode: { episodeSequence: episode.episodeSequence },
    });
  }

  async listArchives(query: ListAdmissionArchivesQuery) {
    const where: Prisma.PatientArchiveIndexWhereInput = {
      ...(query.archiveStatus ? { archiveStatus: query.archiveStatus } : {}),
      ...(query.search
        ? {
          OR: [
            {
              patientName: {
                contains: query.search,
                mode: 'insensitive',
              },
            },
            {
              patientId: {
                contains: query.search,
                mode: 'insensitive',
              },
            },
            {
              guardianName: {
                contains: query.search,
                mode: 'insensitive',
              },
            },
          ],
        }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.patientArchiveIndex.findMany({
        where,
        include: {
          episode: { select: { episodeSequence: true } },
        },
        orderBy: [{ dischargeDate: 'desc' }, { updatedAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.patientArchiveIndex.count({ where }),
    ]);

    return {
      items: rows.map(mapArchiveListItem),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async listArchiveOperations(query: ListArchiveOperationsQuery): Promise<{
    items: ArchiveOperationListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const dateRange = buildDateRangeFilter(
      query.fromDate ?? undefined,
      query.toDate ?? undefined,
    );
    const where: Prisma.AdmissionArchiveOperationWhereInput = {
      ...(query.operationType ? { operationType: query.operationType } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(dateRange ? { initiatedAt: dateRange } : {}),
      ...(query.search
        ? {
          OR: [
            {
              patientName: {
                contains: query.search,
                mode: 'insensitive',
              },
            },
            {
              patientId: {
                contains: query.search,
                mode: 'insensitive',
              },
            },
          ],
        }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.admissionArchiveOperation.findMany({
        where,
        orderBy: [{ initiatedAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.admissionArchiveOperation.count({ where }),
    ]);

    return {
      items: rows.map(mapOperationListItem),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async getArchiveOperationById(
    operationId: string,
  ): Promise<ArchiveOperationDetailView> {
    const row = await this.prisma.admissionArchiveOperation.findUnique({
      where: { id: operationId },
    });
    if (!row) {
      throw new NotFoundException(
        `Archive operation "${operationId}" was not found.`,
      );
    }

    const orphaned = Array.isArray(row.orphanedB2Keys)
      ? row.orphanedB2Keys.filter((k): k is string => typeof k === 'string')
      : [];
    const metadata =
      row.metadataJson &&
        typeof row.metadataJson === 'object' &&
        !Array.isArray(row.metadataJson)
        ? (row.metadataJson as Record<string, unknown>)
        : null;

    return {
      ...mapOperationListItem(row),
      orphanedB2Keys: orphaned,
      metadataJson: metadata,
    };
  }

  private async findFinanceArchiveKeyForPatient(
    storageCfg: ReturnType<AdmissionArchiveStorageService['loadConfig']>,
    cfgForRead: ReturnType<AdmissionArchiveStorageService['loadConfig']>,
    indexRow: {
      patientName: string;
      patientId: string;
      dischargeDate: Date;
    },
  ): Promise<string | null> {
    const deterministicKey = buildFinanceRetentionArchiveKey({
      environment: storageCfg.environment,
      dischargeDate: indexRow.dischargeDate,
      patientName: indexRow.patientName,
      patientId: indexRow.patientId,
    });
    if (typeof this.archiveStorage.archiveObjectExists === 'function') {
      const exists = await this.archiveStorage
        .archiveObjectExists(cfgForRead, deterministicKey)
        .catch(() => false);
      if (exists) {
        return deterministicKey;
      }
    }
    if (typeof this.archiveStorage.listArchiveKeysByPrefix === 'function') {
      const listed = await this.archiveStorage
        .listArchiveKeysByPrefix(
          cfgForRead,
          `finance-archives/${storageCfg.environment}/`,
        )
        .catch(() => []);
      const matched = listed.find((key) =>
        isFinanceArchiveKeyForPatient(
          key,
          storageCfg.environment,
          indexRow.patientId,
        ),
      );
      if (matched) {
        return matched;
      }
    }
    return null;
  }

  private async loadDossierFinanceContext(indexRow: {
    archiveBucket: string;
    dischargeDate: Date;
    patientName: string;
    patientId: string;
  }) {
    let financeSummary: ReturnType<typeof computeFinanceSummary> | undefined;
    let liveTransactionsCount: number | undefined;
    if (
      typeof this.prisma.patientFinancialTransaction?.findMany === 'function'
    ) {
      const txRows = await this.prisma.patientFinancialTransaction.findMany({
        where: { patientName: indexRow.patientName },
        select: {
          transactionType: true,
          transactionAmountInr: true,
          status: true,
        },
      });
      financeSummary = computeFinanceSummary(txRows);
      liveTransactionsCount = txRows.length;
    }

    let hasFinanceArchive = false;
    if (
      typeof this.archiveStorage.archiveObjectExists === 'function' ||
      typeof this.archiveStorage.listArchiveKeysByPrefix === 'function'
    ) {
      try {
        const storageCfg = this.archiveStorage.loadConfig();
        const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
        const matchedKey = await this.findFinanceArchiveKeyForPatient(
          storageCfg,
          cfgForRead,
          indexRow,
        );
        hasFinanceArchive = matchedKey !== null;
      } catch {
        hasFinanceArchive = false;
      }
    }

    return { financeSummary, liveTransactionsCount, hasFinanceArchive };
  }

  async viewArchiveDossier(
    archiveId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const indexRow = await this.prisma.patientArchiveIndex.findUnique({
      where: { id: archiveId },
      include: { episode: { select: { episodeSequence: true } } },
    });
    if (!indexRow) {
      throw new NotFoundException(`Archive "${archiveId}" was not found.`);
    }

    if (indexRow.archiveStatus === AdmissionArchiveStatus.RESTORED) {
      const restoredActive = await this.prisma.patientAdmission.findUnique({
        where: { patientName: indexRow.patientName },
      });
      if (
        restoredActive &&
        (!indexRow.episodeId ||
          !restoredActive.currentEpisodeId ||
          restoredActive.currentEpisodeId === indexRow.episodeId)
      ) {
        const financeCtx = await this.loadDossierFinanceContext(indexRow);
        await this.auditLogs.record({
          actorId: actor.id,
          actorEmail: actor.email,
          action: 'ADMISSION_ARCHIVE_VIEWED',
          resourceType: 'PATIENT_ADMISSION_ARCHIVE',
          resourceId: indexRow.id,
          metadata: {
            patientId: indexRow.patientId,
            episodeId: indexRow.episodeId ?? null,
            source: 'RESTORED_ACTIVE_TABLE',
          },
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
        });
        return {
          archive: mapArchiveListItem(indexRow),
          readOnly: true,
          source: 'RESTORED_ACTIVE_TABLE',
          ...financeCtx,
          patient: restoredActive,
        };
      }

      // Readmission-restored or subsequently re-archived: the B2 archive pair is
      // permanently deleted after restore, so serve the preserved PostgreSQL episode
      // snapshot instead of attempting to fetch a deleted B2 sidecar.
      if (
        indexRow.episodeId &&
        typeof this.prisma.admissionEpisode?.findUnique === 'function'
      ) {
        const epRow = await this.prisma.admissionEpisode.findUnique({
          where: { id: indexRow.episodeId },
        });
        const snapshot =
          epRow?.clinicalSnapshotJson &&
            typeof epRow.clinicalSnapshotJson === 'object' &&
            !Array.isArray(epRow.clinicalSnapshotJson)
            ? (epRow.clinicalSnapshotJson as Record<string, unknown>)
            : null;
        if (epRow && snapshot) {
          const financeCtx = await this.loadDossierFinanceContext(indexRow);
          await this.auditLogs.record({
            actorId: actor.id,
            actorEmail: actor.email,
            action: 'ADMISSION_ARCHIVE_VIEWED',
            resourceType: 'PATIENT_ADMISSION_ARCHIVE',
            resourceId: indexRow.id,
            metadata: {
              patientId: indexRow.patientId,
              episodeId: indexRow.episodeId,
              source: 'RESTORED_EPISODE_SNAPSHOT',
            },
            ipAddress: clientInfo.ipAddress,
            userAgent: clientInfo.userAgent,
          });
          return {
            archive: mapArchiveListItem(indexRow),
            readOnly: true,
            source: 'RESTORED_EPISODE_SNAPSHOT',
            episode: {
              id: epRow.id,
              episodeSequence: epRow.episodeSequence,
              admissionDate: epRow.admissionDate.toISOString().slice(0, 10),
              dischargeDate: epRow.dischargeDate
                ? epRow.dischargeDate.toISOString().slice(0, 10)
                : indexRow.dischargeDate.toISOString().slice(0, 10),
            },
            ...financeCtx,
            patient: snapshot,
          };
        }
      }

      throw new NotFoundException(
        `Archive for "${indexRow.patientName}" (${indexRow.patientId}) has already been restored and its encrypted Backblaze B2 archive has been permanently deleted.`,
      );
    }

    if (!indexRow.sidecarKey) {
      throw new BadRequestException(
        `Archive "${archiveId}" is missing encrypted sidecar metadata.`,
      );
    }

    const storageCfg = this.archiveStorage.loadConfig();
    const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
    let encryptedSidecar: Buffer;
    let sidecar: ArchiveSidecarPayload;
    try {
      encryptedSidecar = await this.archiveStorage.downloadArchiveObject(
        cfgForRead,
        indexRow.sidecarKey,
      );
      sidecar = decryptArchiveSidecar(
        encryptedSidecar,
        storageCfg.encryptionKeyring ?? storageCfg.encryptionKey,
        indexRow.sidecarChecksumSha256,
      );
    } catch (err) {
      mapArchiveReadError(
        err,
        `archive "${indexRow.patientName}" (${indexRow.patientId})`,
      );
    }

    const txRows = await this.prisma.patientFinancialTransaction.findMany({
      where: { patientName: indexRow.patientName },
      select: {
        transactionType: true,
        transactionAmountInr: true,
        status: true,
      },
    });
    const financeSummary = computeFinanceSummary(txRows);

    let hasFinanceArchive = false;
    if (
      typeof this.archiveStorage.archiveObjectExists === 'function' ||
      typeof this.archiveStorage.listArchiveKeysByPrefix === 'function'
    ) {
      const matchedKey = await this.findFinanceArchiveKeyForPatient(
        storageCfg,
        cfgForRead,
        indexRow,
      ).catch(() => null);
      hasFinanceArchive = matchedKey !== null;
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_ARCHIVE_VIEWED',
      resourceType: 'PATIENT_ADMISSION_ARCHIVE',
      resourceId: indexRow.id,
      metadata: {
        patientId: indexRow.patientId,
        episodeId: indexRow.episodeId ?? null,
        source: 'B2_ENCRYPTED_SIDECAR',
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      archive: mapArchiveListItem(indexRow),
      readOnly: true,
      source: 'B2_ENCRYPTED_SIDECAR',
      archivedAtIso: sidecar.archivedAtIso,
      episode: sidecar.episode,
      financeSummary,
      liveTransactionsCount: txRows.length,
      hasFinanceArchive,
      patient: sidecar.patient,
    };
  }

  async getArchivedFinanceLedger(
    archiveId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const indexRow = await this.prisma.patientArchiveIndex.findUnique({
      where: { id: archiveId },
    });
    if (!indexRow) {
      throw new NotFoundException(`Archive "${archiveId}" was not found.`);
    }

    const storageCfg = this.archiveStorage.loadConfig();
    const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
    const financeArchiveKey = buildFinanceRetentionArchiveKey({
      environment: storageCfg.environment,
      dischargeDate: indexRow.dischargeDate,
      patientName: indexRow.patientName,
      patientId: indexRow.patientId,
    });

    let payload: FinanceRetentionArchivePayload;
    try {
      let encrypted = await this.archiveStorage.downloadArchiveObjectIfExists(
        cfgForRead,
        financeArchiveKey,
      );
      if (
        !encrypted &&
        typeof this.archiveStorage.listArchiveKeysByPrefix === 'function'
      ) {
        const listed = await this.archiveStorage.listArchiveKeysByPrefix(
          cfgForRead,
          `finance-archives/${storageCfg.environment}/`,
        );
        const fallbackKeys = listed.filter(
          (k) =>
            k !== financeArchiveKey &&
            isFinanceArchiveKeyForPatient(
              k,
              storageCfg.environment,
              indexRow.patientId,
            ),
        );
        for (const candidateKey of fallbackKeys) {
          const candidateBuf =
            await this.archiveStorage.downloadArchiveObjectIfExists(
              cfgForRead,
              candidateKey,
            );
          if (!candidateBuf) continue;
          const decryptedCandidate = decryptArchiveBuffer(
            candidateBuf,
            storageCfg.encryptionKeyring ?? storageCfg.encryptionKey,
          );
          const candidatePayload = JSON.parse(
            decryptedCandidate.toString('utf8'),
          ) as FinanceRetentionArchivePayload;
          const candProfile = (candidatePayload.profile ?? {}) as {
            id?: unknown;
            patientId?: unknown;
          };
          const idMatches =
            candProfile.id === indexRow.patientAccountId ||
            candProfile.patientId === indexRow.patientId;
          if (idMatches) {
            encrypted = candidateBuf;
            payload = candidatePayload;
            break;
          }
        }
      }
      if (!encrypted) {
        throw new NotFoundException(
          `No archived finance ledger found in B2 for "${indexRow.patientName}" (${indexRow.patientId}).`,
        );
      }

      payload ??= JSON.parse(
        decryptArchiveBuffer(
          encrypted,
          storageCfg.encryptionKeyring ?? storageCfg.encryptionKey,
        ).toString('utf8'),
      ) as FinanceRetentionArchivePayload;
    } catch (err) {
      mapArchiveReadError(
        err,
        `finance archive for "${indexRow.patientName}" (${indexRow.patientId})`,
      );
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_FINANCE_ARCHIVE_VIEWED',
      resourceType: 'PATIENT_ADMISSION_ARCHIVE',
      resourceId: indexRow.id,
      metadata: {
        patientId: indexRow.patientId,
        transactionsCount: Array.isArray(payload.transactions)
          ? payload.transactions.length
          : 0,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      archive: mapArchiveListItem(indexRow),
      readOnly: true as const,
      exportedAtIso: payload.exportedAtIso,
      previousExportedAtIso: payload.previousExportedAtIso ?? null,
      mergedFromExistingArchive: Boolean(payload.mergedFromExistingArchive),
      financeSummary: payload.financeSummary,
      transactions: payload.transactions ?? [],
      statementsCount: Array.isArray(payload.statements)
        ? payload.statements.length
        : 0,
      emailDeliveriesCount: payload.emailDeliveriesCount ?? 0,
    };
  }

  private async deleteArchivePairWithRetry(
    cfg: ReturnType<AdmissionArchiveStorageService['loadConfig']>,
    keys: { archiveKey?: string | null; sidecarKey?: string | null },
    maxAttempts = 2,
    options?: { abortSignal?: AbortSignal },
  ): Promise<{
    deletedKeys: string[];
    deletedVersionsCount: number;
    failedKeys: Array<{ key: string; error: string }>;
  }> {
    let remainingArchiveKey = keys.archiveKey ?? null;
    let remainingSidecarKey = keys.sidecarKey ?? null;
    const deletedKeys: string[] = [];
    let deletedVersionsCount = 0;
    let failedKeys: Array<{ key: string; error: string }> = [];

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (!remainingArchiveKey && !remainingSidecarKey) {
        break;
      }
      const res = options?.abortSignal
        ? await this.archiveStorage.deleteArchivePair(
            cfg,
            {
              archiveKey: remainingArchiveKey,
              sidecarKey: remainingSidecarKey,
            },
            { abortSignal: options.abortSignal },
          )
        : await this.archiveStorage.deleteArchivePair(cfg, {
            archiveKey: remainingArchiveKey,
            sidecarKey: remainingSidecarKey,
          });
      if (res?.deletedKeys) {
        deletedKeys.push(...res.deletedKeys);
      }
      deletedVersionsCount += res?.deletedVersionsCount ?? 0;
      failedKeys = res?.failedKeys ?? [];

      if (failedKeys.length === 0 || attempt >= maxAttempts) {
        break;
      }

      const failedSet = new Set(failedKeys.map((f) => f.key));
      remainingArchiveKey =
        remainingArchiveKey && failedSet.has(remainingArchiveKey)
          ? remainingArchiveKey
          : null;
      remainingSidecarKey =
        remainingSidecarKey && failedSet.has(remainingSidecarKey)
          ? remainingSidecarKey
          : null;

      await new Promise<void>((resolve) => setTimeout(resolve, 250 * attempt));
    }

    return { deletedKeys, deletedVersionsCount, failedKeys };
  }

  async restoreArchiveById(
    archiveId: string,
    actor: AuthenticatedUserView | null,
    clientInfo: RequestClientInfo,
    options?: Partial<RestoreAdmissionArchiveInput> & {
      retryAttempt?: number;
      isAutoRetry?: boolean;
      actorIdOverride?: string | null;
      operationIdOverride?: string | null;
    },
  ) {
    if (this.archiveLock) {
      return this.archiveLock.withLockOrThrow(
        'RESTORE',
        (lock) =>
          this.restoreArchiveByIdUnlocked(
            archiveId,
            actor,
            clientInfo,
            options,
            lock,
          ),
        'PREPARING',
      );
    }
    return this.restoreArchiveByIdUnlocked(
      archiveId,
      actor,
      clientInfo,
      options,
      null,
    );
  }

  private async restoreArchiveByIdUnlocked(
    archiveId: string,
    actor: AuthenticatedUserView | null,
    clientInfo: RequestClientInfo,
    options:
      | (Partial<RestoreAdmissionArchiveInput> & {
          retryAttempt?: number;
          isAutoRetry?: boolean;
          actorIdOverride?: string | null;
          operationIdOverride?: string | null;
        })
      | undefined,
    lock: ArchiveLockHandle | null,
  ) {
    // Owner-approved §3.2: Neither mode may be chosen implicitly without caller selection.
    if (options?.mode !== 'exact' && options?.mode !== 'readmission') {
      throw new BadRequestException(
        'Explicitly select a restore method: "exact" or "readmission".',
      );
    }
    const mode: RestoreAdmissionArchiveInput['mode'] = options.mode;
    const isReadmission = mode === 'readmission';
    const operationType = isReadmission
      ? ArchiveOperationType.READMISSION_RESTORE
      : ArchiveOperationType.EXACT_RESTORE;
    const actorId =
      options.actorIdOverride !== undefined
        ? options.actorIdOverride
        : (actor?.id ?? null);
    const actorEmail = actor?.email ?? 'system-archive-retry@bsf.local';

    const indexRow = await this.prisma.patientArchiveIndex.findUnique({
      where: { id: archiveId },
      include: { episode: { select: { episodeSequence: true } } },
    });
    if (!indexRow) {
      throw new NotFoundException(`Archive "${archiveId}" was not found.`);
    }

    const existingActive = await this.prisma.patientAdmission.findUnique({
      where: { patientName: indexRow.patientName },
      select: { patientName: true, patientId: true },
    });

    if (
      indexRow.archiveStatus === AdmissionArchiveStatus.RESTORED &&
      existingActive
    ) {
      if (isB2CleanupPendingErrorMessage(indexRow.errorMessage)) {
        await lock?.setStage('CLEANUP');
        const storageCfg = this.archiveStorage.loadConfig();
        const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
        const priorAttempt = parseB2CleanupMarker(indexRow.errorMessage).attempt;
        const cleanup = await this.deleteArchivePairWithRetry(
          cfgForRead,
          {
            archiveKey: indexRow.archiveKey,
            sidecarKey: indexRow.sidecarKey,
          },
          2,
          { abortSignal: lock?.abortSignal },
        );
        const failedKeys = cleanup.failedKeys;
        const nowRetry = new Date();
        if (failedKeys.length === 0) {
          await this.prisma.patientArchiveIndex.update({
            where: { id: indexRow.id },
            data: { errorMessage: null },
          });
          await this.safeCreateOperation({
            archiveId: indexRow.id,
            patientAccountId: indexRow.patientAccountId,
            episodeId: indexRow.episodeId,
            patientId: indexRow.patientId,
            patientName: indexRow.patientName,
            operationType: ArchiveOperationType.B2_CLEANUP,
            status: ArchiveOperationStatus.COMPLETED,
            stage: 'COMPLETED',
            initiatedById: actorId,
            initiatedByEmail: actorEmail,
            lastAttemptAt: nowRetry,
            retryCount: priorAttempt + 1,
            maxAttempts: MAX_AUTO_B2_CLEANUP_RETRIES,
            b2DeleteStatus: 'DELETED_VERIFIED',
            dbStatus: 'RESTORED_VERIFIED',
            completedAt: nowRetry,
          });
          return {
            restored: true,
            completed: true,
            alreadyRestored: true,
            patientName: existingActive.patientName,
            patientId: existingActive.patientId,
            b2Deleted: true,
          };
        }
        const nextAttempt = priorAttempt + 1;
        const exhausted = nextAttempt >= MAX_AUTO_B2_CLEANUP_RETRIES;
        await this.prisma.patientArchiveIndex.update({
          where: { id: indexRow.id },
          data: {
            errorMessage: formatB2CleanupPendingMarker(
              nextAttempt,
              failedKeys,
              exhausted,
            ),
          },
        });
        await this.safeCreateOperation({
          archiveId: indexRow.id,
          patientAccountId: indexRow.patientAccountId,
          episodeId: indexRow.episodeId,
          patientId: indexRow.patientId,
          patientName: indexRow.patientName,
          operationType: ArchiveOperationType.B2_CLEANUP,
          status: exhausted
            ? ArchiveOperationStatus.FAILED
            : ArchiveOperationStatus.CLEANUP_PENDING,
          stage: exhausted ? 'B2_CLEANUP_EXHAUSTED' : 'B2_CLEANUP_PENDING',
          initiatedById: actorId,
          initiatedByEmail: actorEmail,
          lastAttemptAt: nowRetry,
          nextRetryAt: exhausted ? null : computeNextRetryAt(nextAttempt, nowRetry),
          retryCount: nextAttempt,
          maxAttempts: MAX_AUTO_B2_CLEANUP_RETRIES,
          b2DeleteStatus: exhausted ? 'FAILED' : 'PENDING',
          dbStatus: 'RESTORED_VERIFIED',
          orphanedB2Keys: failedKeys.map((f) => f.key),
          failureReason: failedKeys
            .map((f) => `${f.key} (${f.error})`)
            .join('; ')
            .slice(0, 500),
        });
        return {
          restored: true,
          completed: false,
          alreadyRestored: true,
          patientName: existingActive.patientName,
          patientId: existingActive.patientId,
          b2Deleted: false,
          b2CleanupPending: !exhausted,
          b2CleanupWarning: `Already restored to active PostgreSQL Admissions, but deleting the B2 archive failed for: ${failedKeys.map((f) => `${f.key} (${f.error})`).join('; ')}. Automatic retry has been scheduled.`,
        };
      }
      return {
        restored: true,
        completed: true,
        alreadyRestored: true,
        patientName: existingActive.patientName,
        patientId: existingActive.patientId,
      };
    }

    if (existingActive) {
      if (
        indexRow.archiveStatus === AdmissionArchiveStatus.RESTORE_PENDING &&
        existingActive.patientId === indexRow.patientId
      ) {
        await this.prisma.patientArchiveIndex.update({
          where: { id: indexRow.id },
          data: {
            archiveStatus: AdmissionArchiveStatus.RESTORED,
            restoredAt: indexRow.restoredAt ?? new Date(),
            restoredById: indexRow.restoredById ?? actorId,
            errorMessage: null,
          },
        });
        const storageCfg = this.archiveStorage.loadConfig();
        const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
        const cleanup = await this.deleteArchivePairWithRetry(
          cfgForRead,
          {
            archiveKey: indexRow.archiveKey,
            sidecarKey: indexRow.sidecarKey,
          },
          2,
          { abortSignal: lock?.abortSignal },
        );
        const failedKeys = cleanup.failedKeys;
        const nowCleanup = new Date();
        if (failedKeys.length > 0) {
          await this.prisma.patientArchiveIndex.update({
            where: { id: indexRow.id },
            data: {
              errorMessage: formatB2CleanupPendingMarker(1, failedKeys),
            },
          });
          await this.safeCreateOperation({
            archiveId: indexRow.id,
            patientAccountId: indexRow.patientAccountId,
            episodeId: indexRow.episodeId,
            patientId: indexRow.patientId,
            patientName: indexRow.patientName,
            operationType: ArchiveOperationType.B2_CLEANUP,
            status: ArchiveOperationStatus.CLEANUP_PENDING,
            stage: 'B2_CLEANUP_PENDING',
            initiatedById: actorId,
            initiatedByEmail: actorEmail,
            lastAttemptAt: nowCleanup,
            nextRetryAt: computeNextRetryAt(1, nowCleanup),
            retryCount: 1,
            maxAttempts: MAX_AUTO_B2_CLEANUP_RETRIES,
            b2DeleteStatus: 'PENDING',
            dbStatus: 'RESTORED_VERIFIED',
            orphanedB2Keys: failedKeys.map((f) => f.key),
            failureReason: failedKeys
              .map((f) => `${f.key} (${f.error})`)
              .join('; ')
              .slice(0, 500),
          });
        }
        return {
          restored: true,
          completed: failedKeys.length === 0,
          alreadyRestored: true,
          patientName: existingActive.patientName,
          patientId: existingActive.patientId,
          b2Deleted: failedKeys.length === 0,
          ...(failedKeys.length > 0
            ? {
              b2CleanupPending: true,
              b2CleanupWarning: `Restored to active PostgreSQL Admissions, but deleting the B2 archive failed for: ${failedKeys.map((f) => `${f.key} (${f.error})`).join('; ')}. Automatic retry has been scheduled.`,
            }
            : {}),
        };
      }
      throw new ConflictException(
        `Cannot restore "${indexRow.patientName}" because an active admission record with that name already exists.`,
      );
    }

    // Refuse restoring from an archive flagged as stale after a failed episode snapshot rebuild.
    if (
      indexRow.archiveStatus === AdmissionArchiveStatus.ARCHIVED &&
      isSnapshotRebuildStaleMessage(indexRow.errorMessage)
    ) {
      throw new ConflictException(
        `Cannot restore "${indexRow.patientName}" because the latest episode snapshot rebuild to Backblaze B2 failed and the archive may be stale. Retry episode sync first.`,
      );
    }

    // Exact restore conflict guard (§6): Do not overwrite or jump back behind a newer episode.
    if (
      !isReadmission &&
      indexRow.patientAccountId &&
      indexRow.episode?.episodeSequence &&
      typeof this.prisma.admissionEpisode?.findFirst === 'function'
    ) {
      const newerEpisode = await this.prisma.admissionEpisode.findFirst({
        where: {
          patientAccountId: indexRow.patientAccountId,
          episodeSequence: { gt: indexRow.episode.episodeSequence },
        },
        select: { episodeSequence: true, admissionDate: true },
      });
      if (newerEpisode) {
        throw new ConflictException(
          `Cannot perform Exact Restore for Episode #${indexRow.episode.episodeSequence} because a newer Episode #${newerEpisode.episodeSequence} already exists for "${indexRow.patientName}". Use Readmission or restore the latest episode instead.`,
        );
      }
    }

    const storageCfg = this.archiveStorage.loadConfig();
    const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
    if (!indexRow.sidecarKey) {
      throw new BadRequestException(
        `Archive "${archiveId}" has no encrypted sidecar JSON.`,
      );
    }

    // Download & verify SQL + sidecar pair integrity + cross-consistency BEFORE mutating DB (§14)
    let encryptedSql: Buffer;
    let encryptedSidecar: Buffer;
    let sqlText: string;
    let sidecar: ArchiveSidecarPayload;
    try {
      [encryptedSql, encryptedSidecar] = await retryArchiveOperation(
        () =>
          Promise.all([
            this.archiveStorage.downloadArchiveObject(
              cfgForRead,
              indexRow.archiveKey,
            ),
            this.archiveStorage.downloadArchiveObject(
              cfgForRead,
              indexRow.sidecarKey!,
            ),
          ]),
        { maxAttempts: 2, baseDelayMs: 250 },
      );

      sqlText = await decryptAndDecompressAdmissionSqlAsync(
        encryptedSql,
        storageCfg.encryptionKeyring ?? storageCfg.encryptionKey,
        indexRow.archiveChecksumSha256,
      );
      sidecar = decryptArchiveSidecar(
        encryptedSidecar,
        storageCfg.encryptionKeyring ?? storageCfg.encryptionKey,
        indexRow.sidecarChecksumSha256,
      );
    } catch (err) {
      mapArchiveReadError(
        err,
        `archive "${indexRow.patientName}" (${indexRow.patientId})`,
      );
    }

    const consistency = validateArchivePairConsistency(sqlText, sidecar, {
      patientId: indexRow.patientId,
      patientName: indexRow.patientName,
      admissionDate: indexRow.admissionDate,
      dischargeDate: indexRow.dischargeDate,
      episodeId: indexRow.episodeId,
    });
    if (!consistency.valid) {
      await this.safeCreateOperation({
        archiveId: indexRow.id,
        patientAccountId: indexRow.patientAccountId,
        episodeId: indexRow.episodeId,
        episodeSequence: indexRow.episode?.episodeSequence ?? null,
        patientId: indexRow.patientId,
        patientName: indexRow.patientName,
        operationType,
        status: ArchiveOperationStatus.FAILED,
        stage: 'CROSS_VALIDATION_FAILED',
        initiatedById: actorId,
        initiatedByEmail: actorEmail,
        lastAttemptAt: new Date(),
        retryCount: 1,
        maxAttempts: MAX_AUTO_RESTORE_RETRIES,
        dbStatus: 'UNCHANGED',
        b2DeleteStatus: 'SKIPPED_SAFETY',
        failureReason: consistency.reason,
      });
      throw new UnprocessableEntityException(consistency.reason);
    }

    const p = sidecar.patient;
    const previousAdmissionDate =
      parseIsoDateOrNull(p.admissionDate) ?? indexRow.admissionDate;
    const previousDischargeDate =
      parseIsoDateOrNull(p.dischargeDate) ?? indexRow.dischargeDate;
    const previousAdmissionDateIso = previousAdmissionDate
      .toISOString()
      .slice(0, 10);
    const previousDischargeDateIso = previousDischargeDate
      .toISOString()
      .slice(0, 10);

    // Owner-approved §3.3: Manual readmission date validation (historical permitted, future rejected,
    // chronological consistency against previous discharge date).
    const restoredNow = new Date();
    const todayIst = getTodayIstDateOnly(restoredNow);
    const todayIstIso = todayIst.toISOString().slice(0, 10);
    let targetAdmissionDate: Date;

    if (isReadmission) {
      const requestedDateStr = options.readmissionDate?.trim();
      if (!requestedDateStr) {
        throw new BadRequestException(
          'A manual Readmission Date (YYYY-MM-DD) is required when restoring as readmission.',
        );
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDateStr)) {
        throw new BadRequestException(
          'Readmission Date must be formatted as YYYY-MM-DD.',
        );
      }
      const parsedReqDate = new Date(`${requestedDateStr}T00:00:00.000Z`);
      if (Number.isNaN(parsedReqDate.getTime())) {
        throw new BadRequestException('Readmission Date is not a valid calendar date.');
      }
      if (parsedReqDate.getTime() > todayIst.getTime()) {
        throw new BadRequestException(
          `Readmission Date (${requestedDateStr}) cannot be in the future (today IST is ${todayIstIso}).`,
        );
      }
      if (parsedReqDate.getTime() <= previousDischargeDate.getTime()) {
        throw new BadRequestException(
          `Readmission Date (${requestedDateStr}) must be after the previous Discharge Date (${previousDischargeDateIso}) to avoid overlapping episodes.`,
        );
      }
      if (
        indexRow.patientAccountId &&
        typeof this.prisma.admissionEpisode?.findMany === 'function'
      ) {
        const siblingEpisodes = await this.prisma.admissionEpisode.findMany({
          where: { patientAccountId: indexRow.patientAccountId },
          select: {
            id: true,
            episodeSequence: true,
            admissionDate: true,
            dischargeDate: true,
          },
        });
        const conflict = findOverlappingEpisode(
          { admissionDate: requestedDateStr, dischargeDate: null },
          siblingEpisodes.map((ep) => ({
            id: ep.id,
            episodeSequence: ep.episodeSequence,
            admissionDate: ep.admissionDate.toISOString().slice(0, 10),
            dischargeDate: ep.dischargeDate
              ? ep.dischargeDate.toISOString().slice(0, 10)
              : null,
          })),
        );
        if (conflict) {
          throw new BadRequestException(
            formatEpisodeOverlapMessage(
              indexRow.patientName,
              { admissionDate: requestedDateStr, dischargeDate: null },
              conflict,
            ),
          );
        }
      }
      targetAdmissionDate = parsedReqDate;

      // Owner-approved §7: Allergies carry forward and require confirmation when present.
      const existingAllergies = asNullableString(p.allergies);
      if (
        existingAllergies &&
        !options.isAutoRetry &&
        options.allergiesConfirmed !== true
      ) {
        throw new BadRequestException(
          `Please confirm the patient's recorded allergies ("${existingAllergies}") before completing readmission.`,
        );
      }
    } else {
      targetAdmissionDate = previousAdmissionDate;
    }

    const updatedPreviousPeriods = isReadmission
      ? appendPreviousTreatmentPeriod(p.previousTreatmentPeriods, {
        admissionDate: previousAdmissionDateIso,
        dischargeDate: previousDischargeDateIso,
        totalTreatmentDays: asNullableInt(p.totalTreatmentDays),
        reasonForDischarge: asNullableString(p.reasonForDischarge),
      })
      : normalizePreviousTreatmentPeriods(p.previousTreatmentPeriods);

    const existingMarker = parseRestorePendingMarker(indexRow.errorMessage);
    const currentRetryAttempt =
      options.retryAttempt !== undefined
        ? options.retryAttempt
        : indexRow.archiveStatus === AdmissionArchiveStatus.RESTORE_PENDING
          ? existingMarker.attempt
          : 1;

    // Atomic conditional lock to prevent concurrent double-restore (§13)
    const lockMarker = formatRestorePendingMarker(
      mode,
      currentRetryAttempt,
      null,
      isReadmission ? targetAdmissionDate.toISOString().slice(0, 10) : null,
    );
    if (typeof this.prisma.patientArchiveIndex.updateMany === 'function') {
      const claim = await this.prisma.patientArchiveIndex.updateMany({
        where: {
          id: indexRow.id,
          archiveStatus: {
            in: [
              AdmissionArchiveStatus.ARCHIVED,
              AdmissionArchiveStatus.FAILED,
              AdmissionArchiveStatus.RESTORE_PENDING,
            ],
          },
        },
        data: {
          archiveStatus: AdmissionArchiveStatus.RESTORE_PENDING,
          errorMessage: lockMarker,
        },
      });
      if (claim.count === 0) {
        throw new ConflictException(
          `Archive "${archiveId}" is already being restored or has changed state. Please refresh.`,
        );
      }
    } else {
      await this.prisma.patientArchiveIndex.update({
        where: { id: indexRow.id },
        data: {
          archiveStatus: AdmissionArchiveStatus.RESTORE_PENDING,
          errorMessage: lockMarker,
        },
      });
    }

    const operationId =
      options.operationIdOverride ??
      (await this.safeCreateOperation({
        archiveId: indexRow.id,
        patientAccountId: indexRow.patientAccountId,
        episodeId: indexRow.episodeId,
        episodeSequence: indexRow.episode?.episodeSequence ?? null,
        patientId: indexRow.patientId,
        patientName: indexRow.patientName,
        operationType,
        status: ArchiveOperationStatus.RESTORE_PENDING,
        stage: 'FINANCE_FETCH_AND_DB_RESTORE',
        initiatedById: actorId,
        initiatedByEmail: actorEmail,
        initiatedAt: restoredNow,
        lastAttemptAt: restoredNow,
        retryCount: currentRetryAttempt,
        maxAttempts: MAX_AUTO_RESTORE_RETRIES,
        readmissionDate: isReadmission ? targetAdmissionDate : null,
        b2DeleteStatus: 'PENDING_AFTER_VERIFY',
        dbStatus: 'RESTORING',
      }));

    // Owner-approved §8: Fetch & strictly verify archived finance ledger snapshots from B2
    // BEFORE DB commit. If verification fails, revert RESTORE_PENDING -> ARCHIVED so the
    // patient archive is never stranded in a pending state.
    let archivedFinanceData: Awaited<
      ReturnType<AdmissionArchiveService['fetchArchivedFinanceSnapshots']>
    >;
    try {
      archivedFinanceData = await this.fetchArchivedFinanceSnapshots(
        cfgForRead,
        {
          patientId: indexRow.patientId,
          patientName: indexRow.patientName,
          patientAccountId: indexRow.patientAccountId,
          dischargeDate: previousDischargeDate,
        },
      );
    } catch (finErr) {
      const finMsg =
        finErr instanceof Error ? finErr.message : String(finErr);
      await this.prisma.patientArchiveIndex
        .update({
          where: { id: indexRow.id },
          data: {
            archiveStatus: AdmissionArchiveStatus.ARCHIVED,
            errorMessage: `Restore aborted (finance archive verification failed): ${finMsg}`.slice(
              0,
              500,
            ),
          },
        })
        .catch(() => undefined);
      await this.safeUpdateOperation(operationId, {
        status: ArchiveOperationStatus.FAILED,
        stage: 'FINANCE_ARCHIVE_VERIFICATION_FAILED',
        dbStatus: 'REVERTED_ARCHIVED',
        b2DeleteStatus: 'SKIPPED_SAFETY',
        failureReason: finMsg.slice(0, 500),
        nextRetryAt: null,
      });
      throw finErr;
    }

    const targetAdmissionDateIso = targetAdmissionDate
      .toISOString()
      .slice(0, 10);
    const targetAdmissionStatus = isReadmission
      ? 'Admitted'
      : (asNullableString(p.admissionStatus) ?? 'Discharged');
    const targetDischargeDate = isReadmission ? null : previousDischargeDate;

    const mergedMedicationRecords = isReadmission
      ? archiveCurrentMedicationsIntoHistory({
        previousMedicationRecords: asNullableString(p.medicationRecords),
        previousCurrentMedications: asNullableString(p.currentMedications),
        previousAdmissionDateIso,
        previousDischargeDateIso,
      })
      : asNullableString(p.medicationRecords);
    const targetCurrentMedications = isReadmission
      ? null
      : asNullableString(p.currentMedications);
    const targetRoomBed = isReadmission
      ? options.assignedRoomBedNo !== undefined
        ? options.assignedRoomBedNo
        : null
      : asNullableString(p.assignedRoomBedNo);
    const targetCounsellor = isReadmission
      ? options.assignedCounsellor !== undefined
        ? options.assignedCounsellor
        : asNullableString(p.assignedCounsellor)
      : asNullableString(p.assignedCounsellor);

    let expectedFinanceTxIds: string[] = [];
    let financeRestoreSummary: FinanceRestoreSummaryView = {
      archivesFound: archivedFinanceData.sourceKeys.length,
      archivedTransactionsCount: 0,
      liveTransactionsBeforeCount: 0,
      insertedCount: 0,
      skippedDuplicateCount: 0,
      totalTransactionsAfterCount: 0,
      balanceDueInr: 0,
      advanceInr: 0,
      completedPaidInr: 0,
      refundedTotalInr: 0,
      sourceKeys: archivedFinanceData.sourceKeys,
    };

    const executeRestoreTransaction = () =>
      this.prisma.$transaction(async (tx) => {
        const profile = await tx.patientFinanceProfile.upsert({
          where: { patientName: indexRow.patientName },
          create: {
            patientId: indexRow.patientId,
            patientName: indexRow.patientName,
            fatherName: asNullableString(p.fatherName),
            guardianName: asNullableString(p.guardianName),
            guardianPhoneNumber: asNullableString(p.guardianPhoneNumber),
            guardianEmail: asNullableString(p.guardianEmail),
            guardianEmailVerified: Boolean(p.guardianEmailVerified),
            statementEmailExcluded: Boolean(p.statementEmailExcluded),
            admissionStatus: targetAdmissionStatus,
            admissionDate: targetAdmissionDate,
            dischargeDate: targetDischargeDate,
            lastSettledCutoffAt: parseIsoDateOrNull(p.lastSettledCutoffAt),
            fullAddress: asNullableString(p.fullAddress),
            assignedRoomBedNo: targetRoomBed,
          },
          update: {
            guardianName: asNullableString(p.guardianName),
            guardianPhoneNumber: asNullableString(p.guardianPhoneNumber),
            admissionStatus: targetAdmissionStatus,
            admissionDate: targetAdmissionDate,
            dischargeDate: targetDischargeDate,
            assignedRoomBedNo: targetRoomBed,
          },
        });

        if (
          typeof profile.patientId === 'string' &&
          profile.patientId.trim().toLowerCase() !==
            indexRow.patientId.trim().toLowerCase()
        ) {
          throw new ConflictException(
            `Cannot restore archive for "${indexRow.patientName}" because an existing finance profile has a different Patient ID ("${profile.patientId}" vs "${indexRow.patientId}").`,
          );
        }

        const createdAdmission = await tx.patientAdmission.create({
          data: {
            patientName: indexRow.patientName,
            patientId: indexRow.patientId,
            fatherName: asNullableString(p.fatherName),
            age: asNullableInt(p.age),
            gender: asNullableString(p.gender),
            dateOfBirth: parseIsoDateOrNull(p.dateOfBirth),
            patientMobileNumber: asNullableString(p.patientMobileNumber),
            fullAddress: asNullableString(p.fullAddress),
            occupation: asNullableString(p.occupation),
            maritalStatus: asNullableString(p.maritalStatus),
            guardianName: asNullableString(p.guardianName),
            guardianPhoneNumber: asNullableString(p.guardianPhoneNumber),
            guardianEmail: asNullableString(p.guardianEmail),
            guardianEmailVerified: Boolean(p.guardianEmailVerified),
            guardianEmailVerifiedAt: parseIsoDateOrNull(
              p.guardianEmailVerifiedAt,
            ),
            guardianEmailVerificationNote: asNullableString(
              p.guardianEmailVerificationNote,
            ),
            guardianEmailVerifiedById: asNullableString(
              p.guardianEmailVerifiedById,
            ),
            statementEmailExcluded: Boolean(p.statementEmailExcluded),
            statementEmailExclusionReason: asNullableString(
              p.statementEmailExclusionReason,
            ),
            lastSettledCutoffAt: parseIsoDateOrNull(p.lastSettledCutoffAt),
            patientPhotoUrl: asNullableString(p.patientPhotoUrl),
            patientPhotoKey: asNullableString(p.patientPhotoKey),
            admissionDate: targetAdmissionDate,
            admissionTime: asNullableString(p.admissionTime),
            referredBy: asNullableString(p.referredBy),
            admissionType: asNullableString(p.admissionType),
            admissionStatus: targetAdmissionStatus,
            mainAddiction: asNullableString(p.mainAddiction),
            durationOfAddiction: asNullableString(p.durationOfAddiction),
            previousRehabHistory: asNullableString(p.previousRehabHistory),
            reasonForAdmission: asNullableString(p.reasonForAdmission),
            assignedCounsellor: targetCounsellor,
            assignedRoomBedNo: targetRoomBed,
            alcoholConsumptionHistory: asNullableString(
              p.alcoholConsumptionHistory,
            ),
            drugConsumptionHistory: asNullableString(p.drugConsumptionHistory),
            substanceType: asNullableString(p.substanceType),
            dailyConsumptionQuantity: asNullableString(
              p.dailyConsumptionQuantity,
            ),
            consumptionFrequency: asNullableString(p.consumptionFrequency),
            ageAtFirstUse: asNullableInt(p.ageAtFirstUse),
            lastConsumptionDate: parseIsoDateOrNull(p.lastConsumptionDate),
            withdrawalSymptoms: asNullableString(p.withdrawalSymptoms),
            previousRelapseHistory: asNullableString(p.previousRelapseHistory),
            familyAddictionHistory: asNullableString(p.familyAddictionHistory),
            previousMedicalIllness: asNullableString(p.previousMedicalIllness),
            currentMedicalProblems: asNullableString(p.currentMedicalProblems),
            previousSurgery: asNullableString(p.previousSurgery),
            currentMedications: targetCurrentMedications,
            allergies: asNullableString(p.allergies),
            psychiatricHistory: asNullableString(p.psychiatricHistory),
            sleepPattern: asNullableString(p.sleepPattern),
            appetite: asNullableString(p.appetite),
            mentalHealthAssessment: asNullableString(p.mentalHealthAssessment),
            doctorObservations: asNullableString(p.doctorObservations),
            emergencyMedicalNotes: asNullableString(p.emergencyMedicalNotes),
            initialAssessmentDate: parseIsoDateOrNull(p.initialAssessmentDate),
            individualCounsellingSessions: asNullableString(
              p.individualCounsellingSessions,
            ),
            familyCounsellingSessions: asNullableString(
              p.familyCounsellingSessions,
            ),
            psychiatristConsultation: asNullableString(
              p.psychiatristConsultation,
            ),
            generalPhysicianConsultation: asNullableString(
              p.generalPhysicianConsultation,
            ),
            dailyProgressReport: asNullableString(p.dailyProgressReport),
            behaviouralObservations: asNullableString(
              p.behaviouralObservations,
            ),
            treatmentPlan: asNullableString(p.treatmentPlan),
            medicationRecords: mergedMedicationRecords,
            recoveryProgress: asNullableString(p.recoveryProgress),
            dischargeDate: targetDischargeDate,
            totalTreatmentDays: isReadmission
              ? null
              : asNullableInt(p.totalTreatmentDays),
            reasonForDischarge: isReadmission
              ? null
              : asNullableString(p.reasonForDischarge),
            counsellorFinalRemarks: isReadmission
              ? null
              : asNullableString(p.counsellorFinalRemarks),
            doctorFinalRemarks: isReadmission
              ? null
              : asNullableString(p.doctorFinalRemarks),
            followUpAppointmentDate: isReadmission
              ? null
              : parseIsoDateOrNull(p.followUpAppointmentDate),
            aftercarePlan: isReadmission
              ? null
              : asNullableString(p.aftercarePlan),
            familyHandoverDetails: isReadmission
              ? null
              : asNullableString(p.familyHandoverDetails),
            previousTreatmentPeriods:
              updatedPreviousPeriods as unknown as Prisma.InputJsonValue,
            patientAccountId: profile.id,
            // Readmission leaves currentEpisodeId null so DB trigger creates a new episode.
            currentEpisodeId: isReadmission ? null : (indexRow.episodeId ?? null),
            needsDateReview: false,
            dateReviewNote: null,
            updatedById: actorId,
          },
        });

        // Owner-approved §8: Prepare archived finance merge candidates first; insert strictly
        // AFTER episodes are expanded/resequenced below so every row gets a valid episodeId
        // (or rejects restore if any archived transaction falls outside all episode ranges).
        const liveTxRows = await tx.patientFinancialTransaction.findMany({
          where: { patientName: indexRow.patientName },
          select: {
            id: true,
            transactionType: true,
            transactionAmountInr: true,
            status: true,
            transactionDate: true,
            createdAt: true,
          },
        });

        const mergeResult = mergeArchivedAndLiveFinanceTransactions({
          archivedRawList: archivedFinanceData.transactions,
          liveRows: liveTxRows,
          targetPatientName: indexRow.patientName,
          targetPatientAccountId: profile.id,
        });
        const expectedIdSet = new Set<string>(
          mergeResult.toInsert.map((c) => c.id),
        );
        for (const raw of archivedFinanceData.transactions) {
          const rawId =
            typeof raw?.id === 'string' ? raw.id.trim() : '';
          if (rawId && liveTxRows.some((r) => r.id === rawId)) {
            expectedIdSet.add(rawId);
          }
        }
        expectedFinanceTxIds = [...expectedIdSet];

        // Preserve full previous admission details/history onto the prior episode row
        // (for both readmission and exact restore) and expand any older previousTreatmentPeriods.
        const priorEpisodeFields = extractEpisodeFieldsFromPatientRecord(p, {
          includeSnapshot: true,
          overrideAdmissionDate: previousAdmissionDateIso,
          overrideDischargeDate: previousDischargeDateIso,
        });

        if (indexRow.episodeId) {
          await tx.admissionEpisode.update({
            where: { id: indexRow.episodeId },
            data: {
              isCurrentActive: !isReadmission,
              ...(isReadmission
                ? { isHistorical: true, source: 'READMISSION_SNAPSHOT' }
                : {}),
              admissionDate: previousAdmissionDate,
              dischargeDate: previousDischargeDate,
              admissionStatus: 'Discharged',
              totalTreatmentDays: priorEpisodeFields.totalTreatmentDays,
              reasonForDischarge: priorEpisodeFields.reasonForDischarge,
              assignedCounsellor: priorEpisodeFields.assignedCounsellor,
              assignedRoomBedNo: priorEpisodeFields.assignedRoomBedNo,
              admissionType: priorEpisodeFields.admissionType,
              mainAddiction: priorEpisodeFields.mainAddiction,
              reasonForAdmission: priorEpisodeFields.reasonForAdmission,
              counsellorFinalRemarks: priorEpisodeFields.counsellorFinalRemarks,
              doctorFinalRemarks: priorEpisodeFields.doctorFinalRemarks,
              followUpAppointmentDate:
                priorEpisodeFields.followUpAppointmentDate,
              aftercarePlan: priorEpisodeFields.aftercarePlan,
              familyHandoverDetails: priorEpisodeFields.familyHandoverDetails,
              medicationRecords: priorEpisodeFields.medicationRecords,
              ...(priorEpisodeFields.clinicalSnapshotJson
                ? {
                  clinicalSnapshotJson:
                    priorEpisodeFields.clinicalSnapshotJson as unknown as Prisma.InputJsonValue,
                }
                : {}),
            },
          });
        } else if (
          isReadmission &&
          typeof tx.admissionEpisode?.create === 'function'
        ) {
          const lastSeq =
            typeof tx.admissionEpisode?.findFirst === 'function'
              ? await tx.admissionEpisode.findFirst({
                where: { patientAccountId: profile.id },
                orderBy: { episodeSequence: 'desc' },
                select: { episodeSequence: true },
              })
              : null;
          await tx.admissionEpisode.create({
            data: {
              patientAccountId: profile.id,
              patientId: indexRow.patientId,
              patientName: indexRow.patientName,
              admissionDate: previousAdmissionDate,
              dischargeDate: previousDischargeDate,
              admissionStatus: 'Discharged',
              episodeSequence: (lastSeq?.episodeSequence ?? 0) + 1,
              isCurrentActive: false,
              isHistorical: true,
              source: 'READMISSION_SNAPSHOT',
              totalTreatmentDays: priorEpisodeFields.totalTreatmentDays,
              reasonForDischarge: priorEpisodeFields.reasonForDischarge,
              assignedCounsellor: priorEpisodeFields.assignedCounsellor,
              assignedRoomBedNo: priorEpisodeFields.assignedRoomBedNo,
              admissionType: priorEpisodeFields.admissionType,
              mainAddiction: priorEpisodeFields.mainAddiction,
              reasonForAdmission: priorEpisodeFields.reasonForAdmission,
              counsellorFinalRemarks: priorEpisodeFields.counsellorFinalRemarks,
              doctorFinalRemarks: priorEpisodeFields.doctorFinalRemarks,
              followUpAppointmentDate:
                priorEpisodeFields.followUpAppointmentDate,
              aftercarePlan: priorEpisodeFields.aftercarePlan,
              familyHandoverDetails: priorEpisodeFields.familyHandoverDetails,
              medicationRecords: priorEpisodeFields.medicationRecords,
              ...(priorEpisodeFields.clinicalSnapshotJson
                ? {
                  clinicalSnapshotJson:
                    priorEpisodeFields.clinicalSnapshotJson as unknown as Prisma.InputJsonValue,
                }
                : {}),
            },
          });
        }

        await syncPreviousPeriodsToEpisodes(tx, {
          patientAccountId: profile.id,
          patientId: indexRow.patientId,
          patientName: indexRow.patientName,
          previousTreatmentPeriods: updatedPreviousPeriods,
          excludeEpisodeId: indexRow.episodeId,
          source: 'READMISSION_SNAPSHOT',
          resequence: false,
        });

        // On readmission, the DB AFTER INSERT trigger creates the new active episode row
        // without the extra clinical summary columns. Sync them now so the new episode
        // immediately reflects assigned counsellor, room/bed, admission type, etc.
        if (
          isReadmission &&
          typeof tx.patientAdmission?.findUnique === 'function' &&
          typeof tx.admissionEpisode?.update === 'function'
        ) {
          const freshAdmission = await tx.patientAdmission.findUnique({
            where: { patientName: indexRow.patientName },
          });
          const newEpisodeId = freshAdmission?.currentEpisodeId ?? null;
          if (newEpisodeId && newEpisodeId !== indexRow.episodeId) {
            const newEpFields = extractEpisodeFieldsFromPatientRecord(
              (freshAdmission ?? createdAdmission) as unknown as Record<
                string,
                unknown
              >,
              { includeSnapshot: false },
            );
            await tx.admissionEpisode.update({
              where: { id: newEpisodeId },
              data: {
                isCurrentActive: true,
                isHistorical: false,
                source: 'LIVE_ADMISSION',
                totalTreatmentDays: newEpFields.totalTreatmentDays,
                reasonForDischarge: newEpFields.reasonForDischarge,
                assignedCounsellor: newEpFields.assignedCounsellor,
                assignedRoomBedNo: newEpFields.assignedRoomBedNo,
                admissionType: newEpFields.admissionType,
                mainAddiction: newEpFields.mainAddiction,
                reasonForAdmission: newEpFields.reasonForAdmission,
                counsellorFinalRemarks: newEpFields.counsellorFinalRemarks,
                doctorFinalRemarks: newEpFields.doctorFinalRemarks,
                followUpAppointmentDate: newEpFields.followUpAppointmentDate,
                aftercarePlan: newEpFields.aftercarePlan,
                familyHandoverDetails: newEpFields.familyHandoverDetails,
                medicationRecords: newEpFields.medicationRecords,
              },
            });
          }
        }

        await resequencePatientEpisodes(tx, profile.id);

        // Strictly resolve episodeId for every archived transaction candidate before INSERT
        // so zero rows can ever be restored hanging with episode_id IS NULL.
        let insertedCount = 0;
        if (mergeResult.toInsert.length > 0) {
          const postRestoreEpisodes =
            typeof tx.admissionEpisode?.findMany === 'function'
              ? await tx.admissionEpisode.findMany({
                  where: { patientAccountId: profile.id },
                  select: {
                    id: true,
                    admissionDate: true,
                    dischargeDate: true,
                    episodeSequence: true,
                  },
                  orderBy: [{ admissionDate: 'asc' }, { episodeSequence: 'asc' }],
                })
              : [];

          const linkedCandidates = mergeResult.toInsert.map((candidate) => {
            if (postRestoreEpisodes.length === 0) {
              throw new BadRequestException(
                `Cannot restore archived financial transactions for "${indexRow.patientName}" because no treatment episodes are available to link them.`,
              );
            }
            const resolvedEpisodeId = resolveEpisodeIdForTransactionDate(
              candidate.transactionDate,
              postRestoreEpisodes,
              { enforceTodayCap: false },
            );
            if (!resolvedEpisodeId) {
              throw new BadRequestException(
                `Archive restore blocked: archived transaction (${candidate.id}) cannot be linked to any treatment episode. ${describeTransactionDateRejection(candidate.transactionDate, postRestoreEpisodes)}`,
              );
            }
            return { ...candidate, episodeId: resolvedEpisodeId };
          });

          if (typeof tx.patientFinancialTransaction.createMany === 'function') {
            const batchRes = await tx.patientFinancialTransaction.createMany({
              data: linkedCandidates,
              skipDuplicates: true,
            });
            insertedCount = batchRes.count;
          } else if (
            typeof tx.patientFinancialTransaction.create === 'function'
          ) {
            for (const candidate of linkedCandidates) {
              await tx.patientFinancialTransaction.create({ data: candidate });
              insertedCount += 1;
            }
          }
        }

        const finalTxRows =
          insertedCount > 0 &&
          typeof tx.patientFinancialTransaction?.findMany === 'function'
            ? await tx.patientFinancialTransaction.findMany({
                where: {
                  OR: [
                    { patientAccountId: profile.id },
                    { patientName: indexRow.patientName },
                  ],
                },
                select: {
                  id: true,
                  transactionType: true,
                  transactionAmountInr: true,
                  status: true,
                  transactionDate: true,
                  createdAt: true,
                },
              })
            : [
                ...liveTxRows,
                ...mergeResult.toInsert.slice(0, insertedCount),
              ];
        financeRestoreSummary = buildFinanceRestoreSummaryView({
          archivesFound: archivedFinanceData.sourceKeys.length,
          archivedTransactionsCount: mergeResult.archivedValidCount,
          liveTransactionsBeforeCount: liveTxRows.length,
          insertedCount,
          skippedDuplicateCount: mergeResult.skippedDuplicateCount,
          finalRows: finalTxRows,
          sourceKeys: archivedFinanceData.sourceKeys,
          statementsCount: archivedFinanceData.statementsCount,
          emailDeliveriesCount: archivedFinanceData.emailDeliveriesCount,
        });

        await relinkPatientTransactionsToEpisodes(tx, profile.id);

        await tx.patientArchiveIndex.update({
          where: { id: indexRow.id },
          data: {
            archiveStatus: AdmissionArchiveStatus.RESTORED,
            restoredAt: restoredNow,
            restoredById: actorId,
            errorMessage: null,
          },
        });
      });

    try {
      await retryArchiveOperation(executeRestoreTransaction, {
        maxAttempts: 3,
        baseDelayMs: 200,
      });
    } catch (restoreErr) {
      const msg =
        restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
      const postFailureActive = await this.prisma.patientAdmission
        .findUnique({
          where: { patientName: indexRow.patientName },
          select: { patientName: true, patientId: true },
        })
        .catch(() => null);

      if (postFailureActive && postFailureActive.patientId === indexRow.patientId) {
        await this.prisma.patientArchiveIndex
          .update({
            where: { id: indexRow.id },
            data: {
              archiveStatus: AdmissionArchiveStatus.RESTORED,
              restoredAt: restoredNow,
              restoredById: actorId,
              errorMessage: null,
            },
          })
          .catch(() => undefined);
      } else {
        const nextRetryAt =
          isNonRetryableArchiveError(restoreErr)
            ? null
            : computeNextRetryAt(currentRetryAttempt, new Date());
        await this.prisma.patientArchiveIndex
          .update({
            where: { id: indexRow.id },
            data: {
              archiveStatus: AdmissionArchiveStatus.ARCHIVED,
              errorMessage: `Restore failed and reverted to ARCHIVED: ${msg}`.slice(
                0,
                500,
              ),
            },
          })
          .catch(() => undefined);
        await this.safeUpdateOperation(operationId, {
          status: ArchiveOperationStatus.FAILED,
          stage: 'DB_RESTORE_FAILED',
          dbStatus: 'REVERTED_ARCHIVED',
          b2DeleteStatus: 'SKIPPED_SAFETY',
          failureReason: msg.slice(0, 500),
          nextRetryAt,
        });
        throw restoreErr;
      }
    }

    const verifiedActive = await this.prisma.patientAdmission.findUnique({
      where: { patientName: indexRow.patientName },
      select: { patientName: true, patientId: true },
    });
    if (!verifiedActive) {
      await this.prisma.patientArchiveIndex
        .update({
          where: { id: indexRow.id },
          data: {
            archiveStatus: AdmissionArchiveStatus.ARCHIVED,
            errorMessage:
              'Restore verification failed: active row missing after commit; reverted to ARCHIVED.',
          },
        })
        .catch(() => undefined);
      await this.safeUpdateOperation(operationId, {
        status: ArchiveOperationStatus.FAILED,
        stage: 'POST_COMMIT_VERIFICATION_FAILED',
        dbStatus: 'VERIFICATION_FAILED',
        b2DeleteStatus: 'SKIPPED_SAFETY',
        failureReason:
          'Active admission row missing after commit; reverted to ARCHIVED.',
      });
      throw new Error(
        `Restore verification failed: "${indexRow.patientName}" not present in patient_admissions after commit.`,
      );
    }

    // Delete ONLY this restored episode's encrypted patient archive & sidecar
    // AFTER PostgreSQL + finance verification succeed.
    const cleanup = await this.deleteArchivePairWithRetry(
      cfgForRead,
      {
        archiveKey: indexRow.archiveKey,
        sidecarKey: indexRow.sidecarKey,
      },
      2,
      { abortSignal: lock?.abortSignal },
    );

    // Option 5B: Delete restored finance-ledger.json.enc ONLY after independently
    // verifying every merged transaction ID exists in live PostgreSQL.
    // On any verification/delete failure, queue into orphanedB2Keys / CLEANUP_PENDING.
    let financeArchivesDeletedCount = 0;
    let financeDeletedVersionsCount = 0;
    const financeFailedKeys: Array<{ key: string; error: string }> = [];
    if (
      archivedFinanceData.sourceKeys.length > 0 &&
      typeof this.archiveStorage.deleteAndVerifyExactKeys === 'function'
    ) {
      let allFinanceRowsVerified = true;
      if (
        expectedFinanceTxIds.length > 0 &&
        typeof this.prisma.patientFinancialTransaction?.findMany === 'function'
      ) {
        try {
          const verifiedRows =
            await this.prisma.patientFinancialTransaction.findMany({
              where: { id: { in: expectedFinanceTxIds } },
              select: { id: true },
            });
          const presentIds = new Set(verifiedRows.map((r) => r.id));
          allFinanceRowsVerified = expectedFinanceTxIds.every((id) =>
            presentIds.has(id),
          );
        } catch (verifyErr) {
          allFinanceRowsVerified = false;
          const vMsg =
            verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
          this.logger.warn(
            `Post-restore finance row verification failed before B2 cleanup archiveId=${indexRow.id}: ${vMsg}`,
          );
        }
      }

      if (allFinanceRowsVerified) {
        let remainingFinanceKeys = [...archivedFinanceData.sourceKeys];
        let lastFinanceFailed: Array<{ key: string; error: string }> = [];
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          if (remainingFinanceKeys.length === 0) break;
          const finDel = await this.archiveStorage.deleteAndVerifyExactKeys(
            cfgForRead,
            remainingFinanceKeys,
            lock?.abortSignal ? { abortSignal: lock.abortSignal } : undefined,
          );
          financeArchivesDeletedCount += finDel.deletedKeys.length;
          financeDeletedVersionsCount += finDel.deletedVersionsCount;
          lastFinanceFailed = finDel.failedKeys;
          if (lastFinanceFailed.length === 0 || attempt >= 2) break;
          remainingFinanceKeys = lastFinanceFailed.map((f) => f.key);
          await new Promise<void>((resolve) =>
            setTimeout(resolve, 250 * attempt),
          );
        }
        financeFailedKeys.push(...lastFinanceFailed);
      } else {
        for (const fKey of archivedFinanceData.sourceKeys) {
          financeFailedKeys.push({
            key: fKey,
            error:
              'Post-restore PostgreSQL finance verification incomplete; retained in B2 for safe retry.',
          });
        }
      }
    }

    const failedKeys = [...cleanup.failedKeys, ...financeFailedKeys];
    const totalDeletedVersionsCount =
      cleanup.deletedVersionsCount + financeDeletedVersionsCount;

    if (failedKeys.length > 0) {
      await this.prisma.patientArchiveIndex
        .update({
          where: { id: indexRow.id },
          data: {
            errorMessage: formatB2CleanupPendingMarker(1, failedKeys),
          },
        })
        .catch((err: unknown) => {
          const errMsg = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `Failed persisting B2 cleanup retry marker archiveId=${indexRow.id}: ${errMsg}`,
          );
        });
      await this.safeUpdateOperation(operationId, {
        status: ArchiveOperationStatus.CLEANUP_PENDING,
        stage: 'B2_CLEANUP_PENDING',
        dbStatus: 'RESTORED_VERIFIED',
        b2DeleteStatus: 'PENDING',
        retryCount: 1,
        nextRetryAt: computeNextRetryAt(1, new Date()),
        orphanedB2Keys: failedKeys.map((f) => f.key),
        failureReason: `B2 deletion pending: ${failedKeys.map((f) => `${f.key} (${f.error})`).join('; ')}`.slice(
          0,
          500,
        ),
        metadataJson: {
          archiveBucket: indexRow.archiveBucket,
          financeRestoreSummary,
          financeArchivesDeletedCount,
          financeDeletedVersionsCount,
        } as unknown as Prisma.InputJsonValue,
      });
    } else {
      await this.safeUpdateOperation(operationId, {
        status: ArchiveOperationStatus.COMPLETED,
        stage: 'COMPLETED',
        dbStatus: 'RESTORED_VERIFIED',
        b2DeleteStatus: 'DELETED_VERIFIED',
        completedAt: new Date(),
        nextRetryAt: null,
        failureReason: null,
        metadataJson: {
          financeRestoreSummary,
          deletedVersionsCount: totalDeletedVersionsCount,
          financeArchivesDeletedCount,
          financeDeletedVersionsCount,
        } as unknown as Prisma.InputJsonValue,
      });
    }

    await this.auditLogs.record({
      actorId,
      actorEmail,
      action: options.isAutoRetry
        ? 'ADMISSION_ARCHIVE_RESTORE_AUTO_RETRIED'
        : 'ADMISSION_ARCHIVE_RESTORED',
      resourceType: 'PATIENT_ADMISSION_ARCHIVE',
      resourceId: indexRow.id,
      metadata: {
        patientId: indexRow.patientId,
        episodeId: indexRow.episodeId ?? null,
        mode,
        readmissionDate: isReadmission ? targetAdmissionDateIso : null,
        retryAttempt: currentRetryAttempt,
        b2Deleted: failedKeys.length === 0,
        b2CleanupPending: failedKeys.length > 0,
        deletedVersionsCount: cleanup.deletedVersionsCount,
        financeArchivesFound: financeRestoreSummary.archivesFound,
        financeInsertedCount: financeRestoreSummary.insertedCount,
        financeSkippedDuplicates: financeRestoreSummary.skippedDuplicateCount,
        ...(failedKeys.length > 0
          ? { failedCleanupCount: failedKeys.length }
          : {}),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    const b2CleanupWarning =
      failedKeys.length > 0
        ? `Restored to active PostgreSQL Admissions, but deleting the B2 archive failed for: ${failedKeys.map((f) => `${f.key} (${f.error})`).join('; ')}. Automatic retry has been scheduled.`
        : undefined;

    return {
      restored: true,
      completed: failedKeys.length === 0,
      alreadyRestored: false,
      mode,
      patientName: indexRow.patientName,
      patientId: indexRow.patientId,
      admissionDate: targetAdmissionDateIso,
      admissionStatus: targetAdmissionStatus,
      previousTreatmentPeriodsCount: updatedPreviousPeriods.length,
      b2Deleted: failedKeys.length === 0,
      financeRestoreSummary,
      ...(failedKeys.length > 0 ? { b2CleanupPending: true } : {}),
      ...(b2CleanupWarning ? { b2CleanupWarning } : {}),
    };
  }

  /**
   * Automatic recovery & retry processor honoring the owner-approved 5-attempt schedule:
   * Attempt 1: immediate, Attempt 2: +1m, Attempt 3: +5m, Attempt 4: +15m, Attempt 5: +30m.
   */
  async reconcilePendingArchives(options?: {
    dryRun?: boolean;
    staleMs?: number;
    ignoreCooldown?: boolean;
    isArchiveLockHeld?: () => Promise<boolean>;
    interPatientYieldMs?: number;
    lockContentionDelaysMs?: readonly number[];
  }) {
    const dryRun = options?.dryRun ?? false;
    const staleMs = options?.staleMs ?? STALE_ARCHIVE_LOCK_MS;
    const ignoreCooldown = options?.ignoreCooldown ?? false;
    const yieldMs =
      options?.interPatientYieldMs ?? ARCHIVE_RECONCILE_INTER_PATIENT_YIELD_MS;
    const now = new Date();
    const staleCutoff = new Date(now.getTime() - staleMs);

    const isLockCurrentlyHeld = async (): Promise<boolean> => {
      if (options?.isArchiveLockHeld) {
        try {
          return await options.isArchiveLockHeld();
        } catch {
          return true;
        }
      }
      if (this.archiveLock) {
        try {
          return await this.archiveLock.isLocked();
        } catch {
          return true;
        }
      }
      return false;
    };

    const runOneWithFreshLock = async <T>(
      opType: 'RECONCILE' | 'RESTORE' | 'B2_CLEANUP',
      stage: 'PREPARING' | 'CLEANUP',
      fn: (lock: ArchiveLockHandle | null) => Promise<T>,
    ): Promise<
      { status: 'SUCCESS'; value: T } | { status: 'DEFERRED_LOCK_BUSY' }
    > => {
      if (!this.archiveLock) {
        return { status: 'SUCCESS', value: await fn(null) };
      }
      const lockSvc = this.archiveLock;
      const outcome = await executeWithFreshLockRetry(
        () => lockSvc.tryWithLock(opType, (handle) => fn(handle), stage),
        { delaysMs: options?.lockContentionDelaysMs },
      );
      return outcome.status === 'SUCCESS'
        ? { status: 'SUCCESS', value: outcome.value }
        : { status: 'DEFERRED_LOCK_BUSY' };
    };

    const yieldBetweenPatients = async () => {
      if (yieldMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, yieldMs));
      }
    };

    let storageCfg: ReturnType<AdmissionArchiveStorageService['loadConfig']> | null =
      null;
    try {
      storageCfg = this.archiveStorage.loadConfig();
    } catch {
      storageCfg = null;
    }

    const [staleArchiving, staleRestorePending, pendingB2Cleanups] =
      await Promise.all([
        this.prisma.patientArchiveIndex.findMany({
          where: {
            archiveStatus: AdmissionArchiveStatus.ARCHIVING,
            updatedAt: { lt: staleCutoff },
          },
          select: { id: true, archiveStatus: true },
        }),
        this.prisma.patientArchiveIndex.findMany({
          where: {
            archiveStatus: AdmissionArchiveStatus.RESTORE_PENDING,
            updatedAt: { lt: staleCutoff },
          },
        }),
        this.prisma.patientArchiveIndex.findMany({
          where: {
            archiveStatus: AdmissionArchiveStatus.RESTORED,
            errorMessage: { startsWith: B2_CLEANUP_PENDING_PREFIX },
          },
        }),
      ]);

    const rawOrphanOps =
      typeof this.prisma.admissionArchiveOperation?.findMany === 'function'
        ? await this.prisma.admissionArchiveOperation.findMany({
            where: {
              status: {
                in: [
                  ArchiveOperationStatus.FAILED,
                  ArchiveOperationStatus.CLEANUP_PENDING,
                ],
              },
              orphanedB2Keys: { not: Prisma.DbNull },
              NOT: { stage: 'B2_CLEANUP_EXHAUSTED' },
              OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
            },
            select: {
              id: true,
              archiveId: true,
              patientAccountId: true,
              patientId: true,
              retryCount: true,
              maxAttempts: true,
              orphanedB2Keys: true,
              metadataJson: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'asc' },
            take: 200,
          })
        : [];

    const orphanOps = rawOrphanOps
      .filter((op) => {
        const retryCount = op.retryCount ?? 0;
        const maxAttempts = op.maxAttempts ?? MAX_AUTO_B2_CLEANUP_RETRIES;
        return retryCount < maxAttempts;
      })
      .slice(0, 50);

    const summary = {
      dryRun,
      b2Configured: storageCfg !== null,
      staleArchivingFound: staleArchiving.length,
      resetArchivingToFailedCount: 0,
      staleRestorePendingFound: staleRestorePending.length,
      finalizedRestoredCount: 0,
      retriedRestoreCount: 0,
      revertedRestoreToArchivedCount: 0,
      failedRestoreCount: 0,
      b2CleanupPendingFound: pendingB2Cleanups.length,
      b2CleanupCompletedCount: 0,
      b2CleanupRetriedCount: 0,
      b2CleanupExhaustedCount: 0,
      orphanOpsFound: orphanOps.length,
      orphanedKeysCleanedCount: 0,
      orphanedKeysFailedCount: 0,
      deferredLockBusyCount: 0,
    };

    if (dryRun) {
      return summary;
    }

    // 1. Stale ARCHIVING -> FAILED (never mutate while an active archive lock owner exists)
    if (staleArchiving.length > 0 && !(await isLockCurrentlyHeld())) {
      const repairOutcome = await runOneWithFreshLock(
        'RECONCILE',
        'PREPARING',
        async () =>
          this.prisma.patientArchiveIndex.updateMany({
            where: {
              id: { in: staleArchiving.map((r) => r.id) },
              archiveStatus: AdmissionArchiveStatus.ARCHIVING,
              updatedAt: { lt: staleCutoff },
            },
            data: {
              archiveStatus: AdmissionArchiveStatus.FAILED,
              errorMessage:
                'Marked FAILED by admission-archive-reconcile after verifying lock is unheld past timeout.',
            },
          }),
      );
      if (repairOutcome.status === 'SUCCESS') {
        summary.resetArchivingToFailedCount = repairOutcome.value.count;
      } else {
        summary.deferredLockBusyCount += staleArchiving.length;
      }
      await yieldBetweenPatients();
    }

    // 2. Stale RESTORE_PENDING -> acquire fresh global lock INDEPENDENTLY per patient.
    //    Re-read inside the lock to prevent TOCTOU races with freshly completed restores.
    for (const staleRow of staleRestorePending) {
      const perPatientOutcome = await runOneWithFreshLock(
        'RESTORE',
        'PREPARING',
        async (lock) => {
          const freshRow =
            typeof this.prisma.patientArchiveIndex?.findUnique === 'function'
              ? await this.prisma.patientArchiveIndex.findUnique({
                  where: { id: staleRow.id },
                })
              : staleRow;
          if (
            !freshRow ||
            freshRow.archiveStatus !== AdmissionArchiveStatus.RESTORE_PENDING ||
            freshRow.updatedAt >= staleCutoff
          ) {
            return;
          }
          const row = freshRow;
          const activeRow = await this.prisma.patientAdmission.findUnique({
            where: { patientName: row.patientName },
            select: { patientName: true, patientId: true },
          });

          if (activeRow) {
            if (activeRow.patientId === row.patientId) {
              let cleanupFailedKeys: Array<{ key: string; error: string }> = [];
              if (storageCfg && (row.archiveKey || row.sidecarKey)) {
                await lock?.setStage('CLEANUP');
                lock?.assertOwned();
                const cleanup = await this.deleteArchivePairWithRetry(
                  { ...storageCfg, bucket: row.archiveBucket },
                  { archiveKey: row.archiveKey, sidecarKey: row.sidecarKey },
                  2,
                  { abortSignal: lock?.abortSignal },
                );
                cleanupFailedKeys = cleanup.failedKeys;
              }
              const needsDeferredCleanup =
                !storageCfg && Boolean(row.archiveKey || row.sidecarKey);
              await this.prisma.patientArchiveIndex.update({
                where: { id: row.id },
                data: {
                  archiveStatus: AdmissionArchiveStatus.RESTORED,
                  restoredAt: row.restoredAt ?? now,
                  errorMessage:
                    cleanupFailedKeys.length > 0
                      ? formatB2CleanupPendingMarker(1, cleanupFailedKeys)
                      : needsDeferredCleanup
                        ? formatB2CleanupPendingMarker(1, [
                            {
                              key: row.archiveKey,
                              error: 'B2 credentials unavailable during reconcile',
                            },
                          ])
                        : null,
                },
              });
              summary.finalizedRestoredCount += 1;
            } else {
              await this.prisma.patientArchiveIndex.update({
                where: { id: row.id },
                data: {
                  archiveStatus: AdmissionArchiveStatus.FAILED,
                  errorMessage:
                    'Conflicting active admission exists with a different Patient ID; manual review required.',
                },
              });
              summary.failedRestoreCount += 1;
            }
            return;
          }

          const parsed = parseRestorePendingMarker(row.errorMessage);
          if (parsed.attempt >= MAX_AUTO_RESTORE_RETRIES) {
            await this.prisma.patientArchiveIndex.update({
              where: { id: row.id },
              data: {
                archiveStatus: AdmissionArchiveStatus.ARCHIVED,
                errorMessage: `Auto-restore exhausted ${MAX_AUTO_RESTORE_RETRIES} attempts; reverted to ARCHIVED for manual retry.`,
              },
            });
            summary.revertedRestoreToArchivedCount += 1;
            return;
          }

          if (!ignoreCooldown && !isRetryDue(row.updatedAt, parsed.attempt, now)) {
            return;
          }

          if (!storageCfg) {
            await this.prisma.patientArchiveIndex.update({
              where: { id: row.id },
              data: {
                archiveStatus: AdmissionArchiveStatus.ARCHIVED,
                errorMessage:
                  'Reverted from stale RESTORE_PENDING to ARCHIVED (B2 archive credentials unavailable for automatic retry).',
              },
            });
            summary.revertedRestoreToArchivedCount += 1;
            return;
          }

          try {
            // Execute directly under the per-patient lock already owned here (no nested lock).
            await this.restoreArchiveByIdUnlocked(
              row.id,
              null,
              { ipAddress: null, userAgent: 'system-archive-reconcile' },
              {
                mode: parsed.mode,
                readmissionDate:
                  parsed.mode === 'readmission'
                    ? (parsed.readmissionDate ?? undefined)
                    : undefined,
                retryAttempt: parsed.attempt + 1,
                isAutoRetry: true,
                actorIdOverride: row.restoredById ?? null,
              },
              lock,
            );
            summary.retriedRestoreCount += 1;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (isNonRetryableArchiveError(err)) {
              await this.prisma.patientArchiveIndex
                .update({
                  where: { id: row.id },
                  data: {
                    archiveStatus: AdmissionArchiveStatus.FAILED,
                    errorMessage: `Auto-restore aborted (non-retryable): ${msg}`.slice(
                      0,
                      500,
                    ),
                  },
                })
                .catch(() => undefined);
              summary.failedRestoreCount += 1;
            } else {
              summary.revertedRestoreToArchivedCount += 1;
            }
            this.logger.warn(
              `Automatic restore retry failed archiveId=${row.id} attempt=${parsed.attempt + 1}: ${msg}`,
            );
          }
        },
      );

      if (perPatientOutcome.status === 'DEFERRED_LOCK_BUSY') {
        // Lock contention is NOT a failure — preserve pending state & do not increment counters.
        summary.deferredLockBusyCount += 1;
      }
      await yieldBetweenPatients();
    }

    // 3. RESTORED with pending B2 deletion cleanup (5 attempts: 0, 1m, 5m, 15m, 30m)
    //    Each cleanup retry (including exhaustion marking) acquires and releases a fresh
    //    global lock independently and re-verifies the row inside the lock.
    if (storageCfg) {
      for (const staleCleanupRow of pendingB2Cleanups) {
        const cleanupOutcome = await runOneWithFreshLock(
          'B2_CLEANUP',
          'CLEANUP',
          async (lock) => {
            const freshRow =
              typeof this.prisma.patientArchiveIndex?.findUnique === 'function'
                ? await this.prisma.patientArchiveIndex.findUnique({
                    where: { id: staleCleanupRow.id },
                  })
                : staleCleanupRow;
            if (
              !freshRow ||
              freshRow.archiveStatus !== AdmissionArchiveStatus.RESTORED ||
              !freshRow.errorMessage?.startsWith(B2_CLEANUP_PENDING_PREFIX)
            ) {
              return;
            }
            const row = freshRow;
            const marker = parseB2CleanupMarker(row.errorMessage);
            if (marker.attempt >= MAX_AUTO_B2_CLEANUP_RETRIES) {
              await this.prisma.patientArchiveIndex.update({
                where: { id: row.id },
                data: {
                  errorMessage: formatB2CleanupPendingMarker(
                    marker.attempt,
                    [
                      {
                        key: row.archiveKey,
                        error: marker.errorSummary ?? 'Exceeded retry limit',
                      },
                    ],
                    true,
                  ),
                },
              });
              summary.b2CleanupExhaustedCount += 1;
              return;
            }
            if (
              !ignoreCooldown &&
              !isRetryDue(row.updatedAt, marker.attempt, now)
            ) {
              return;
            }

            lock?.assertOwned();
            const cleanup = await this.deleteArchivePairWithRetry(
              { ...storageCfg, bucket: row.archiveBucket },
              { archiveKey: row.archiveKey, sidecarKey: row.sidecarKey },
              2,
              { abortSignal: lock?.abortSignal },
            );

            // Also retry any finance-archives/*.json.enc keys recorded on linked
            // CLEANUP_PENDING operations (untruncated JSON, never regex-scraping errorSummary).
            const extraKeys = new Set<string>();
            const linkedOpIds: string[] = [];
            if (typeof this.prisma.admissionArchiveOperation?.findMany === 'function') {
              const linkedOps = await this.prisma.admissionArchiveOperation.findMany({
                where: {
                  archiveId: row.id,
                  status: ArchiveOperationStatus.CLEANUP_PENDING,
                },
                select: { id: true, orphanedB2Keys: true },
              });
              for (const linkedOp of linkedOps) {
                linkedOpIds.push(linkedOp.id);
                if (Array.isArray(linkedOp.orphanedB2Keys)) {
                  for (const k of linkedOp.orphanedB2Keys) {
                    if (
                      typeof k === 'string' &&
                      k.startsWith('finance-archives/') &&
                      k !== row.archiveKey &&
                      k !== row.sidecarKey
                    ) {
                      extraKeys.add(k);
                    }
                  }
                }
              }
            }
            const extraFailedKeys: Array<{ key: string; error: string }> = [];
            let extraDeletedVersionsCount = 0;
            for (const extraKey of extraKeys) {
              lock?.assertOwned();
              const extraDel = await this.deleteArchivePairWithRetry(
                { ...storageCfg, bucket: row.archiveBucket },
                { archiveKey: extraKey },
                2,
                { abortSignal: lock?.abortSignal },
              );
              extraDeletedVersionsCount += extraDel.deletedVersionsCount;
              extraFailedKeys.push(...extraDel.failedKeys);
            }

            const allFailedKeys = [...cleanup.failedKeys, ...extraFailedKeys];
            const totalDeletedVersionsCount =
              cleanup.deletedVersionsCount + extraDeletedVersionsCount;

            if (allFailedKeys.length === 0) {
              await this.prisma.patientArchiveIndex.update({
                where: { id: row.id },
                data: { errorMessage: null },
              });
              if (
                linkedOpIds.length > 0 &&
                typeof this.prisma.admissionArchiveOperation?.updateMany ===
                  'function'
              ) {
                await this.prisma.admissionArchiveOperation.updateMany({
                  where: {
                    id: { in: linkedOpIds },
                    status: ArchiveOperationStatus.CLEANUP_PENDING,
                  },
                  data: {
                    status: ArchiveOperationStatus.COMPLETED,
                    stage: 'COMPLETED',
                    orphanedB2Keys: Prisma.DbNull,
                    b2DeleteStatus: 'DELETED_VERIFIED',
                    dbStatus: 'RESTORED_VERIFIED',
                    nextRetryAt: null,
                    lastAttemptAt: now,
                    completedAt: now,
                  },
                });
              }
              await this.safeCreateOperation({
                archiveId: row.id,
                patientAccountId: row.patientAccountId,
                episodeId: row.episodeId,
                patientId: row.patientId,
                patientName: row.patientName,
                operationType: ArchiveOperationType.B2_CLEANUP,
                status: ArchiveOperationStatus.COMPLETED,
                stage: 'COMPLETED',
                initiatedByEmail: 'system-archive-retry@bsf.local',
                lastAttemptAt: now,
                retryCount: marker.attempt + 1,
                maxAttempts: MAX_AUTO_B2_CLEANUP_RETRIES,
                b2DeleteStatus: 'DELETED_VERIFIED',
                dbStatus: 'RESTORED_VERIFIED',
                completedAt: now,
                metadataJson: {
                  archiveBucket: row.archiveBucket,
                },
              });
              await this.auditLogs.record({
                actorId: null,
                actorEmail: 'system-archive-retry@bsf.local',
                action: 'ADMISSION_ARCHIVE_B2_CLEANUP_COMPLETED',
                resourceType: 'PATIENT_ADMISSION_ARCHIVE',
                resourceId: row.id,
                metadata: {
                  patientId: row.patientId,
                  retryAttempt: marker.attempt + 1,
                  deletedVersionsCount: totalDeletedVersionsCount,
                },
                ipAddress: null,
                userAgent: 'system-archive-reconcile',
              });
              summary.b2CleanupCompletedCount += 1;
            } else {
              const nextAttempt = marker.attempt + 1;
              const exhausted = nextAttempt >= MAX_AUTO_B2_CLEANUP_RETRIES;
              await this.prisma.patientArchiveIndex.update({
                where: { id: row.id },
                data: {
                  errorMessage: formatB2CleanupPendingMarker(
                    nextAttempt,
                    allFailedKeys,
                    exhausted,
                  ),
                },
              });
              if (
                linkedOpIds.length > 0 &&
                typeof this.prisma.admissionArchiveOperation?.updateMany ===
                  'function'
              ) {
                await this.prisma.admissionArchiveOperation.updateMany({
                  where: {
                    id: { in: linkedOpIds },
                    status: ArchiveOperationStatus.CLEANUP_PENDING,
                  },
                  data: {
                    status: exhausted
                      ? ArchiveOperationStatus.FAILED
                      : ArchiveOperationStatus.CLEANUP_PENDING,
                    stage: exhausted
                      ? 'B2_CLEANUP_EXHAUSTED'
                      : 'B2_CLEANUP_PENDING',
                    lastAttemptAt: now,
                    nextRetryAt: exhausted
                      ? null
                      : computeNextRetryAt(nextAttempt, now),
                    retryCount: nextAttempt,
                    b2DeleteStatus: exhausted ? 'FAILED' : 'PENDING',
                    orphanedB2Keys: allFailedKeys.map((f) => f.key),
                    failureReason: allFailedKeys
                      .map((f) => `${f.key} (${f.error})`)
                      .join('; ')
                      .slice(0, 500),
                  },
                });
              } else {
                await this.safeCreateOperation({
                  archiveId: row.id,
                  patientAccountId: row.patientAccountId,
                  episodeId: row.episodeId,
                  patientId: row.patientId,
                  patientName: row.patientName,
                  operationType: ArchiveOperationType.B2_CLEANUP,
                  status: exhausted
                    ? ArchiveOperationStatus.FAILED
                    : ArchiveOperationStatus.CLEANUP_PENDING,
                  stage: exhausted
                    ? 'B2_CLEANUP_EXHAUSTED'
                    : 'B2_CLEANUP_PENDING',
                  initiatedByEmail: 'system-archive-retry@bsf.local',
                  lastAttemptAt: now,
                  nextRetryAt: exhausted
                    ? null
                    : computeNextRetryAt(nextAttempt, now),
                  retryCount: nextAttempt,
                  maxAttempts: MAX_AUTO_B2_CLEANUP_RETRIES,
                  b2DeleteStatus: exhausted ? 'FAILED' : 'PENDING',
                  dbStatus: 'RESTORED_VERIFIED',
                  orphanedB2Keys: allFailedKeys.map((f) => f.key),
                  failureReason: allFailedKeys
                    .map((f) => `${f.key} (${f.error})`)
                    .join('; ')
                    .slice(0, 500),
                  metadataJson: {
                    archiveBucket: row.archiveBucket,
                  },
                });
              }
              if (exhausted) {
                summary.b2CleanupExhaustedCount += 1;
              } else {
                summary.b2CleanupRetriedCount += 1;
              }
            }
          },
        );
        if (cleanupOutcome.status === 'DEFERRED_LOCK_BUSY') {
          summary.deferredLockBusyCount += 1;
        }
        await yieldBetweenPatients();
      }
    }

    // 4. Durable orphan B2 cleanup for FAILED/CLEANUP_PENDING operations with recorded orphanedB2Keys.
    //    Never deletes any key currently referenced by any PatientArchiveIndex row.
    if (storageCfg && orphanOps.length > 0) {
      for (const op of orphanOps) {
        const rawKeys = Array.isArray(op.orphanedB2Keys)
          ? op.orphanedB2Keys.filter(
              (k): k is string => typeof k === 'string' && k.trim().length > 0,
            )
          : [];
        if (rawKeys.length === 0) continue;

        const opMeta =
          op.metadataJson &&
          typeof op.metadataJson === 'object' &&
          !Array.isArray(op.metadataJson)
            ? (op.metadataJson as Record<string, unknown>)
            : null;
        const targetBucket =
          typeof opMeta?.archiveBucket === 'string' &&
          opMeta.archiveBucket.trim().length > 0
            ? opMeta.archiveBucket.trim()
            : storageCfg.bucket;

        const orphanOutcome = await runOneWithFreshLock(
          'B2_CLEANUP',
          'CLEANUP',
          async (lock) => {
            const remainingKeys: string[] = [];
            for (const orphanKey of rawKeys) {
              lock?.assertOwned();
              const stillReferenced =
                typeof this.prisma.patientArchiveIndex?.findFirst === 'function'
                  ? await this.prisma.patientArchiveIndex.findFirst({
                      where: {
                        OR: [
                          { archiveKey: orphanKey },
                          { sidecarKey: orphanKey },
                        ],
                      },
                      select: { id: true },
                    })
                  : null;

              if (stillReferenced) {
                continue;
              }

              // Protect deterministic finance-archives/ keys that may have been rebuilt
              // after this cleanup op was recorded (POST-H10).
              if (orphanKey.startsWith('finance-archives/')) {
                const opCreatedAt =
                  op.createdAt instanceof Date ? op.createdAt : null;
                if (
                  typeof this.archiveStorage.getArchiveObjectLastModified ===
                  'function'
                ) {
                  const lastModified =
                    await this.archiveStorage
                      .getArchiveObjectLastModified(
                        { ...storageCfg, bucket: targetBucket },
                        orphanKey,
                        { abortSignal: lock?.abortSignal },
                      )
                      .catch(() => undefined);
                  if (lastModified === null) {
                    continue;
                  }
                  if (
                    lastModified instanceof Date &&
                    opCreatedAt &&
                    lastModified.getTime() > opCreatedAt.getTime()
                  ) {
                    this.logger.warn(
                      `Skipping orphan finance archive delete key=${orphanKey} opId=${op.id}: object modified after cleanup op creation.`,
                    );
                    continue;
                  }
                }
                if (
                  opCreatedAt &&
                  (op.patientAccountId || op.patientId) &&
                  typeof this.prisma.patientArchiveIndex?.findFirst === 'function'
                ) {
                  const liveArchiveSince =
                    await this.prisma.patientArchiveIndex.findFirst({
                      where: {
                        ...(op.patientAccountId
                          ? { patientAccountId: op.patientAccountId }
                          : { patientId: op.patientId }),
                        archiveStatus: {
                          in: [
                            AdmissionArchiveStatus.ARCHIVED,
                            AdmissionArchiveStatus.ARCHIVING,
                            AdmissionArchiveStatus.RESTORE_PENDING,
                          ],
                        },
                        archivedAt: { gte: opCreatedAt },
                      },
                      select: { id: true },
                    });
                  if (liveArchiveSince) {
                    this.logger.warn(
                      `Skipping orphan finance archive delete key=${orphanKey} opId=${op.id}: patient has newer live archive record.`,
                    );
                    continue;
                  }
                }
              }

              const delRes = await this.deleteArchivePairWithRetry(
                { ...storageCfg, bucket: targetBucket },
                { archiveKey: orphanKey },
                1,
                { abortSignal: lock?.abortSignal },
              );
              if (delRes.failedKeys.length === 0) {
                summary.orphanedKeysCleanedCount += 1;
              } else {
                summary.orphanedKeysFailedCount += 1;
                remainingKeys.push(orphanKey);
              }
            }

            const nextRetryCount = (op.retryCount ?? 0) + 1;
            const maxAttempts = op.maxAttempts ?? MAX_AUTO_B2_CLEANUP_RETRIES;
            const isCleaned = remainingKeys.length === 0;
            const isExhausted = !isCleaned && nextRetryCount >= maxAttempts;

            await this.safeUpdateOperation(op.id, {
              orphanedB2Keys: isCleaned ? Prisma.DbNull : remainingKeys,
              b2DeleteStatus: isCleaned
                ? 'DELETED_VERIFIED'
                : isExhausted
                  ? 'FAILED'
                  : 'PENDING',
              retryCount: nextRetryCount,
              lastAttemptAt: now,
              nextRetryAt:
                isCleaned || isExhausted
                  ? null
                  : computeNextRetryAt(nextRetryCount, now),
              status: isCleaned
                ? ArchiveOperationStatus.COMPLETED
                : isExhausted
                  ? ArchiveOperationStatus.FAILED
                  : ArchiveOperationStatus.CLEANUP_PENDING,
              stage: isCleaned
                ? 'ORPHAN_CLEANUP_VERIFIED'
                : isExhausted
                  ? 'B2_CLEANUP_EXHAUSTED'
                  : 'B2_CLEANUP_PENDING',
              ...(isCleaned ? { completedAt: now } : {}),
            });
          },
        );
        if (orphanOutcome.status === 'DEFERRED_LOCK_BUSY') {
          summary.deferredLockBusyCount += 1;
        }
        await yieldBetweenPatients();
      }
    }

    return summary;
  }
}
