import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AdmissionArchiveStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import {
  ARCHIVE_ENCRYPTION_KEY_ID,
  ARCHIVE_FORMAT_VERSION,
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  decryptAndDecompressAdmissionSql,
  decryptArchiveBuffer,
  decryptArchiveSidecar,
  encryptArchiveSidecar,
  type ArchiveSidecarPayload,
} from '../../infrastructure/backup/admission-archive-crypto.util.js';
import {
  AdmissionArchiveStorageService,
  buildAdmissionArchiveKeys,
} from '../../infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import {
  buildFinanceRetentionArchiveKey,
  type FinanceRetentionArchivePayload,
} from '../../workers/finance-retention-cleanup.util.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { computeFinanceSummary } from '../finance/finance-summary.util.js';
import {
  appendPreviousTreatmentPeriod,
  normalizePreviousTreatmentPeriods,
  type ArchiveAdmissionInput,
  type AdmissionArchiveListItemView,
  type ListAdmissionArchivesQuery,
  type RestoreAdmissionArchiveInput,
} from './dto/admissions.dto.js';

function mapArchiveListItem(row: {
  id: string;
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
}): AdmissionArchiveListItemView {
  return {
    id: row.id,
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

@Injectable()
export class AdmissionArchiveService {
  private readonly logger = new Logger(AdmissionArchiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly archiveStorage: AdmissionArchiveStorageService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async archivePatientByName(
    patientName: string,
    input: ArchiveAdmissionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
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
          dischargeDate: effectiveDischargeDate,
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

      return { profile: syncedProfile, episode: ensuredEpisode };
    });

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
      patientAccountId: profile.id,
      currentEpisodeId: episode.id,
      needsDateReview: false,
      dateReviewNote: null,
    };

    const sqlText = buildDeterministicAdmissionSql(
      patientSnapshot as unknown as Record<string, unknown>,
    );
    const encryptedSql = compressAndEncryptAdmissionSql(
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
    };
    const encryptedSidecar = encryptArchiveSidecar(
      sidecarPayload,
      storageCfg.encryptionKey,
    );

    // Maintain strictly 1 archive index entry per patient (reusing any existing
    // row for this patientId on re-admission/re-archive cycles, while checking
    // episodeId first to respect the unique episode_id constraint).
    const existingByEpisode = await this.prisma.patientArchiveIndex.findFirst({
      where: { episodeId: episode.id },
    });
    const existingIndex =
      existingByEpisode ??
      (await this.prisma.patientArchiveIndex.findFirst({
        where: { patientId: record.patientId },
        orderBy: { updatedAt: 'desc' },
      }));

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

    const indexRow = existingIndex
      ? await this.prisma.patientArchiveIndex.update({
          where: { id: existingIndex.id },
          data: indexData,
        })
      : await this.prisma.patientArchiveIndex.create({
          data: indexData,
        });

    try {
      await this.archiveStorage.uploadArchivePair(storageCfg, {
        archiveKey,
        archiveBuffer: encryptedSql.encryptedBuffer,
        archiveSha256: encryptedSql.encryptedSha256,
        sidecarKey,
        sidecarBuffer: encryptedSidecar.encryptedBuffer,
        sidecarSha256: encryptedSidecar.encryptedSha256,
      });
    } catch (uploadErr) {
      const msg =
        uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
      await this.archiveStorage
        .deleteArchivePair(storageCfg, { archiveKey, sidecarKey })
        .catch(() => undefined);
      await this.prisma.patientArchiveIndex.update({
        where: { id: indexRow.id },
        data: {
          archiveStatus: AdmissionArchiveStatus.FAILED,
          errorMessage: msg.slice(0, 500),
        },
      });
      throw uploadErr;
    }

    const finalized = await this.prisma.$transaction(async (tx) => {
      const archived = await tx.patientArchiveIndex.update({
        where: { id: indexRow.id },
        data: {
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
          archivedAt,
          errorMessage: null,
        },
      });
      await tx.admissionEpisode.update({
        where: { id: episode.id },
        data: {
          isCurrentActive: false,
          admissionStatus: 'Discharged',
          dischargeDate: effectiveDischargeDate,
        },
      });
      await tx.patientAdmission.delete({
        where: { patientName: record.patientName },
      });
      return archived;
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
        archiveBucket: storageCfg.bucket,
        archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
        plaintextBytes: encryptedSql.plaintextBytes,
        compressedBytes: encryptedSql.compressedBytes,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    this.logger.log(
      `Archived admission patientId=${record.patientId} episodeId=${episode.id} archiveId=${finalized.id}`,
    );

    return mapArchiveListItem(finalized);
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

  async viewArchiveDossier(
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

    if (indexRow.archiveStatus === AdmissionArchiveStatus.RESTORED) {
      const restoredActive = await this.prisma.patientAdmission.findUnique({
        where: { patientName: indexRow.patientName },
      });
      if (restoredActive) {
        return {
          archive: mapArchiveListItem(indexRow),
          readOnly: true,
          source: 'RESTORED_ACTIVE_TABLE',
          patient: restoredActive,
        };
      }
    }

    if (!indexRow.sidecarKey) {
      throw new BadRequestException(
        `Archive "${archiveId}" is missing encrypted sidecar metadata.`,
      );
    }

    const storageCfg = this.archiveStorage.loadConfig();
    const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
    const encryptedSidecar = await this.archiveStorage.downloadArchiveObject(
      cfgForRead,
      indexRow.sidecarKey,
    );
    const sidecar = decryptArchiveSidecar(
      encryptedSidecar,
      storageCfg.encryptionKey,
      indexRow.sidecarChecksumSha256,
    );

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
    if (typeof this.archiveStorage.archiveObjectExists === 'function') {
      const financeArchiveKey = buildFinanceRetentionArchiveKey({
        environment: storageCfg.environment,
        dischargeDate: indexRow.dischargeDate,
        patientName: indexRow.patientName,
        patientId: indexRow.patientId,
      });
      hasFinanceArchive = await this.archiveStorage
        .archiveObjectExists(cfgForRead, financeArchiveKey)
        .catch(() => false);
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_ARCHIVE_VIEWED',
      resourceType: 'PATIENT_ADMISSION_ARCHIVE',
      resourceId: indexRow.id,
      metadata: {
        patientId: indexRow.patientId,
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

    const encrypted = await this.archiveStorage.downloadArchiveObjectIfExists(
      cfgForRead,
      financeArchiveKey,
    );
    if (!encrypted) {
      throw new NotFoundException(
        `No archived finance ledger found in B2 for "${indexRow.patientName}" (${indexRow.patientId}).`,
      );
    }

    const decryptedRaw = decryptArchiveBuffer(
      encrypted,
      storageCfg.encryptionKey,
    );
    const payload = JSON.parse(
      decryptedRaw.toString('utf8'),
    ) as FinanceRetentionArchivePayload;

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

  async restoreArchiveById(
    archiveId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
    options?: Partial<RestoreAdmissionArchiveInput>,
  ) {
    const mode: RestoreAdmissionArchiveInput['mode'] =
      options?.mode === 'exact' ? 'exact' : 'readmission';
    const isReadmission = mode === 'readmission';

    const indexRow = await this.prisma.patientArchiveIndex.findUnique({
      where: { id: archiveId },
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
      return {
        restored: true,
        alreadyRestored: true,
        patientName: existingActive.patientName,
        patientId: existingActive.patientId,
      };
    }

    if (existingActive) {
      throw new ConflictException(
        `Cannot restore "${indexRow.patientName}" because an active admission record with that name already exists.`,
      );
    }

    const storageCfg = this.archiveStorage.loadConfig();
    const cfgForRead = { ...storageCfg, bucket: indexRow.archiveBucket };
    if (!indexRow.sidecarKey) {
      throw new BadRequestException(
        `Archive "${archiveId}" has no encrypted sidecar JSON.`,
      );
    }

    const [encryptedSql, encryptedSidecar] = await Promise.all([
      this.archiveStorage.downloadArchiveObject(cfgForRead, indexRow.archiveKey),
      this.archiveStorage.downloadArchiveObject(cfgForRead, indexRow.sidecarKey),
    ]);

    // Verify encrypted SQL + Zstd decompression integrity before restoring
    decryptAndDecompressAdmissionSql(
      encryptedSql,
      storageCfg.encryptionKey,
      indexRow.archiveChecksumSha256,
    );
    const sidecar = decryptArchiveSidecar(
      encryptedSidecar,
      storageCfg.encryptionKey,
      indexRow.sidecarChecksumSha256,
    );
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

    const updatedPreviousPeriods = isReadmission
      ? appendPreviousTreatmentPeriod(p.previousTreatmentPeriods, {
          admissionDate: previousAdmissionDateIso,
          dischargeDate: previousDischargeDateIso,
          totalTreatmentDays: asNullableInt(p.totalTreatmentDays),
          reasonForDischarge: asNullableString(p.reasonForDischarge),
        })
      : normalizePreviousTreatmentPeriods(p.previousTreatmentPeriods);

    await this.prisma.patientArchiveIndex.update({
      where: { id: indexRow.id },
      data: { archiveStatus: AdmissionArchiveStatus.RESTORE_PENDING },
    });

    const restoredNow = new Date();
    const targetAdmissionDate = isReadmission
      ? getTodayIstDateOnly(restoredNow)
      : previousAdmissionDate;
    const targetAdmissionDateIso = targetAdmissionDate
      .toISOString()
      .slice(0, 10);
    const targetAdmissionStatus = isReadmission
      ? 'Admitted'
      : (asNullableString(p.admissionStatus) ?? 'Discharged');
    const targetDischargeDate = isReadmission ? null : previousDischargeDate;

    await this.prisma.$transaction(async (tx) => {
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
          assignedRoomBedNo: asNullableString(p.assignedRoomBedNo),
        },
        update: {
          guardianName: asNullableString(p.guardianName),
          guardianPhoneNumber: asNullableString(p.guardianPhoneNumber),
          admissionStatus: targetAdmissionStatus,
          admissionDate: targetAdmissionDate,
          dischargeDate: targetDischargeDate,
        },
      });

      await tx.patientAdmission.create({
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
          assignedCounsellor: asNullableString(p.assignedCounsellor),
          assignedRoomBedNo: asNullableString(p.assignedRoomBedNo),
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
          currentMedications: asNullableString(p.currentMedications),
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
          behaviouralObservations: asNullableString(p.behaviouralObservations),
          treatmentPlan: asNullableString(p.treatmentPlan),
          medicationRecords: asNullableString(p.medicationRecords),
          recoveryProgress: asNullableString(p.recoveryProgress),
          // In readmission mode clear #06 Discharge Information while preserving/appending
          // previous treatment periods; in exact mode restore the archived snapshot verbatim.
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
          aftercarePlan: isReadmission ? null : asNullableString(p.aftercarePlan),
          familyHandoverDetails: isReadmission
            ? null
            : asNullableString(p.familyHandoverDetails),
          previousTreatmentPeriods:
            updatedPreviousPeriods as unknown as Prisma.InputJsonValue,
          patientAccountId: profile.id,
          // In readmission mode leave null so DB trigger bsf_sync_admission_to_finance_profile
          // creates a new AdmissionEpisode and preserves the archived episode's historical dates.
          currentEpisodeId: isReadmission ? null : (indexRow.episodeId ?? null),
          needsDateReview: false,
          dateReviewNote: null,
          updatedById: actor.id,
        },
      });

      if (!isReadmission && indexRow.episodeId) {
        await tx.admissionEpisode.update({
          where: { id: indexRow.episodeId },
          data: { isCurrentActive: true },
        });
      }

      await tx.patientArchiveIndex.update({
        where: { id: indexRow.id },
        data: {
          archiveStatus: AdmissionArchiveStatus.RESTORED,
          restoredAt: restoredNow,
          restoredById: actor.id,
          errorMessage: null,
        },
      });
    });

    const verifiedActive = await this.prisma.patientAdmission.findUnique({
      where: { patientName: indexRow.patientName },
      select: { patientName: true, patientId: true },
    });
    if (!verifiedActive) {
      throw new Error(
        `Restore verification failed: "${indexRow.patientName}" not present in patient_admissions after commit.`,
      );
    }

    // Only delete private B2 objects AFTER PostgreSQL restore commit verified
    const cleanup = await this.archiveStorage.deleteArchivePair(cfgForRead, {
      archiveKey: indexRow.archiveKey,
      sidecarKey: indexRow.sidecarKey,
    });
    const failedKeys = cleanup?.failedKeys ?? [];

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_ARCHIVE_RESTORED',
      resourceType: 'PATIENT_ADMISSION_ARCHIVE',
      resourceId: indexRow.id,
      metadata: {
        patientId: indexRow.patientId,
        mode,
        b2Deleted: failedKeys.length === 0,
        deletedVersionsCount: cleanup?.deletedVersionsCount ?? 0,
        ...(failedKeys.length > 0
          ? { failedCleanupCount: failedKeys.length }
          : {}),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    const b2CleanupWarning =
      failedKeys.length > 0
        ? `Restored to active PostgreSQL Admissions, but deleting the B2 archive failed for: ${failedKeys.map((f) => `${f.key} (${f.error})`).join('; ')}.`
        : undefined;

    return {
      restored: true,
      alreadyRestored: false,
      mode,
      patientName: indexRow.patientName,
      patientId: indexRow.patientId,
      admissionDate: targetAdmissionDateIso,
      admissionStatus: targetAdmissionStatus,
      previousTreatmentPeriodsCount: updatedPreviousPeriods.length,
      b2Deleted: failedKeys.length === 0,
      ...(b2CleanupWarning ? { b2CleanupWarning } : {}),
    };
  }
}
