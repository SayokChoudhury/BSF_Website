import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  ArchiveOperationType,
  EmailDeliveryStatus,
  JobQueueStatus,
  Prisma,
  StatementArtifactStatus,
} from '../../generated/prisma/client.js';
import {
  ARCHIVE_ENCRYPTION_KEY_ID,
  ARCHIVE_FORMAT_VERSION,
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSqlAsync,
  computeSha256Hex,
  decryptArchiveBuffer,
  decryptArchiveSidecar,
  encryptArchiveBuffer,
  encryptArchiveSidecar,
  type ArchiveSidecarPayload,
} from '../../infrastructure/backup/admission-archive-crypto.util.js';
import {
  AdmissionArchiveStorageService,
  buildAdmissionArchiveKeys,
} from '../../infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ObjectStorageService } from '../../infrastructure/storage/object-storage.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { computeFinanceSummary } from '../finance/finance-summary.util.js';
import { isFinanceArchiveKeyForPatient } from './finance-restore-merge.util.js';
import { PatientDeletionService } from './patient-deletion.service.js';
import type { DeleteEpisodeBodyInput } from './dto/admission-episodes.dto.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import {
  AdmissionArchiveLockService,
  type ArchiveLockHandle,
} from './admission-archive-lock.service.js';
import {
  formatSnapshotRebuildFailedMarker,
  retryArchiveOperation,
} from './admission-archive-retry.util.js';
import {
  buildPreviousTreatmentPeriodsFromEpisodes,
  computeInclusiveDays,
  extractEpisodeFieldsFromPatientRecord,
  extractPatientAdmissionPatchFromSnapshot,
  findOverlappingEpisode,
  findTransactionsOrphanedByEpisodeChange,
  formatEpisodeOverlapMessage,
  normalizeClinicalSnapshot,
  parseDateOnly,
  relinkPatientTransactionsToEpisodes,
  resequencePatientEpisodes,
  serializeEpisodeForArchive,
  stripEpisodeSpecificSnapshotFields,
  syncPreviousPeriodsToEpisodes,
  toIstDateSlice,
} from './admission-episodes.util.js';
import type {
  AdmissionEpisodeView,
  CreateEpisodeInput,
  DeleteEpisodeResponse,
  EpisodeSyncSummaryResponse,
  ListEpisodesQuery,
  PatientEpisodesResponse,
  UpdateEpisodeInput,
} from './dto/admission-episodes.dto.js';

type EpisodeRowWithRelations = Prisma.AdmissionEpisodeGetPayload<{
  include: {
    archiveRecord: {
      select: {
        id: true;
        archiveStatus: true;
      };
    };
  };
}>;

interface EpisodeFinancialImpact {
  linkedTransactionsCount: number;
  linkedTransactionsTotalInr: number;
  linkedStatementsCount: number;
  overlappingStatementsCount: number;
  patientBalanceDueInr: number;
  patientAdvanceInr: number;
}

const ZERO_IMPACT: EpisodeFinancialImpact = {
  linkedTransactionsCount: 0,
  linkedTransactionsTotalInr: 0,
  linkedStatementsCount: 0,
  overlappingStatementsCount: 0,
  patientBalanceDueInr: 0,
  patientAdvanceInr: 0,
};

class FinanceArchiveDeleteError extends Error {
  constructor(
    message: string,
    readonly failedKeys: string[],
  ) {
    super(message);
    this.name = 'FinanceArchiveDeleteError';
  }
}

function mapEpisodeView(
  row: EpisodeRowWithRelations,
  context: {
    isPatientArchived: boolean;
    totalPatientEpisodes: number;
    impact?: EpisodeFinancialImpact;
  },
): AdmissionEpisodeView {
  const impact = context.impact ?? ZERO_IMPACT;
  return {
    id: row.id,
    patientAccountId: row.patientAccountId,
    patientId: row.patientId,
    patientName: row.patientName,
    admissionDate: row.admissionDate.toISOString().slice(0, 10),
    dischargeDate: row.dischargeDate
      ? row.dischargeDate.toISOString().slice(0, 10)
      : null,
    admissionStatus: row.admissionStatus,
    episodeSequence: row.episodeSequence,
    isCurrentActive: row.isCurrentActive,
    isHistorical: row.isHistorical,
    source: row.source,
    totalTreatmentDays: row.totalTreatmentDays,
    reasonForDischarge: row.reasonForDischarge,
    assignedCounsellor: row.assignedCounsellor,
    assignedRoomBedNo: row.assignedRoomBedNo,
    admissionType: row.admissionType,
    mainAddiction: row.mainAddiction,
    reasonForAdmission: row.reasonForAdmission,
    counsellorFinalRemarks: row.counsellorFinalRemarks,
    doctorFinalRemarks: row.doctorFinalRemarks,
    followUpAppointmentDate: row.followUpAppointmentDate
      ? row.followUpAppointmentDate.toISOString().slice(0, 10)
      : null,
    aftercarePlan: row.aftercarePlan,
    familyHandoverDetails: row.familyHandoverDetails,
    medicationRecords: row.medicationRecords,
    clinicalSnapshotJson: normalizeClinicalSnapshot(row.clinicalSnapshotJson),
    hasArchiveRecord: Boolean(row.archiveRecord),
    archiveId: row.archiveRecord?.id ?? null,
    archiveStatus: row.archiveRecord?.archiveStatus ?? null,
    isPatientArchived: context.isPatientArchived,
    totalPatientEpisodes: context.totalPatientEpisodes,
    linkedTransactionsCount: impact.linkedTransactionsCount,
    linkedTransactionsTotalInr: impact.linkedTransactionsTotalInr,
    linkedStatementsCount: impact.linkedStatementsCount,
    overlappingStatementsCount: impact.overlappingStatementsCount,
    patientBalanceDueInr: impact.patientBalanceDueInr,
    patientAdvanceInr: impact.patientAdvanceInr,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class AdmissionEpisodesService {
  private readonly logger = new Logger(AdmissionEpisodesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly archiveStorage: AdmissionArchiveStorageService,
    private readonly auditLogs: AuditLogsService,
    private readonly archiveLock: AdmissionArchiveLockService,
    private readonly storage: ObjectStorageService,
    private readonly patientDeletionService: PatientDeletionService,
  ) { }

  async listEpisodes(query: ListEpisodesQuery): Promise<{
    items: AdmissionEpisodeView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
    summary: {
      totalEpisodes: number;
      historicalEpisodes: number;
      activeEpisodes: number;
      archivedPatientEpisodes: number;
      multiEpisodePatients: number;
    };
  }> {
    const search = query.search?.trim();
    const patientId = query.patientId?.trim();
    const admissionStatus = query.admissionStatus?.trim();

    const [activeAdmissions, archivedIndices, episodeGroups] = await Promise.all([
      this.prisma.patientAdmission.findMany({
        select: { patientAccountId: true },
      }),
      this.prisma.patientArchiveIndex.findMany({
        where: { archiveStatus: AdmissionArchiveStatus.ARCHIVED },
        select: { patientAccountId: true },
      }),
      this.prisma.admissionEpisode.groupBy({
        by: ['patientAccountId'],
        _count: { id: true },
      }),
    ]);

    const activeAccountIds = new Set(
      activeAdmissions
        .map((r) => r.patientAccountId)
        .filter((id): id is string => Boolean(id)),
    );
    const archivedOnlyAccountIds = new Set(
      archivedIndices
        .map((r) => r.patientAccountId)
        .filter((id): id is string => id !== null && !activeAccountIds.has(id)),
    );
    const episodeCountByAccount = new Map<string, number>();
    const multiEpisodeAccountIds: string[] = [];
    for (const grp of episodeGroups) {
      episodeCountByAccount.set(grp.patientAccountId, grp._count.id);
      if (grp._count.id > 1) {
        multiEpisodeAccountIds.push(grp.patientAccountId);
      }
    }

    let cohortFilter: Prisma.AdmissionEpisodeWhereInput = {};
    if (query.cohort === 'current') {
      cohortFilter = { patientAccountId: { in: [...activeAccountIds] } };
    } else if (query.cohort === 'archived') {
      cohortFilter = { patientAccountId: { in: [...archivedOnlyAccountIds] } };
    } else if (query.cohort === 'multi_episode') {
      cohortFilter = { patientAccountId: { in: multiEpisodeAccountIds } };
    } else if (!search && !patientId) {
      // Default list excludes archived-only patients so thousands of historical
      // archives do not flood the initial view; search/patientId queries all cohorts.
      const defaultAccountIds = new Set<string>([
        ...activeAccountIds,
        ...multiEpisodeAccountIds.filter((id) => activeAccountIds.has(id)),
      ]);
      cohortFilter = { patientAccountId: { in: [...defaultAccountIds] } };
    }

    const where: Prisma.AdmissionEpisodeWhereInput = {
      ...cohortFilter,
      ...(patientId ? { patientId: { equals: patientId, mode: 'insensitive' } } : {}),
      ...(admissionStatus
        ? { admissionStatus: { equals: admissionStatus, mode: 'insensitive' } }
        : {}),
      ...(query.isHistorical !== undefined
        ? { isHistorical: query.isHistorical }
        : {}),
      ...(search
        ? {
          OR: [
            { patientName: { contains: search, mode: 'insensitive' } },
            { patientId: { contains: search, mode: 'insensitive' } },
            { assignedCounsellor: { contains: search, mode: 'insensitive' } },
            { reasonForAdmission: { contains: search, mode: 'insensitive' } },
            { reasonForDischarge: { contains: search, mode: 'insensitive' } },
            { assignedRoomBedNo: { contains: search, mode: 'insensitive' } },
          ],
        }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total, totalEpisodes, historicalEpisodes, activeEpisodes] =
      await Promise.all([
        this.prisma.admissionEpisode.findMany({
          where,
          include: {
            archiveRecord: {
              select: { id: true, archiveStatus: true },
            },
          },
          orderBy: [
            { admissionDate: 'desc' },
            { patientName: 'asc' },
            { episodeSequence: 'desc' },
          ],
          skip,
          take: query.limit,
        }),
        this.prisma.admissionEpisode.count({ where }),
        this.prisma.admissionEpisode.count(),
        this.prisma.admissionEpisode.count({ where: { isHistorical: true } }),
        this.prisma.admissionEpisode.count({ where: { isCurrentActive: true } }),
      ]);

    const archivedPatientEpisodes =
      archivedOnlyAccountIds.size > 0
        ? await this.prisma.admissionEpisode.count({
          where: { patientAccountId: { in: [...archivedOnlyAccountIds] } },
        })
        : 0;

    const impactMap = await this.computeEpisodeFinancialImpacts(rows);

    return {
      items: rows.map((row) =>
        mapEpisodeView(row, {
          isPatientArchived: !activeAccountIds.has(row.patientAccountId),
          totalPatientEpisodes: episodeCountByAccount.get(row.patientAccountId) ?? 1,
          impact: impactMap.get(row.id),
        }),
      ),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
      summary: {
        totalEpisodes,
        historicalEpisodes,
        activeEpisodes,
        archivedPatientEpisodes,
        multiEpisodePatients: multiEpisodeAccountIds.length,
      },
    };
  }

  async getEpisodeById(episodeId: string): Promise<AdmissionEpisodeView> {
    const row = await this.prisma.admissionEpisode.findUnique({
      where: { id: episodeId },
      include: {
        archiveRecord: {
          select: { id: true, archiveStatus: true },
        },
      },
    });
    if (!row) {
      throw new NotFoundException(`Admission episode "${episodeId}" was not found.`);
    }

    const [activeRow, totalPatientEpisodes, impactMap] = await Promise.all([
      this.prisma.patientAdmission.findFirst({
        where: { patientAccountId: row.patientAccountId },
        select: { patientName: true },
      }),
      this.prisma.admissionEpisode.count({
        where: { patientAccountId: row.patientAccountId },
      }),
      this.computeEpisodeFinancialImpacts([row]),
    ]);

    return mapEpisodeView(row, {
      isPatientArchived: !activeRow,
      totalPatientEpisodes,
      impact: impactMap.get(row.id),
    });
  }

  async listPatientEpisodes(patientId: string): Promise<PatientEpisodesResponse> {
    const profile = await this.prisma.patientFinanceProfile.findUnique({
      where: { patientId: patientId.trim() },
      include: {
        admissions: {
          select: { patientName: true, currentEpisodeId: true },
          take: 1,
        },
        episodes: {
          include: {
            archiveRecord: {
              select: { id: true, archiveStatus: true },
            },
          },
          orderBy: [{ episodeSequence: 'asc' }, { admissionDate: 'asc' }],
        },
      },
    });

    if (!profile) {
      throw new NotFoundException(
        `Patient profile for ID "${patientId}" was not found.`,
      );
    }

    const isArchived = profile.admissions.length === 0;
    const impactMap = await this.computeEpisodeFinancialImpacts(profile.episodes);
    const episodes = profile.episodes.map((ep) =>
      mapEpisodeView(ep, {
        isPatientArchived: isArchived,
        totalPatientEpisodes: profile.episodes.length,
        impact: impactMap.get(ep.id),
      }),
    );

    return {
      patient: {
        patientAccountId: profile.id,
        patientId: profile.patientId,
        patientName: profile.patientName,
        admissionStatus: profile.admissionStatus,
        admissionDate: profile.admissionDate.toISOString().slice(0, 10),
        dischargeDate: profile.dischargeDate
          ? profile.dischargeDate.toISOString().slice(0, 10)
          : null,
        isArchived,
        totalEpisodes: episodes.length,
        historicalEpisodesCount: episodes.filter((e) => e.isHistorical).length,
      },
      episodes,
    };
  }

  async createPatientEpisode(
    patientId: string,
    input: CreateEpisodeInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdmissionEpisodeView> {
    const profile = await this.prisma.patientFinanceProfile.findUnique({
      where: { patientId: patientId.trim() },
      include: {
        admissions: {
          select: {
            patientName: true,
            currentEpisodeId: true,
            guardianEmail: true,
          },
          take: 1,
        },
      },
    });
    if (!profile) {
      throw new NotFoundException(
        `Patient profile for ID "${patientId}" was not found.`,
      );
    }

    const admDate = parseDateOnly(input.admissionDate);
    const disDate = parseDateOnly(input.dischargeDate);
    if (!admDate) {
      throw new BadRequestException('A valid Admission Date is required.');
    }
    if (disDate && disDate.getTime() < admDate.getTime()) {
      throw new BadRequestException(
        'Discharge Date cannot be earlier than Admission Date.',
      );
    }

    const totalTreatmentDays =
      input.totalTreatmentDays !== undefined && input.totalTreatmentDays !== null
        ? input.totalTreatmentDays
        : disDate
          ? computeInclusiveDays(input.admissionDate, input.dischargeDate)
          : null;

    const normalizedSnapshot =
      input.clinicalSnapshotJson !== undefined
        ? normalizeClinicalSnapshot(input.clinicalSnapshotJson)
        : null;

    const createdId = await this.archiveLock.withLockOrThrow(
      'SNAPSHOT_REBUILD',
      async (lock) => {
        const activeAdmission =
          typeof this.prisma.patientAdmission?.findFirst === 'function'
            ? await this.prisma.patientAdmission.findFirst({
                where: { patientAccountId: profile.id },
                select: {
                  patientName: true,
                  currentEpisodeId: true,
                  guardianEmail: true,
                },
              })
            : (profile.admissions[0] ?? null);
        const isArchivedPatient = !activeAdmission;
        if (isArchivedPatient) {
          await this.assertNoInFlightArchive(profile.id);
          if (
            input.admissionStatus.trim().toLowerCase() !== 'discharged' ||
            !disDate
          ) {
            throw new ConflictException(
              'Restore or readmit this archived patient before opening an Admitted episode.',
            );
          }
        }

        const existingEpisodesForOverlap =
          await this.prisma.admissionEpisode.findMany({
            where: { patientAccountId: profile.id },
          });
        const overlapConflict = findOverlappingEpisode(
          {
            admissionDate: input.admissionDate,
            dischargeDate: input.dischargeDate ?? null,
          },
          existingEpisodesForOverlap.map((ep) => ({
            id: ep.id,
            episodeSequence: ep.episodeSequence,
            admissionDate: ep.admissionDate.toISOString().slice(0, 10),
            dischargeDate: ep.dischargeDate
              ? ep.dischargeDate.toISOString().slice(0, 10)
              : null,
          })),
        );
        if (overlapConflict) {
          throw new BadRequestException(
            formatEpisodeOverlapMessage(
              profile.patientName,
              {
                admissionDate: input.admissionDate,
                dischargeDate: input.dischargeDate ?? null,
              },
              overlapConflict,
            ),
          );
        }

        const isNewStatusActive =
          input.admissionStatus.trim().toLowerCase() !== 'discharged';
        const openSibling = existingEpisodesForOverlap.find(
          (ep) => ep.admissionStatus.trim().toLowerCase() !== 'discharged',
        );
        const hasLaterSibling = existingEpisodesForOverlap.some(
          (ep) => ep.admissionDate.getTime() > admDate.getTime(),
        );
        if (openSibling && isNewStatusActive) {
          throw new BadRequestException(
            `Only one episode can be active for "${profile.patientName}". Episode #${openSibling.episodeSequence} is currently ${openSibling.admissionStatus}; mark it Discharged first.`,
          );
        }
        if (openSibling && admDate.getTime() >= openSibling.admissionDate.getTime()) {
          throw new BadRequestException(
            `Cannot add an episode on or after active Episode #${openSibling.episodeSequence} (${openSibling.admissionDate.toISOString().slice(0, 10)}). Discharge the active episode first.`,
          );
        }
        if (hasLaterSibling && isNewStatusActive) {
          throw new BadRequestException(
            'Only the latest admission episode can be active. Earlier historical episodes must have status Discharged.',
          );
        }
        if (hasLaterSibling && !disDate) {
          throw new BadRequestException(
            'Discharge Date is required for all historical episodes.',
          );
        }
        if (!hasLaterSibling && !isNewStatusActive) {
          await this.assertNoPendingDuesForDischarge(
            profile.id,
            profile.patientName,
          );
        }

        const now = new Date();
        const plannedEpisodeId = randomUUID();
        const maxExistingSeq = existingEpisodesForOverlap.reduce(
          (max, ep) => (ep.episodeSequence > max ? ep.episodeSequence : max),
          0,
        );
        const shouldPromoteAsCurrent =
          Boolean(activeAdmission) && !hasLaterSibling;
        const followUpDate = parseDateOnly(input.followUpAppointmentDate);
        const createData = {
          id: plannedEpisodeId,
          patientAccountId: profile.id,
          patientId: profile.patientId,
          patientName: profile.patientName,
          admissionDate: admDate,
          dischargeDate: disDate,
          admissionStatus: input.admissionStatus,
          episodeSequence: maxExistingSeq + 1,
          isCurrentActive: shouldPromoteAsCurrent && isNewStatusActive,
          isHistorical: !shouldPromoteAsCurrent,
          source: 'MANUAL_ENTRY',
          totalTreatmentDays,
          reasonForDischarge: input.reasonForDischarge ?? null,
          assignedCounsellor: input.assignedCounsellor ?? null,
          assignedRoomBedNo: input.assignedRoomBedNo ?? null,
          admissionType: input.admissionType ?? null,
          mainAddiction: input.mainAddiction ?? null,
          reasonForAdmission: input.reasonForAdmission ?? null,
          counsellorFinalRemarks: input.counsellorFinalRemarks ?? null,
          doctorFinalRemarks: input.doctorFinalRemarks ?? null,
          followUpAppointmentDate: followUpDate,
          aftercarePlan: input.aftercarePlan ?? null,
          familyHandoverDetails: input.familyHandoverDetails ?? null,
          medicationRecords: input.medicationRecords ?? null,
          ...(normalizedSnapshot
            ? {
              clinicalSnapshotJson:
                normalizedSnapshot as unknown as Prisma.InputJsonValue,
            }
            : {}),
        };

        if (isArchivedPatient) {
          const projectedNewEpisode = {
            ...createData,
            clinicalSnapshotJson: (normalizedSnapshot ?? null) as Prisma.JsonValue,
            createdAt: now,
            updatedAt: now,
          };
          const rebuilt = await this.replaceArchivedPatientB2ObjectUnlocked(
            profile.id,
            actor,
            clientInfo,
            lock?.abortSignal,
            lock ? () => lock.assertOwned() : undefined,
            lock ?? undefined,
            {
              projectedEpisodes: [
                ...existingEpisodesForOverlap,
                projectedNewEpisode,
              ],
              commitMutationInTx: async (tx) => {
                await tx.admissionEpisode.create({ data: createData });
              },
            },
          );
          if (rebuilt) {
            return plannedEpisodeId;
          }
        }

        const newEpisodeId = await this.prisma.$transaction(async (tx) => {
          const created = await tx.admissionEpisode.create({
            data: createData,
          });

          await resequencePatientEpisodes(tx, profile.id);
          await relinkPatientTransactionsToEpisodes(tx, profile.id);

          if (activeAdmission) {
            if (shouldPromoteAsCurrent) {
              if (typeof tx.admissionEpisode?.updateMany === 'function') {
                await tx.admissionEpisode.updateMany({
                  where: {
                    patientAccountId: profile.id,
                    id: { not: created.id },
                  },
                  data: { isHistorical: true, isCurrentActive: false },
                });
              }

              const allEpisodes = await tx.admissionEpisode.findMany({
                where: { patientAccountId: profile.id },
                select: {
                  id: true,
                  admissionDate: true,
                  dischargeDate: true,
                  isHistorical: true,
                  totalTreatmentDays: true,
                  reasonForDischarge: true,
                },
              });
              const periods = buildPreviousTreatmentPeriodsFromEpisodes(
                allEpisodes.map((ep) => ({
                  ...ep,
                  isHistorical: ep.id !== created.id,
                })),
                created.id,
              );
              const snapshotPatch =
                extractPatientAdmissionPatchFromSnapshot(normalizedSnapshot);
              const didGuardianEmailChange =
                Object.prototype.hasOwnProperty.call(
                  snapshotPatch,
                  'guardianEmail',
                ) &&
                (snapshotPatch.guardianEmail ?? null) !==
                  (activeAdmission.guardianEmail ?? null);

              const resolvePromotedFinalField = <T>(
                inputVal: T | undefined,
                fieldKey: string,
              ): Record<string, T | null> => {
                if (inputVal !== undefined) {
                  return { [fieldKey]: inputVal };
                }
                if (
                  Object.prototype.hasOwnProperty.call(snapshotPatch, fieldKey)
                ) {
                  return {};
                }
                // Readmission / promotion of a non-Discharged episode must clear prior
                // discharge and final clinical fields (matching restoreArchiveByIdUnlocked).
                return isNewStatusActive ? { [fieldKey]: null } : {};
              };

              await tx.patientAdmission.update({
                where: { patientName: activeAdmission.patientName },
                data: {
                  ...snapshotPatch,
                  currentEpisodeId: created.id,
                  admissionDate: admDate,
                  dischargeDate: disDate,
                  admissionStatus: input.admissionStatus,
                  totalTreatmentDays,
                  ...resolvePromotedFinalField(
                    input.reasonForDischarge,
                    'reasonForDischarge',
                  ),
                  ...(input.assignedCounsellor !== undefined
                    ? { assignedCounsellor: input.assignedCounsellor }
                    : {}),
                  ...(input.assignedRoomBedNo !== undefined
                    ? { assignedRoomBedNo: input.assignedRoomBedNo }
                    : {}),
                  ...(input.admissionType !== undefined
                    ? { admissionType: input.admissionType }
                    : {}),
                  ...(input.mainAddiction !== undefined
                    ? { mainAddiction: input.mainAddiction }
                    : {}),
                  ...(input.reasonForAdmission !== undefined
                    ? { reasonForAdmission: input.reasonForAdmission }
                    : {}),
                  ...resolvePromotedFinalField(
                    input.counsellorFinalRemarks,
                    'counsellorFinalRemarks',
                  ),
                  ...resolvePromotedFinalField(
                    input.doctorFinalRemarks,
                    'doctorFinalRemarks',
                  ),
                  ...resolvePromotedFinalField(
                    input.followUpAppointmentDate !== undefined
                      ? followUpDate
                      : undefined,
                    'followUpAppointmentDate',
                  ),
                  ...resolvePromotedFinalField(
                    input.aftercarePlan,
                    'aftercarePlan',
                  ),
                  ...resolvePromotedFinalField(
                    input.familyHandoverDetails,
                    'familyHandoverDetails',
                  ),
                  ...resolvePromotedFinalField(
                    input.medicationRecords,
                    'medicationRecords',
                  ),
                  previousTreatmentPeriods:
                    periods as unknown as Prisma.InputJsonValue,
                  needsDateReview: false,
                  dateReviewNote: null,
                  ...(didGuardianEmailChange
                    ? {
                        guardianEmailVerified: false,
                        guardianEmailVerifiedAt: null,
                        guardianEmailVerificationNote: null,
                        guardianEmailVerifiedById: null,
                      }
                    : {}),
                  updatedById: actor.id,
                },
              });

              if (
                didGuardianEmailChange &&
                typeof tx.emailDeliveryJob?.updateMany === 'function'
              ) {
                await tx.emailDeliveryJob.updateMany({
                  where: {
                    patientName: activeAdmission.patientName,
                    queueStatus: {
                      in: [JobQueueStatus.PENDING, JobQueueStatus.RETRY],
                    },
                    deliveryStatus: EmailDeliveryStatus.PENDING,
                  },
                  data: {
                    queueStatus: JobQueueStatus.COMPLETED,
                    deliveryStatus: EmailDeliveryStatus.CANCELLED,
                    lockedAt: null,
                    lockExpiresAt: null,
                    failureReason:
                      'Cancelled automatically: guardian email address changed.',
                  },
                });
              }

              if (typeof tx.patientFinanceProfile?.update === 'function') {
                await tx.patientFinanceProfile.update({
                  where: { id: profile.id },
                  data: {
                    admissionDate: admDate,
                    dischargeDate: disDate,
                    admissionStatus: input.admissionStatus,
                    ...(input.assignedRoomBedNo !== undefined
                      ? { assignedRoomBedNo: input.assignedRoomBedNo }
                      : {}),
                  },
                });
              }
            } else {
              const allEpisodes = await tx.admissionEpisode.findMany({
                where: { patientAccountId: profile.id },
                select: {
                  id: true,
                  admissionDate: true,
                  dischargeDate: true,
                  isHistorical: true,
                  totalTreatmentDays: true,
                  reasonForDischarge: true,
                },
              });
              const periods = buildPreviousTreatmentPeriodsFromEpisodes(
                allEpisodes,
                activeAdmission.currentEpisodeId,
              );
              await tx.patientAdmission.update({
                where: { patientName: activeAdmission.patientName },
                data: {
                  previousTreatmentPeriods:
                    periods as unknown as Prisma.InputJsonValue,
                },
              });
            }
          }

          return created.id;
        });

        return newEpisodeId;
      },
    );

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_EPISODE_CREATED',
      resourceType: 'ADMISSION_EPISODE',
      resourceId: createdId,
      metadata: {
        patientId: profile.patientId,
        admissionDate: input.admissionDate,
        dischargeDate: input.dischargeDate ?? null,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return this.getEpisodeById(createdId);
  }

  async updateEpisodeById(
    episodeId: string,
    input: UpdateEpisodeInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdmissionEpisodeView> {
    const existing = await this.prisma.admissionEpisode.findUnique({
      where: { id: episodeId },
    });
    if (!existing) {
      throw new NotFoundException(`Admission episode "${episodeId}" was not found.`);
    }

    const effectiveAdmissionDate =
      input.admissionDate !== undefined
        ? parseDateOnly(input.admissionDate)!
        : existing.admissionDate;
    const effectiveDischargeDate =
      input.dischargeDate !== undefined
        ? parseDateOnly(input.dischargeDate)
        : existing.dischargeDate;
    const effectiveStatus = (
      input.admissionStatus ?? existing.admissionStatus
    ).trim();

    if (
      effectiveStatus.toLowerCase() === 'discharged' &&
      !effectiveDischargeDate
    ) {
      throw new BadRequestException(
        'Discharge Date is required when Episode Status is Discharged.',
      );
    }
    if (
      effectiveDischargeDate &&
      effectiveDischargeDate.getTime() < effectiveAdmissionDate.getTime()
    ) {
      throw new BadRequestException(
        'Discharge Date cannot be earlier than Admission Date.',
      );
    }

    const candidateAdmIso = effectiveAdmissionDate.toISOString().slice(0, 10);
    const candidateDisIso = effectiveDischargeDate
      ? effectiveDischargeDate.toISOString().slice(0, 10)
      : null;
    await this.archiveLock.withLockOrThrow(
      'SNAPSHOT_REBUILD',
      async (lock) => {
        const freshExisting = await this.prisma.admissionEpisode.findUnique({
          where: { id: episodeId },
        });
        if (!freshExisting) {
          throw new NotFoundException(
            `Admission episode "${episodeId}" was not found.`,
          );
        }
        const isArchivedPatient =
          typeof this.prisma.patientAdmission?.findFirst === 'function'
            ? !(await this.prisma.patientAdmission.findFirst({
                where: { patientAccountId: freshExisting.patientAccountId },
                select: { patientName: true },
              }))
            : false;
        if (isArchivedPatient) {
          await this.assertNoInFlightArchive(freshExisting.patientAccountId);
          if (
            effectiveStatus.toLowerCase() !== 'discharged' ||
            !effectiveDischargeDate
          ) {
            throw new ConflictException(
              'Restore or readmit this archived patient before opening an Admitted episode.',
            );
          }
          const actualDatesChanged =
            effectiveAdmissionDate.getTime() !==
              freshExisting.admissionDate.getTime() ||
            (effectiveDischargeDate?.getTime() ?? null) !==
              (freshExisting.dischargeDate?.getTime() ?? null);
          if (actualDatesChanged) {
            throw new ConflictException(
              `Episode dates for "${freshExisting.patientName}" cannot be changed while this patient is archived. Restore the patient from Admission Archive first, edit the episode dates, and re-archive.`,
            );
          }
        }

        const siblingEpisodes = await this.prisma.admissionEpisode.findMany({
          where: { patientAccountId: freshExisting.patientAccountId },
        });
        const updateOverlap = findOverlappingEpisode(
          { admissionDate: candidateAdmIso, dischargeDate: candidateDisIso },
          siblingEpisodes.map((ep) => ({
            id: ep.id,
            episodeSequence: ep.episodeSequence,
            admissionDate: ep.admissionDate.toISOString().slice(0, 10),
            dischargeDate: ep.dischargeDate
              ? ep.dischargeDate.toISOString().slice(0, 10)
              : null,
          })),
          existing.id,
        );
        if (updateOverlap) {
          throw new BadRequestException(
            formatEpisodeOverlapMessage(
              existing.patientName,
              { admissionDate: candidateAdmIso, dischargeDate: candidateDisIso },
              updateOverlap,
            ),
          );
        }

        const otherSiblings = siblingEpisodes.filter(
          (ep) => ep.id !== freshExisting.id,
        );
        const hasLaterSiblingAfterUpdate = otherSiblings.some(
          (ep) => ep.admissionDate.getTime() > effectiveAdmissionDate.getTime(),
        );
        const otherOpenSibling = otherSiblings.find(
          (ep) => ep.admissionStatus.trim().toLowerCase() !== 'discharged',
        );
        if (hasLaterSiblingAfterUpdate && effectiveStatus.toLowerCase() !== 'discharged') {
          throw new BadRequestException(
            'Only the latest admission episode can be active. All earlier episodes must have status Discharged.',
          );
        }
        if (hasLaterSiblingAfterUpdate && !effectiveDischargeDate) {
          throw new BadRequestException(
            'Discharge Date is required for all historical episodes.',
          );
        }
        if (effectiveStatus.toLowerCase() !== 'discharged' && otherOpenSibling) {
          throw new BadRequestException(
            `Only one episode can be active for "${freshExisting.patientName}". Episode #${otherOpenSibling.episodeSequence} is currently ${otherOpenSibling.admissionStatus}; mark it Discharged first.`,
          );
        }
        if (
          effectiveStatus.toLowerCase() === 'discharged' &&
          otherOpenSibling &&
          effectiveAdmissionDate.getTime() >= otherOpenSibling.admissionDate.getTime()
        ) {
          throw new BadRequestException(
            `Cannot place a Discharged episode on or after active Episode #${otherOpenSibling.episodeSequence}. Discharge the active episode first.`,
          );
        }
        if (
          !hasLaterSiblingAfterUpdate &&
          effectiveStatus.toLowerCase() === 'discharged' &&
          freshExisting.admissionStatus.trim().toLowerCase() !== 'discharged'
        ) {
          await this.assertNoPendingDuesForDischarge(
            freshExisting.patientAccountId,
            freshExisting.patientName,
          );
        }

        const datesChanged =
          input.admissionDate !== undefined || input.dischargeDate !== undefined;

        if (
          datesChanged &&
          typeof this.prisma.patientFinancialTransaction?.findMany ===
            'function'
        ) {
          const patientTxs =
            await this.prisma.patientFinancialTransaction.findMany({
              where: { patientAccountId: existing.patientAccountId },
              select: {
                id: true,
                transactionDate: true,
                episodeId: true,
              },
            });
          const nextEpisodes = siblingEpisodes.map((ep) =>
            ep.id === existing.id
              ? {
                  id: ep.id,
                  episodeSequence: ep.episodeSequence,
                  admissionDate: effectiveAdmissionDate,
                  dischargeDate: effectiveDischargeDate ?? null,
                }
              : ep,
          );
          const orphaned = findTransactionsOrphanedByEpisodeChange(
            patientTxs,
            siblingEpisodes,
            nextEpisodes,
          );
          if (orphaned.length > 0) {
            const sampleDates = Array.from(
              new Set(orphaned.map((o) => o.txDayIst)),
            )
              .sort()
              .slice(0, 5)
              .join(', ');
            throw new BadRequestException(
              `Cannot update Episode #${existing.episodeSequence} dates because ${orphaned.length} financial transaction(s) (dated ${sampleDates}${orphaned.length > 5 ? ', ...' : ''}) would fall outside all valid episode date ranges. Update or remove those transactions first.`,
            );
          }
        }
        const nextTotalDays =
          input.totalTreatmentDays !== undefined
            ? input.totalTreatmentDays
            : datesChanged
              ? effectiveDischargeDate
                ? computeInclusiveDays(
                  effectiveAdmissionDate.toISOString().slice(0, 10),
                  effectiveDischargeDate.toISOString().slice(0, 10),
                )
                : null
              : existing.totalTreatmentDays;

        const normalizedSnapshot =
          input.clinicalSnapshotJson !== undefined &&
            input.clinicalSnapshotJson !== null
            ? normalizeClinicalSnapshot(input.clinicalSnapshotJson)
            : null;
        const mergedSnapshot =
          input.clinicalSnapshotJson !== undefined
            ? input.clinicalSnapshotJson === null
              ? Prisma.DbNull
              : (normalizedSnapshot as unknown as Prisma.InputJsonValue)
            : undefined;

        const episodeUpdateData = {
          ...(input.admissionDate !== undefined
            ? { admissionDate: effectiveAdmissionDate }
            : {}),
          ...(input.dischargeDate !== undefined
            ? { dischargeDate: effectiveDischargeDate }
            : {}),
          ...(input.admissionStatus !== undefined
            ? { admissionStatus: effectiveStatus }
            : {}),
          totalTreatmentDays: nextTotalDays,
          ...(input.reasonForDischarge !== undefined
            ? { reasonForDischarge: input.reasonForDischarge }
            : {}),
          ...(input.assignedCounsellor !== undefined
            ? { assignedCounsellor: input.assignedCounsellor }
            : {}),
          ...(input.assignedRoomBedNo !== undefined
            ? { assignedRoomBedNo: input.assignedRoomBedNo }
            : {}),
          ...(input.admissionType !== undefined
            ? { admissionType: input.admissionType }
            : {}),
          ...(input.mainAddiction !== undefined
            ? { mainAddiction: input.mainAddiction }
            : {}),
          ...(input.reasonForAdmission !== undefined
            ? { reasonForAdmission: input.reasonForAdmission }
            : {}),
          ...(input.counsellorFinalRemarks !== undefined
            ? { counsellorFinalRemarks: input.counsellorFinalRemarks }
            : {}),
          ...(input.doctorFinalRemarks !== undefined
            ? { doctorFinalRemarks: input.doctorFinalRemarks }
            : {}),
          ...(input.followUpAppointmentDate !== undefined
            ? {
              followUpAppointmentDate: parseDateOnly(
                input.followUpAppointmentDate,
              ),
            }
            : {}),
          ...(input.aftercarePlan !== undefined
            ? { aftercarePlan: input.aftercarePlan }
            : {}),
          ...(input.familyHandoverDetails !== undefined
            ? { familyHandoverDetails: input.familyHandoverDetails }
            : {}),
          ...(input.medicationRecords !== undefined
            ? { medicationRecords: input.medicationRecords }
            : {}),
          ...(mergedSnapshot !== undefined
            ? { clinicalSnapshotJson: mergedSnapshot }
            : {}),
        };

        if (isArchivedPatient) {
          const projectedUpdated = {
            ...existing,
            admissionDate: effectiveAdmissionDate,
            dischargeDate: effectiveDischargeDate,
            admissionStatus: effectiveStatus,
            totalTreatmentDays: nextTotalDays,
            ...(input.reasonForDischarge !== undefined
              ? { reasonForDischarge: input.reasonForDischarge }
              : {}),
            ...(input.assignedCounsellor !== undefined
              ? { assignedCounsellor: input.assignedCounsellor }
              : {}),
            ...(input.assignedRoomBedNo !== undefined
              ? { assignedRoomBedNo: input.assignedRoomBedNo }
              : {}),
            ...(input.admissionType !== undefined
              ? { admissionType: input.admissionType }
              : {}),
            ...(input.mainAddiction !== undefined
              ? { mainAddiction: input.mainAddiction }
              : {}),
            ...(input.reasonForAdmission !== undefined
              ? { reasonForAdmission: input.reasonForAdmission }
              : {}),
            ...(input.counsellorFinalRemarks !== undefined
              ? { counsellorFinalRemarks: input.counsellorFinalRemarks }
              : {}),
            ...(input.doctorFinalRemarks !== undefined
              ? { doctorFinalRemarks: input.doctorFinalRemarks }
              : {}),
            ...(input.followUpAppointmentDate !== undefined
              ? {
                followUpAppointmentDate: parseDateOnly(
                  input.followUpAppointmentDate,
                ),
              }
              : {}),
            ...(input.aftercarePlan !== undefined
              ? { aftercarePlan: input.aftercarePlan }
              : {}),
            ...(input.familyHandoverDetails !== undefined
              ? { familyHandoverDetails: input.familyHandoverDetails }
              : {}),
            ...(input.medicationRecords !== undefined
              ? { medicationRecords: input.medicationRecords }
              : {}),
            ...(input.clinicalSnapshotJson !== undefined
              ? {
                clinicalSnapshotJson:
                  input.clinicalSnapshotJson === null
                    ? null
                    : (normalizedSnapshot as Prisma.JsonValue),
              }
              : {}),
          };
          const rebuilt = await this.replaceArchivedPatientB2ObjectUnlocked(
            existing.patientAccountId,
            actor,
            clientInfo,
            lock?.abortSignal,
            lock ? () => lock.assertOwned() : undefined,
            lock ?? undefined,
            {
              projectedEpisodes: siblingEpisodes.map((ep) =>
                ep.id === existing.id ? projectedUpdated : ep,
              ),
              commitMutationInTx: async (tx) => {
                await tx.admissionEpisode.update({
                  where: { id: existing.id },
                  data: episodeUpdateData,
                });
              },
            },
          );
          if (rebuilt) {
            return;
          }
        }

        await this.prisma.$transaction(async (tx) => {
          await tx.admissionEpisode.update({
            where: { id: existing.id },
            data: episodeUpdateData,
          });

          if (
            input.admissionDate !== undefined ||
            input.dischargeDate !== undefined
          ) {
            await resequencePatientEpisodes(tx, existing.patientAccountId);
            await relinkPatientTransactionsToEpisodes(
              tx,
              existing.patientAccountId,
            );
          }

          const activeAdmission = await tx.patientAdmission.findFirst({
            where: { patientAccountId: existing.patientAccountId },
            select: {
              patientName: true,
              currentEpisodeId: true,
              guardianEmail: true,
            },
          });

          if (activeAdmission) {
            if (activeAdmission.currentEpisodeId === existing.id) {
              const snapshotPatch =
                extractPatientAdmissionPatchFromSnapshot(normalizedSnapshot);
              const didGuardianEmailChange =
                Object.prototype.hasOwnProperty.call(
                  snapshotPatch,
                  'guardianEmail',
                ) &&
                (snapshotPatch.guardianEmail ?? null) !==
                (activeAdmission.guardianEmail ?? null);

              await tx.patientAdmission.update({
                where: { patientName: activeAdmission.patientName },
                data: {
                  ...snapshotPatch,
                  ...(input.admissionDate !== undefined
                    ? { admissionDate: effectiveAdmissionDate }
                    : {}),
                  ...(input.dischargeDate !== undefined
                    ? { dischargeDate: effectiveDischargeDate }
                    : {}),
                  ...(input.admissionStatus !== undefined
                    ? { admissionStatus: effectiveStatus }
                    : {}),
                  totalTreatmentDays: nextTotalDays,
                  ...(input.reasonForDischarge !== undefined
                    ? { reasonForDischarge: input.reasonForDischarge }
                    : {}),
                  ...(input.assignedCounsellor !== undefined
                    ? { assignedCounsellor: input.assignedCounsellor }
                    : {}),
                  ...(input.assignedRoomBedNo !== undefined
                    ? { assignedRoomBedNo: input.assignedRoomBedNo }
                    : {}),
                  ...(input.admissionType !== undefined
                    ? { admissionType: input.admissionType }
                    : {}),
                  ...(input.mainAddiction !== undefined
                    ? { mainAddiction: input.mainAddiction }
                    : {}),
                  ...(input.reasonForAdmission !== undefined
                    ? { reasonForAdmission: input.reasonForAdmission }
                    : {}),
                  ...(input.counsellorFinalRemarks !== undefined
                    ? { counsellorFinalRemarks: input.counsellorFinalRemarks }
                    : {}),
                  ...(input.doctorFinalRemarks !== undefined
                    ? { doctorFinalRemarks: input.doctorFinalRemarks }
                    : {}),
                  ...(input.followUpAppointmentDate !== undefined
                    ? {
                      followUpAppointmentDate: parseDateOnly(
                        input.followUpAppointmentDate,
                      ),
                    }
                    : {}),
                  ...(input.aftercarePlan !== undefined
                    ? { aftercarePlan: input.aftercarePlan }
                    : {}),
                  ...(input.familyHandoverDetails !== undefined
                    ? { familyHandoverDetails: input.familyHandoverDetails }
                    : {}),
                  ...(input.medicationRecords !== undefined
                    ? { medicationRecords: input.medicationRecords }
                    : {}),
                  ...(didGuardianEmailChange
                    ? {
                      guardianEmailVerified: false,
                      guardianEmailVerifiedAt: null,
                      guardianEmailVerificationNote: null,
                      guardianEmailVerifiedById: null,
                    }
                    : {}),
                  updatedById: actor.id,
                },
              });

              if (
                didGuardianEmailChange &&
                typeof tx.emailDeliveryJob?.updateMany === 'function'
              ) {
                await tx.emailDeliveryJob.updateMany({
                  where: {
                    patientName: activeAdmission.patientName,
                    queueStatus: {
                      in: [JobQueueStatus.PENDING, JobQueueStatus.RETRY],
                    },
                    deliveryStatus: EmailDeliveryStatus.PENDING,
                  },
                  data: {
                    queueStatus: JobQueueStatus.COMPLETED,
                    deliveryStatus: EmailDeliveryStatus.CANCELLED,
                    lockedAt: null,
                    lockExpiresAt: null,
                    failureReason:
                      'Cancelled automatically: guardian email address changed.',
                  },
                });
              }
            } else {
              const allEpisodes = await tx.admissionEpisode.findMany({
                where: { patientAccountId: existing.patientAccountId },
                select: {
                  id: true,
                  admissionDate: true,
                  dischargeDate: true,
                  isHistorical: true,
                  totalTreatmentDays: true,
                  reasonForDischarge: true,
                },
              });
              const periods = buildPreviousTreatmentPeriodsFromEpisodes(
                allEpisodes,
                activeAdmission.currentEpisodeId,
              );
              await tx.patientAdmission.update({
                where: { patientName: activeAdmission.patientName },
                data: {
                  previousTreatmentPeriods:
                    periods as unknown as Prisma.InputJsonValue,
                },
              });
            }
          }
        });
      },
    );

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_EPISODE_UPDATED',
      resourceType: 'ADMISSION_EPISODE',
      resourceId: existing.id,
      metadata: {
        patientId: existing.patientId,
        updatedFieldCount: Object.keys(input).length,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return this.getEpisodeById(existing.id);
  }

  async deleteEpisodeById(
    episodeId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
    confirmation?: DeleteEpisodeBodyInput,
  ): Promise<DeleteEpisodeResponse> {
    const existing = await this.prisma.admissionEpisode.findUnique({
      where: { id: episodeId },
      include: {
        archiveRecord: {
          select: { id: true, archiveStatus: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Admission episode "${episodeId}" was not found.`);
    }

    const lockedArchiveStatuses = new Set<string>([
      AdmissionArchiveStatus.ARCHIVING,
      AdmissionArchiveStatus.ARCHIVED,
      AdmissionArchiveStatus.RESTORE_PENDING,
    ]);

    const outcome = await this.archiveLock.withLockOrThrow(
      'SNAPSHOT_REBUILD',
      async (lock): Promise<
        | { kind: 'DELETED_ENTIRE_PATIENT'; deletedTransactionsCount: number; deletedStatementsCount: number; deletedPdfObjectsCount: number; prunedFinanceArchivesCount: number }
        | {
            kind: 'DELETED_EPISODE';
            remainingEpisodesCount: number;
            deletedTransactionsCount: number;
            deletedStatementsCount: number;
            deletedPdfObjectsCount: number;
            prunedFinanceArchivesCount: number;
            promotedEpisodeId: string | null;
            cleanupPending: boolean;
            cleanupWarnings: string[];
          }
      > => {
        const freshExisting = await this.prisma.admissionEpisode.findUnique({
          where: { id: episodeId },
          include: {
            archiveRecord: {
              select: { id: true, archiveStatus: true },
            },
          },
        });
        if (!freshExisting) {
          throw new NotFoundException(
            `Admission episode "${episodeId}" was not found.`,
          );
        }

        const activeAdmission =
          typeof this.prisma.patientAdmission?.findFirst === 'function'
            ? await this.prisma.patientAdmission.findFirst({
              where: { patientAccountId: freshExisting.patientAccountId },
              select: { patientName: true, currentEpisodeId: true },
            })
            : null;

        if (
          activeAdmission &&
          freshExisting.archiveRecord &&
          lockedArchiveStatuses.has(freshExisting.archiveRecord.archiveStatus)
        ) {
          throw new ConflictException(
            `Cannot delete Episode #${freshExisting.episodeSequence} because it is linked to an active Backblaze B2 archive (${freshExisting.archiveRecord.archiveStatus}).`,
          );
        }

        const isArchivedPatient = !activeAdmission;
        if (isArchivedPatient) {
          await this.assertNoInFlightArchive(freshExisting.patientAccountId);
        }

        if (
          freshExisting.archiveRecord &&
          (freshExisting.archiveRecord.archiveStatus ===
            AdmissionArchiveStatus.ARCHIVING ||
            freshExisting.archiveRecord.archiveStatus ===
            AdmissionArchiveStatus.RESTORE_PENDING)
        ) {
          throw new ConflictException(
            `Cannot delete Episode #${freshExisting.episodeSequence} while an archive or restore operation is in progress (${freshExisting.archiveRecord.archiveStatus}).`,
          );
        }

        const siblingCount = await this.prisma.admissionEpisode.count({
          where: {
            patientAccountId: freshExisting.patientAccountId,
            id: { not: freshExisting.id },
          },
        });
        if (siblingCount === 0) {
          if (!actor.permissions?.includes('admission:delete')) {
            throw new ForbiddenException(
              `Only SUPER_ADMIN (admission:delete) can delete the only remaining episode for "${freshExisting.patientName}" because it permanently deletes the entire patient record.`,
            );
          }
          if (
            !confirmation?.confirmPatientName ||
            confirmation.acknowledged !== true
          ) {
            throw new BadRequestException(
              `Deleting the only remaining episode for "${freshExisting.patientName}" permanently deletes the entire patient record. Provide exact case-sensitive confirmPatientName and acknowledged=true (or use POST /patients/${freshExisting.patientId}/permanent-delete).`,
            );
          }
          const purged =
            await this.patientDeletionService.permanentlyDeletePatientUnlocked(
              freshExisting.patientId,
              {
                confirmPatientName: confirmation.confirmPatientName,
                acknowledged: true,
              },
              actor,
              clientInfo,
              lock,
            );
          return {
            kind: 'DELETED_ENTIRE_PATIENT',
            deletedTransactionsCount: purged.deletedCounts.financialTransactions,
            deletedStatementsCount: purged.deletedCounts.statements,
            deletedPdfObjectsCount: purged.storageDeletedCounts.invoicePdfObjects,
            prunedFinanceArchivesCount: purged.storageDeletedCounts.b2ArchiveObjects,
          };
        }

        const siblingEpisodes =
          typeof this.prisma.admissionEpisode?.findMany === 'function'
            ? await this.prisma.admissionEpisode.findMany({
                where: { patientAccountId: freshExisting.patientAccountId },
                select: {
                  id: true,
                  admissionDate: true,
                  dischargeDate: true,
                  episodeSequence: true,
                },
              })
            : null;
        const survivingEpisodes = siblingEpisodes
          ? siblingEpisodes.filter((ep) => ep.id !== freshExisting.id)
          : [];

        // Discover every transaction (incl. legacy NULL rows strictly inside this episode),
        // every statement/version/delivery strictly owned by this episode, and their S3 PDFs.
        const cascade = await this.collectEpisodeCascadeTargets(
          freshExisting,
          survivingEpisodes,
        );

        // Pre-validate B2 archive configuration BEFORE mutating DB if this patient has any archive records.
        const hasAnyArchiveRecord =
          isArchivedPatient ||
          Boolean(freshExisting.archiveRecord) ||
          (typeof this.prisma.patientArchiveIndex?.findFirst === 'function'
            ? Boolean(
                await this.prisma.patientArchiveIndex.findFirst({
                  where: { patientAccountId: freshExisting.patientAccountId },
                  select: { id: true },
                }),
              )
            : false);
        if (hasAnyArchiveRecord && typeof this.archiveStorage?.loadConfig === 'function') {
          try {
            this.archiveStorage.loadConfig();
          } catch (cfgErr) {
            throw new BadGatewayException(
              `Episode deletion aborted because Backblaze B2 archive storage is not configured to clean/update archived records: ${cfgErr instanceof Error ? cfgErr.message : String(cfgErr)}`,
            );
          }
        }

        const commitCascadeInTx = async (tx: Prisma.TransactionClient) => {
          if (
            cascade.providerMessageIds.length > 0 &&
            typeof tx.webhookEvent?.deleteMany === 'function'
          ) {
            await tx.webhookEvent.deleteMany({
              where: { providerMessageId: { in: cascade.providerMessageIds } },
            });
          }

          if (
            cascade.statementIds.length > 0 &&
            typeof tx.emailDeliveryJob?.deleteMany === 'function'
          ) {
            await tx.emailDeliveryJob.deleteMany({
              where: { statementId: { in: cascade.statementIds } },
            });
          }
          if (
            cascade.statementIds.length > 0 &&
            typeof tx.invoiceJob?.deleteMany === 'function'
          ) {
            await tx.invoiceJob.deleteMany({
              where: { statementId: { in: cascade.statementIds } },
            });
          }
          if (
            cascade.statementIds.length > 0 &&
            typeof tx.patientStatementVersion?.deleteMany === 'function'
          ) {
            await tx.patientStatementVersion.deleteMany({
              where: { statementId: { in: cascade.statementIds } },
            });
          }
          if (
            cascade.statementIds.length > 0 &&
            typeof tx.patientStatement?.deleteMany === 'function'
          ) {
            await tx.patientStatement.deleteMany({
              where: { id: { in: cascade.statementIds } },
            });
          }

          let deletedTxCount = 0;
          if (typeof tx.patientFinancialTransaction?.deleteMany === 'function') {
            const delTx = await tx.patientFinancialTransaction.deleteMany({
              where:
                cascade.txIds.length > 0
                  ? {
                      OR: [
                        { episodeId: freshExisting.id },
                        { id: { in: cascade.txIds } },
                      ],
                    }
                  : { episodeId: freshExisting.id },
            });
            deletedTxCount = delTx.count;
          }

          // Prune empty invoice_batches or recalculate counts on shared ones
          if (typeof tx.invoiceJob?.findMany === 'function') {
            for (const batchId of cascade.affectedBatchIds) {
              const remainingJobs = await tx.invoiceJob.findMany({
                where: { batchId },
                select: { status: true },
              });
              if (remainingJobs.length === 0) {
                await tx.invoiceBatch.delete({ where: { id: batchId } });
              } else {
                await tx.invoiceBatch.update({
                  where: { id: batchId },
                  data: {
                    totalPatients: remainingJobs.length,
                    completedCount: remainingJobs.filter(
                      (j) => j.status === JobQueueStatus.COMPLETED,
                    ).length,
                    failedCount: remainingJobs.filter(
                      (j) => j.status === JobQueueStatus.FAILED,
                    ).length,
                  },
                });
              }
            }
          }

          // Prune empty email_campaigns or recalculate counts on shared ones
          if (typeof tx.emailDeliveryJob?.findMany === 'function') {
            for (const campaignId of cascade.affectedCampaignIds) {
              const remainingDeliveries = await tx.emailDeliveryJob.findMany({
                where: { campaignId },
                select: { deliveryStatus: true },
              });
              if (remainingDeliveries.length === 0) {
                await tx.emailCampaign.delete({ where: { id: campaignId } });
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
              }
            }
          }

          // Recompute lastSettledCutoffAt from latest remaining final settlement statement
          if (
            cascade.hadFinalSettlement &&
            typeof tx.patientStatement?.findFirst === 'function'
          ) {
            const latestFinal = await tx.patientStatement.findFirst({
              where: {
                OR: [
                  { patientAccountId: freshExisting.patientAccountId },
                  { patientName: freshExisting.patientName },
                ],
                isFinalSettlement: true,
              },
              orderBy: { periodEnd: 'desc' },
              select: { periodEnd: true },
            });
            const nextCutoff = latestFinal?.periodEnd ?? null;
            if (activeAdmission && typeof tx.patientAdmission?.update === 'function') {
              await tx.patientAdmission.update({
                where: { patientName: activeAdmission.patientName },
                data: { lastSettledCutoffAt: nextCutoff },
              });
            }
            if (typeof tx.patientFinanceProfile?.update === 'function') {
              await tx.patientFinanceProfile.update({
                where: { id: freshExisting.patientAccountId },
                data: { lastSettledCutoffAt: nextCutoff },
              });
            }
          }

          return deletedTxCount;
        };

        // Step 2: Commit DB deletion first (for archived patients, upload replacement B2 archive
        // FIRST inside replaceArchivedPatientB2ObjectUnlocked, then commit DB tx, then delete old keys).
        let dbResult: {
          remainingEpisodesCount: number;
          deletedTransactionsCount: number;
          promotedEpisodeId: string | null;
          oldKeysDeleted?: boolean;
          failedOldKeys?: string[];
        } | null = null;

        if (isArchivedPatient) {
          const rebuilt = await this.replaceArchivedPatientB2ObjectUnlocked(
            freshExisting.patientAccountId,
            actor,
            clientInfo,
            lock?.abortSignal,
            lock ? () => lock.assertOwned() : undefined,
            lock ?? undefined,
            {
              deleteEpisodeId: freshExisting.id,
              deleteCascadeInTx: commitCascadeInTx,
            },
          );
          if (rebuilt) {
            dbResult = {
              remainingEpisodesCount: rebuilt.remainingEpisodesCount,
              deletedTransactionsCount: rebuilt.deletedTransactionsCount ?? 0,
              promotedEpisodeId: rebuilt.promotedEpisodeId ?? null,
              oldKeysDeleted: rebuilt.oldKeysDeleted,
              failedOldKeys: rebuilt.failedOldKeys,
            };
          }
        }

        if (!dbResult) {
          dbResult = await this.prisma.$transaction(async (tx) => {
            const deletedTxCount = await commitCascadeInTx(tx);

            await tx.admissionEpisode.delete({
              where: { id: freshExisting.id },
            });

            await resequencePatientEpisodes(tx, freshExisting.patientAccountId);

            const remaining = await tx.admissionEpisode.findMany({
              where: { patientAccountId: freshExisting.patientAccountId },
              orderBy: [
                { episodeSequence: 'asc' },
                { admissionDate: 'asc' },
              ],
            });

            let promotedEpisodeId: string | null = null;
            if (activeAdmission && remaining.length > 0) {
              const deletingCurrentEpisode =
                activeAdmission.currentEpisodeId === freshExisting.id;

              if (deletingCurrentEpisode) {
                const prevLatest = remaining[remaining.length - 1];
                const prevSnapshot = normalizeClinicalSnapshot(
                  prevLatest.clinicalSnapshotJson,
                );
                if (prevSnapshot === null) {
                  throw new ConflictException(
                    `Cannot delete the current episode because the preceding episode (#${prevLatest.episodeSequence}) has no saved clinical snapshot. Record clinical details on Episode #${prevLatest.episodeSequence} first so verified patient information is not lost or left stale.`,
                  );
                }
                promotedEpisodeId = prevLatest.id;
                const promotedIsActive =
                  prevLatest.admissionStatus.trim().toLowerCase() !==
                  'discharged';

                await tx.admissionEpisode.updateMany({
                  where: {
                    patientAccountId: freshExisting.patientAccountId,
                    id: { not: prevLatest.id },
                  },
                  data: { isHistorical: true, isCurrentActive: false },
                });
                await tx.admissionEpisode.update({
                  where: { id: prevLatest.id },
                  data: {
                    isHistorical: false,
                    isCurrentActive: promotedIsActive,
                  },
                });

                const promotedSnapshotPatch =
                  extractPatientAdmissionPatchFromSnapshot(prevSnapshot);
                const periods = buildPreviousTreatmentPeriodsFromEpisodes(
                  remaining.map((ep) => ({
                    ...ep,
                    isHistorical: ep.id !== prevLatest.id,
                  })),
                  prevLatest.id,
                );

                await tx.patientAdmission.update({
                  where: { patientName: activeAdmission.patientName },
                  data: {
                    ...promotedSnapshotPatch,
                    currentEpisodeId: prevLatest.id,
                    admissionDate: prevLatest.admissionDate,
                    dischargeDate: prevLatest.dischargeDate,
                    admissionStatus: prevLatest.admissionStatus,
                    totalTreatmentDays: prevLatest.totalTreatmentDays,
                    reasonForDischarge: prevLatest.reasonForDischarge,
                    assignedCounsellor: prevLatest.assignedCounsellor,
                    assignedRoomBedNo: prevLatest.assignedRoomBedNo,
                    admissionType: prevLatest.admissionType,
                    mainAddiction: prevLatest.mainAddiction,
                    reasonForAdmission: prevLatest.reasonForAdmission,
                    counsellorFinalRemarks: prevLatest.counsellorFinalRemarks,
                    doctorFinalRemarks: prevLatest.doctorFinalRemarks,
                    followUpAppointmentDate: prevLatest.followUpAppointmentDate,
                    aftercarePlan: prevLatest.aftercarePlan,
                    familyHandoverDetails: prevLatest.familyHandoverDetails,
                    medicationRecords: prevLatest.medicationRecords,
                    previousTreatmentPeriods:
                      periods as unknown as Prisma.InputJsonValue,
                    needsDateReview: false,
                    dateReviewNote: null,
                    updatedById: actor.id,
                  },
                });

                if (typeof tx.patientFinanceProfile?.update === 'function') {
                  await tx.patientFinanceProfile.update({
                    where: { id: freshExisting.patientAccountId },
                    data: {
                      admissionDate: prevLatest.admissionDate,
                      dischargeDate: prevLatest.dischargeDate,
                      admissionStatus: prevLatest.admissionStatus,
                      assignedRoomBedNo: prevLatest.assignedRoomBedNo,
                    },
                  });
                }
              } else {
                const periods = buildPreviousTreatmentPeriodsFromEpisodes(
                  remaining,
                  activeAdmission.currentEpisodeId,
                );
                await tx.patientAdmission.update({
                  where: { patientName: activeAdmission.patientName },
                  data: {
                    previousTreatmentPeriods:
                      periods as unknown as Prisma.InputJsonValue,
                    updatedById: actor.id,
                  },
                });
              }
            }

            return {
              remainingEpisodesCount: remaining.length,
              deletedTransactionsCount: deletedTxCount,
              promotedEpisodeId,
            };
          });
        }

        // Step 3: Post-commit storage cleanup (never mutates S3 PDFs or B2 finance-ledger before DB commits).
        const cleanupWarnings: string[] = [];
        let deletedPdfObjectsCount = 0;
        const pendingPdfDeletes: Array<{
          bucket: string;
          key: string;
          error: string;
        }> = [];
        if (cascade.pdfObjects.length > 0) {
          await lock?.setStage('CLEANUP');
          for (const pdf of cascade.pdfObjects) {
            try {
              lock?.assertOwned();
              await this.storage.deleteAndVerifyPrivateInvoiceObject(
                pdf.key,
                pdf.bucket,
              );
              deletedPdfObjectsCount += 1;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              pendingPdfDeletes.push({
                bucket: pdf.bucket,
                key: pdf.key,
                error: msg.slice(0, 240),
              });
            }
          }
          if (pendingPdfDeletes.length > 0) {
            cleanupWarnings.push(
              `${String(pendingPdfDeletes.length)} invoice PDF object(s) pending post-commit deletion.`,
            );
            await this.auditLogs.record({
              actorId: actor.id,
              actorEmail: actor.email,
              action: 'EPISODE_DELETE_PDF_CLEANUP_PENDING',
              resourceType: 'ADMISSION_EPISODE',
              resourceId: freshExisting.id,
              metadata: {
                patientId: freshExisting.patientId,
                episodeSequence: freshExisting.episodeSequence,
                pendingPdfDeletes,
              },
              ipAddress: clientInfo.ipAddress,
              userAgent: clientInfo.userAgent,
            });
          }
        }

        let prunedFinanceArchivesCount = 0;
        try {
          prunedFinanceArchivesCount =
            await this.pruneFinanceB2ArchivesForDeletedEpisode(
              freshExisting,
              survivingEpisodes,
              new Set(cascade.txIds),
              new Set(cascade.statementIds),
              lock?.abortSignal,
              lock ? () => lock.assertOwned() : undefined,
              hasAnyArchiveRecord,
            );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const failedKeys =
            err instanceof FinanceArchiveDeleteError ? err.failedKeys : [];
          cleanupWarnings.push(
            `Pruning Backblaze B2 finance archive(s) failed and requires retry: ${msg.slice(0, 240)}`,
          );
          if (typeof this.prisma.admissionArchiveOperation?.create === 'function') {
            await this.prisma.admissionArchiveOperation
              .create({
                data: {
                  patientAccountId: freshExisting.patientAccountId,
                  episodeId: freshExisting.id,
                  episodeSequence: freshExisting.episodeSequence,
                  patientId: freshExisting.patientId,
                  patientName: freshExisting.patientName,
                  operationType: ArchiveOperationType.B2_CLEANUP,
                  status: ArchiveOperationStatus.CLEANUP_PENDING,
                  stage: 'FINANCE_ARCHIVE_PRUNE_PENDING',
                  initiatedById: actor.id,
                  initiatedByEmail: actor.email,
                  lastAttemptAt: new Date(),
                  retryCount: 1,
                  maxAttempts: 5,
                  b2DeleteStatus: 'PENDING',
                  dbStatus: 'EPISODE_DELETED',
                  orphanedB2Keys:
                    failedKeys.length > 0 ? failedKeys : Prisma.DbNull,
                  failureReason: msg.slice(0, 500),
                  ...(() => {
                    try {
                      const cfg = this.archiveStorage.loadConfig();
                      return { metadataJson: { archiveBucket: cfg.bucket } };
                    } catch {
                      return {};
                    }
                  })(),
                },
              })
              .catch(() => undefined);
          }
        }

        if (dbResult.oldKeysDeleted === false) {
          cleanupWarnings.push(
            `Deleting previous B2 admission archive object(s) pending retry: ${(dbResult.failedOldKeys ?? []).join(', ')}`,
          );
        }

        return {
          kind: 'DELETED_EPISODE' as const,
          remainingEpisodesCount: dbResult.remainingEpisodesCount,
          deletedTransactionsCount: dbResult.deletedTransactionsCount,
          deletedStatementsCount: cascade.statementIds.length,
          deletedPdfObjectsCount,
          prunedFinanceArchivesCount,
          promotedEpisodeId: dbResult.promotedEpisodeId,
          cleanupPending: cleanupWarnings.length > 0,
          cleanupWarnings,
        };
      },
      'PREPARING',
    );

    if (outcome.kind === 'DELETED_ENTIRE_PATIENT') {
      return {
        deleted: true,
        completed: true,
        cleanupPending: false,
        deletedEntirePatient: true,
        id: existing.id,
        patientId: existing.patientId,
        patientName: existing.patientName,
        deletedEpisodeSequence: existing.episodeSequence,
        remainingEpisodesCount: 0,
        deletedTransactionsCount: outcome.deletedTransactionsCount,
        deletedStatementsCount: outcome.deletedStatementsCount,
        deletedPdfObjectsCount: outcome.deletedPdfObjectsCount,
        prunedFinanceArchivesCount: outcome.prunedFinanceArchivesCount,
        promotedEpisodeId: null,
      };
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: outcome.cleanupPending
        ? 'ADMISSION_EPISODE_DELETED_CLEANUP_PENDING'
        : 'ADMISSION_EPISODE_DELETED',
      resourceType: 'ADMISSION_EPISODE',
      resourceId: existing.id,
      metadata: {
        patientId: existing.patientId,
        patientName: existing.patientName,
        deletedEpisodeSequence: existing.episodeSequence,
        admissionDate: existing.admissionDate.toISOString().slice(0, 10),
        dischargeDate: existing.dischargeDate
          ? existing.dischargeDate.toISOString().slice(0, 10)
          : null,
        remainingEpisodesCount: outcome.remainingEpisodesCount,
        deletedTransactionsCount: outcome.deletedTransactionsCount,
        deletedStatementsCount: outcome.deletedStatementsCount,
        deletedPdfObjectsCount: outcome.deletedPdfObjectsCount,
        prunedFinanceArchivesCount: outcome.prunedFinanceArchivesCount,
        promotedEpisodeId: outcome.promotedEpisodeId,
        cleanupPending: outcome.cleanupPending,
        cleanupWarnings: outcome.cleanupWarnings,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      deleted: true,
      completed: !outcome.cleanupPending,
      cleanupPending: outcome.cleanupPending,
      ...(outcome.cleanupWarnings.length > 0
        ? { cleanupWarnings: outcome.cleanupWarnings }
        : {}),
      id: existing.id,
      patientId: existing.patientId,
      patientName: existing.patientName,
      deletedEpisodeSequence: existing.episodeSequence,
      remainingEpisodesCount: outcome.remainingEpisodesCount,
      deletedTransactionsCount: outcome.deletedTransactionsCount,
      deletedStatementsCount: outcome.deletedStatementsCount,
      deletedPdfObjectsCount: outcome.deletedPdfObjectsCount,
      prunedFinanceArchivesCount: outcome.prunedFinanceArchivesCount,
      promotedEpisodeId: outcome.promotedEpisodeId,
    };
  }

  async syncPatientEpisodes(
    patientId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<EpisodeSyncSummaryResponse> {
    return this.archiveLock.withLockOrThrow(
      'RECONCILE',
      async (lock) => {
        lock?.assertOwned();
        const profile = await this.prisma.patientFinanceProfile.findUnique({
          where: { patientId: patientId.trim() },
          include: {
            admissions: true,
            archives: {
              orderBy: { dischargeDate: 'asc' },
            },
          },
        });
        if (!profile) {
          throw new NotFoundException(
            `Patient profile for ID "${patientId}" was not found.`,
          );
        }

        const summary = await this.syncProfileBatch([profile]);

        await this.auditLogs.record({
          actorId: actor.id,
          actorEmail: actor.email,
          action: 'ADMISSION_EPISODES_SYNCED',
          resourceType: 'PATIENT_FINANCE_PROFILE',
          resourceId: profile.id,
          metadata: {
            patientId: profile.patientId,
            episodesCreated: summary.episodesCreated,
            episodesUpdated: summary.episodesUpdated,
            archivesScanned: summary.archivesScanned,
          },
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
        });

        return summary;
      },
      'PREPARING',
    );
  }

  async syncAllEpisodes(
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<EpisodeSyncSummaryResponse> {
    return this.archiveLock.withLockOrThrow(
      'RECONCILE',
      async (lock) => {
        lock?.assertOwned();
        const profiles = await this.prisma.patientFinanceProfile.findMany({
          include: {
            admissions: true,
            archives: {
              orderBy: { dischargeDate: 'asc' },
            },
          },
          orderBy: { patientId: 'asc' },
        });

        const summary = await this.syncProfileBatch(profiles);

        await this.auditLogs.record({
          actorId: actor.id,
          actorEmail: actor.email,
          action: 'ADMISSION_EPISODES_BACKFILL_ALL',
          resourceType: 'ADMISSION_EPISODE',
          metadata: {
            patientsScanned: summary.patientsScanned,
            activePatientsScanned: summary.activePatientsScanned,
            archivesScanned: summary.archivesScanned,
            episodesCreated: summary.episodesCreated,
            episodesUpdated: summary.episodesUpdated,
            archivesFailed: summary.archivesFailed,
          },
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
        });

        return summary;
      },
      'PREPARING',
    );
  }

  private async computeEpisodeFinancialImpacts(
    episodes: ReadonlyArray<{
      id: string;
      patientAccountId: string;
      admissionDate: Date;
      dischargeDate: Date | null;
    }>,
  ): Promise<Map<string, EpisodeFinancialImpact>> {
    const result = new Map<string, EpisodeFinancialImpact>();
    if (episodes.length === 0) return result;

    const episodeIds = episodes.map((ep) => ep.id);
    const accountIds = Array.from(
      new Set(episodes.map((ep) => ep.patientAccountId)),
    );

    const txCounts = new Map<string, { count: number; totalPaise: number }>();
    const txRowsByAccount = new Map<
      string,
      Array<{
        transactionType: Parameters<typeof computeFinanceSummary>[0][number]['transactionType'];
        transactionAmountInr: Parameters<typeof computeFinanceSummary>[0][number]['transactionAmountInr'];
        status: Parameters<typeof computeFinanceSummary>[0][number]['status'];
      }>
    >();
    const episodeByAccount = new Map<
      string,
      Array<{
        id: string;
        admDay: string;
        disDay: string;
      }>
    >();
    for (const ep of episodes) {
      const list = episodeByAccount.get(ep.patientAccountId) ?? [];
      list.push({
        id: ep.id,
        admDay: ep.admissionDate.toISOString().slice(0, 10),
        disDay: ep.dischargeDate
          ? ep.dischargeDate.toISOString().slice(0, 10)
          : '9999-12-31',
      });
      episodeByAccount.set(ep.patientAccountId, list);
    }

    if (
      typeof this.prisma.patientFinancialTransaction?.findMany === 'function'
    ) {
      const txRows = await this.prisma.patientFinancialTransaction.findMany({
        where: {
          OR: [
            { episodeId: { in: episodeIds } },
            { patientAccountId: { in: accountIds } },
          ],
        },
        select: {
          episodeId: true,
          patientAccountId: true,
          transactionDate: true,
          transactionAmountInr: true,
          transactionType: true,
          status: true,
        },
      });
      for (const tx of txRows) {
        if (tx.patientAccountId && tx.transactionType && tx.status) {
          const acctList = txRowsByAccount.get(tx.patientAccountId) ?? [];
          acctList.push({
            transactionType: tx.transactionType,
            transactionAmountInr: tx.transactionAmountInr,
            status: tx.status,
          });
          txRowsByAccount.set(tx.patientAccountId, acctList);
        }
        let targetEpId: string | null = tx.episodeId ?? null;
        if (!targetEpId && tx.patientAccountId && tx.transactionDate) {
          const acctEps = episodeByAccount.get(tx.patientAccountId) ?? [];
          const txDay = toIstDateSlice(tx.transactionDate);
          const matched = acctEps.filter(
            (e) => txDay >= e.admDay && txDay <= e.disDay,
          );
          if (matched.length === 1) {
            targetEpId = matched[0].id;
          }
        }
        if (!targetEpId) continue;
        const entry = txCounts.get(targetEpId) ?? { count: 0, totalPaise: 0 };
        entry.count += 1;
        entry.totalPaise += Math.round(
          Number(tx.transactionAmountInr.toString()) * 100,
        );
        txCounts.set(targetEpId, entry);
      }
    }

    const statementsByAccount = new Map<
      string,
      Array<{ episodeId: string | null; startDay: string; endDay: string }>
    >();
    if (typeof this.prisma.patientStatement?.findMany === 'function') {
      const stmtRows = await this.prisma.patientStatement.findMany({
        where: { patientAccountId: { in: accountIds } },
        select: {
          patientAccountId: true,
          episodeId: true,
          periodStart: true,
          periodEnd: true,
        },
      });
      for (const stmt of stmtRows) {
        if (!stmt.patientAccountId) continue;
        const list = statementsByAccount.get(stmt.patientAccountId) ?? [];
        list.push({
          episodeId: stmt.episodeId ?? null,
          startDay: toIstDateSlice(stmt.periodStart),
          endDay: toIstDateSlice(stmt.periodEnd),
        });
        statementsByAccount.set(stmt.patientAccountId, list);
      }
    }

    for (const ep of episodes) {
      const txInfo = txCounts.get(ep.id);
      const admDay = ep.admissionDate.toISOString().slice(0, 10);
      const disDay = ep.dischargeDate
        ? ep.dischargeDate.toISOString().slice(0, 10)
        : '9999-12-31';
      const accountEps = episodeByAccount.get(ep.patientAccountId) ?? [];
      const siblingEps = accountEps.filter((other) => other.id !== ep.id);
      const accountStmts = statementsByAccount.get(ep.patientAccountId) ?? [];
      let linkedStatementsCount = 0;
      let overlappingStatementsCount = 0;
      for (const s of accountStmts) {
        if (s.episodeId === ep.id) {
          linkedStatementsCount += 1;
          overlappingStatementsCount += 1;
          continue;
        }
        if (s.episodeId) continue;
        const overlapsThis = s.startDay <= disDay && admDay <= s.endDay;
        if (!overlapsThis) continue;
        overlappingStatementsCount += 1;
        const overlapsSibling = siblingEps.some(
          (other) => s.startDay <= other.disDay && other.admDay <= s.endDay,
        );
        if (!overlapsSibling && s.startDay >= admDay && s.endDay <= disDay) {
          linkedStatementsCount += 1;
        }
      }

      const acctSummary = computeFinanceSummary(
        txRowsByAccount.get(ep.patientAccountId) ?? [],
      );
      result.set(ep.id, {
        linkedTransactionsCount: txInfo?.count ?? 0,
        linkedTransactionsTotalInr: (txInfo?.totalPaise ?? 0) / 100,
        linkedStatementsCount,
        overlappingStatementsCount,
        patientBalanceDueInr: acctSummary.balanceDueInr,
        patientAdvanceInr: acctSummary.advanceInr,
      });
    }

    return result;
  }

  private async assertNoPendingDuesForDischarge(
    patientAccountId: string,
    patientName: string,
  ): Promise<void> {
    if (
      typeof this.prisma.patientFinancialTransaction?.findMany !== 'function'
    ) {
      return;
    }
    const transactions =
      await this.prisma.patientFinancialTransaction.findMany({
        where: {
          OR: [{ patientAccountId }, { patientName }],
        },
        select: {
          transactionType: true,
          transactionAmountInr: true,
          status: true,
        },
      });
    const financeSummary = computeFinanceSummary(transactions);
    if (financeSummary.balanceDueInr > 0) {
      const formattedDue = financeSummary.balanceDueInr.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      throw new BadRequestException(
        `Patient "${patientName}" has pending outstanding dues of ₹${formattedDue} and cannot be marked Discharged. Please clear pending dues first (advance credit is permitted).`,
      );
    }
  }

  private async collectEpisodeCascadeTargets(
    episode: {
      id: string;
      patientAccountId: string;
      patientName: string;
      admissionDate: Date;
      dischargeDate: Date | null;
    },
    survivingEpisodes: ReadonlyArray<{
      id: string;
      admissionDate: Date;
      dischargeDate: Date | null;
    }>,
  ): Promise<{
    txIds: string[];
    statementIds: string[];
    pdfObjects: Array<{ bucket: string; key: string }>;
    affectedBatchIds: string[];
    affectedCampaignIds: string[];
    providerMessageIds: string[];
    hadFinalSettlement: boolean;
  }> {
    const admDay = episode.admissionDate.toISOString().slice(0, 10);
    const disDay = episode.dischargeDate
      ? episode.dischargeDate.toISOString().slice(0, 10)
      : '9999-12-31';
    const survivingRanges = survivingEpisodes.map((ep) => ({
      adm: ep.admissionDate.toISOString().slice(0, 10),
      dis: ep.dischargeDate ? ep.dischargeDate.toISOString().slice(0, 10) : '9999-12-31',
    }));

    const txIdsSet = new Set<string>();
    if (
      typeof this.prisma.patientFinancialTransaction?.findMany === 'function'
    ) {
      const txRows = await this.prisma.patientFinancialTransaction.findMany({
        where: {
          OR: [
            { episodeId: episode.id },
            { episodeId: null, patientAccountId: episode.patientAccountId },
          ],
        },
        select: { id: true, episodeId: true, transactionDate: true },
      });
      for (const tx of txRows) {
        if (tx.episodeId === episode.id) {
          txIdsSet.add(tx.id);
          continue;
        }
        const txDay = toIstDateSlice(tx.transactionDate);
        const inDeleted = txDay >= admDay && txDay <= disDay;
        const inSurviving = survivingRanges.some(
          (r) => txDay >= r.adm && txDay <= r.dis,
        );
        if (inDeleted && !inSurviving) {
          txIdsSet.add(tx.id);
        }
      }
    }

    const statementIdsSet = new Set<string>();
    const pdfObjectsMap = new Map<string, { bucket: string; key: string }>();
    let hadFinalSettlement = false;
    const defaultInvoiceBucket =
      this.storage && typeof this.storage.getInvoiceBucket === 'function'
        ? this.storage.getInvoiceBucket()
        : '';

    if (typeof this.prisma.patientStatement?.findMany === 'function') {
      const stmtRows = await this.prisma.patientStatement.findMany({
        where: {
          OR: [
            { episodeId: episode.id },
            { episodeId: null, patientAccountId: episode.patientAccountId },
          ],
        },
        select: {
          id: true,
          episodeId: true,
          periodStart: true,
          periodEnd: true,
          isFinalSettlement: true,
          versions: {
            select: {
              artifactStatus: true,
              storageBucket: true,
              storageKey: true,
            },
          },
        },
      });
      for (const stmt of stmtRows) {
        let shouldDelete = stmt.episodeId === episode.id;
        if (!shouldDelete && stmt.episodeId === null) {
          const sStart = toIstDateSlice(stmt.periodStart);
          const sEnd = toIstDateSlice(stmt.periodEnd);
          const insideDeleted = sStart >= admDay && sEnd <= disDay;
          const overlapsSurviving = survivingRanges.some(
            (r) => sStart <= r.dis && r.adm <= sEnd,
          );
          shouldDelete = insideDeleted && !overlapsSurviving;
        }
        if (!shouldDelete) continue;
        statementIdsSet.add(stmt.id);
        if (stmt.isFinalSettlement) hadFinalSettlement = true;
        for (const ver of stmt.versions ?? []) {
          if (ver.artifactStatus === StatementArtifactStatus.PURGED) continue;
          const key = ver.storageKey?.trim();
          const bucket = ver.storageBucket?.trim() || defaultInvoiceBucket;
          if (key && bucket) {
            pdfObjectsMap.set(`${bucket}::${key}`, { bucket, key });
          }
        }
      }
    }

    const statementIds = Array.from(statementIdsSet);
    let affectedBatchIds: string[] = [];
    let affectedCampaignIds: string[] = [];
    let providerMessageIds: string[] = [];

    if (
      statementIds.length > 0 &&
      typeof this.prisma.invoiceJob?.findMany === 'function'
    ) {
      const jobs = await this.prisma.invoiceJob.findMany({
        where: { statementId: { in: statementIds } },
        select: { batchId: true },
      });
      affectedBatchIds = Array.from(new Set(jobs.map((j) => j.batchId)));
    }
    if (
      statementIds.length > 0 &&
      typeof this.prisma.emailDeliveryJob?.findMany === 'function'
    ) {
      const deliveries = await this.prisma.emailDeliveryJob.findMany({
        where: { statementId: { in: statementIds } },
        select: { campaignId: true, providerMessageId: true },
      });
      affectedCampaignIds = Array.from(
        new Set(deliveries.map((d) => d.campaignId)),
      );
      providerMessageIds = Array.from(
        new Set(
          deliveries
            .map((d) => d.providerMessageId)
            .filter((id): id is string => Boolean(id && id.trim().length > 0)),
        ),
      );
    }

    return {
      txIds: Array.from(txIdsSet),
      statementIds,
      pdfObjects: Array.from(pdfObjectsMap.values()),
      affectedBatchIds,
      affectedCampaignIds,
      providerMessageIds,
      hadFinalSettlement,
    };
  }

  private async pruneFinanceB2ArchivesForDeletedEpisode(
    episode: {
      id: string;
      patientAccountId: string;
      patientId: string;
      admissionDate: Date;
      dischargeDate: Date | null;
    },
    survivingEpisodes: ReadonlyArray<{
      id: string;
      admissionDate: Date;
      dischargeDate: Date | null;
    }>,
    deletedTxIds: ReadonlySet<string>,
    deletedStatementIds: ReadonlySet<string>,
    abortSignal?: AbortSignal,
    assertOwned?: () => void,
    requireConfig = false,
  ): Promise<number> {
    if (
      typeof this.archiveStorage?.loadConfig !== 'function' ||
      typeof this.archiveStorage?.listArchiveKeysByPrefix !== 'function' ||
      typeof this.archiveStorage?.downloadArchiveObject !== 'function'
    ) {
      return 0;
    }

    let cfg: ReturnType<AdmissionArchiveStorageService['loadConfig']>;
    try {
      cfg = this.archiveStorage.loadConfig();
    } catch (cfgErr) {
      if (requireConfig) {
        throw cfgErr;
      }
      return 0;
    }

    assertOwned?.();
    const prefix = `finance-archives/${cfg.environment}/`;
    const allKeys = await this.archiveStorage.listArchiveKeysByPrefix(
      cfg,
      prefix,
      abortSignal ? { abortSignal } : undefined,
    );
    const patientKeys = allKeys.filter((k) =>
      isFinanceArchiveKeyForPatient(
        k,
        cfg.environment,
        episode.patientId,
        episode.patientAccountId,
      ),
    );
    if (patientKeys.length === 0) return 0;

    const admDay = episode.admissionDate.toISOString().slice(0, 10);
    const disDay = episode.dischargeDate
      ? episode.dischargeDate.toISOString().slice(0, 10)
      : '9999-12-31';
    const survivingRanges = survivingEpisodes.map((ep) => ({
      adm: ep.admissionDate.toISOString().slice(0, 10),
      dis: ep.dischargeDate ? ep.dischargeDate.toISOString().slice(0, 10) : '9999-12-31',
    }));

    let prunedCount = 0;
    for (const key of patientKeys) {
      assertOwned?.();
      const encBuf = await this.archiveStorage.downloadArchiveObject(
        cfg,
        key,
        abortSignal ? { abortSignal } : undefined,
      );
      const decoded = JSON.parse(
        decryptArchiveBuffer(
          encBuf,
          cfg.encryptionKeyring ?? cfg.encryptionKey,
        ).toString('utf8'),
      ) as Record<string, unknown>;

      // Defense-in-depth: verify decrypted payload belongs to this exact patient
      // before pruning or deleting any finance archive object.
      const decodedProfile =
        decoded.profile &&
        typeof decoded.profile === 'object' &&
        !Array.isArray(decoded.profile)
          ? (decoded.profile as Record<string, unknown>)
          : null;
      const decodedAccountId =
        typeof decodedProfile?.id === 'string' ? decodedProfile.id.trim() : '';
      const decodedPatientId =
        typeof decodedProfile?.patientId === 'string'
          ? decodedProfile.patientId.trim()
          : '';
      const identityMatches =
        (decodedAccountId && decodedAccountId === episode.patientAccountId) ||
        (!decodedAccountId &&
          decodedPatientId &&
          decodedPatientId.toLowerCase() === episode.patientId.trim().toLowerCase());
      if (!identityMatches) {
        this.logger.warn(
          `Skipping finance archive key=${key} during episode deletion: decrypted payload identity mismatch (expected patientId=${episode.patientId}).`,
        );
        continue;
      }

      const rawTxs = Array.isArray(decoded.transactions)
        ? (decoded.transactions as Array<Record<string, unknown>>)
        : [];
      const rawStmts = Array.isArray(decoded.statements)
        ? (decoded.statements as Array<Record<string, unknown>>)
        : [];

      const keptTxs = rawTxs.filter((tx) => {
        const id = typeof tx.id === 'string' ? tx.id : '';
        if (id && deletedTxIds.has(id)) return false;
        if (tx.episodeId === episode.id) return false;
        if (!tx.episodeId && typeof tx.transactionDate === 'string') {
          const txDay = toIstDateSlice(tx.transactionDate);
          const inDeleted = txDay >= admDay && txDay <= disDay;
          const inSurviving = survivingRanges.some(
            (r) => txDay >= r.adm && txDay <= r.dis,
          );
          if (inDeleted && !inSurviving) return false;
        }
        return true;
      });

      const keptStmts = rawStmts.filter((stmt) => {
        const id = typeof stmt.id === 'string' ? stmt.id : '';
        if (id && deletedStatementIds.has(id)) return false;
        if (stmt.episodeId === episode.id) return false;
        return true;
      });

      if (
        keptTxs.length === rawTxs.length &&
        keptStmts.length === rawStmts.length
      ) {
        continue;
      }

      if (keptTxs.length === 0 && keptStmts.length === 0) {
        if (typeof this.archiveStorage.deleteAndVerifyExactKeys === 'function') {
          const deleteResult =
            await this.archiveStorage.deleteAndVerifyExactKeys(cfg, [key], {
              abortSignal,
            });
          if (deleteResult.failedKeys.length > 0) {
            const failedKeyNames = deleteResult.failedKeys.map((f) => f.key);
            throw new FinanceArchiveDeleteError(
              `Failed to delete/verify finance archive keys: ${failedKeyNames.join(', ')}`,
              failedKeyNames,
            );
          }
        }
      } else if (
        typeof this.archiveStorage.uploadSingleVerifiedObject === 'function'
      ) {
        const nextPayload = {
          ...decoded,
          exportedAtIso: new Date().toISOString(),
          transactions: keptTxs,
          statements: keptStmts,
          financeSummary: computeFinanceSummary(
            keptTxs as unknown as Parameters<typeof computeFinanceSummary>[0],
          ),
        };
        const nextEncrypted = encryptArchiveBuffer(
          Buffer.from(JSON.stringify(nextPayload), 'utf8'),
          cfg.encryptionKey,
        );
        await this.archiveStorage.uploadSingleVerifiedObject(cfg, {
          key,
          buffer: nextEncrypted,
          sha256: computeSha256Hex(nextEncrypted),
          abortSignal,
        });
      }
      prunedCount += 1;
    }

    return prunedCount;
  }

  private async syncProfileBatch(
    profiles: Array<
      Prisma.PatientFinanceProfileGetPayload<{
        include: {
          admissions: true;
          archives: true;
        };
      }>
    >,
  ): Promise<EpisodeSyncSummaryResponse> {
    let storageCfg: ReturnType<AdmissionArchiveStorageService['loadConfig']> | null =
      null;
    try {
      storageCfg = this.archiveStorage.loadConfig();
    } catch {
      storageCfg = null;
    }

    const summary: EpisodeSyncSummaryResponse = {
      patientsScanned: 0,
      activePatientsScanned: 0,
      archivesScanned: 0,
      archivesFailed: 0,
      episodesCreated: 0,
      episodesUpdated: 0,
      patientsResequenced: 0,
      warnings: [],
    };

    for (const profile of profiles) {
      summary.patientsScanned += 1;
      let patientChanged = false;

      // 1. Sync active admission row + its previousTreatmentPeriods
      for (const active of profile.admissions) {
        summary.activePatientsScanned += 1;
        await this.prisma.$transaction(async (tx) => {
          if (active.currentEpisodeId) {
            const fields = extractEpisodeFieldsFromPatientRecord(
              active as unknown as Record<string, unknown>,
              { includeSnapshot: true },
            );
            const currentEp = await tx.admissionEpisode.findUnique({
              where: { id: active.currentEpisodeId },
              select: { id: true, clinicalSnapshotJson: true },
            });
            if (currentEp) {
              await tx.admissionEpisode.update({
                where: { id: currentEp.id },
                data: {
                  totalTreatmentDays: fields.totalTreatmentDays,
                  reasonForDischarge: fields.reasonForDischarge,
                  assignedCounsellor: fields.assignedCounsellor,
                  assignedRoomBedNo: fields.assignedRoomBedNo,
                  admissionType: fields.admissionType,
                  mainAddiction: fields.mainAddiction,
                  reasonForAdmission: fields.reasonForAdmission,
                  counsellorFinalRemarks: fields.counsellorFinalRemarks,
                  doctorFinalRemarks: fields.doctorFinalRemarks,
                  followUpAppointmentDate: fields.followUpAppointmentDate,
                  aftercarePlan: fields.aftercarePlan,
                  familyHandoverDetails: fields.familyHandoverDetails,
                  medicationRecords: fields.medicationRecords,
                  ...(currentEp.clinicalSnapshotJson === null &&
                    fields.clinicalSnapshotJson
                    ? {
                      clinicalSnapshotJson:
                        fields.clinicalSnapshotJson as unknown as Prisma.InputJsonValue,
                    }
                    : {}),
                },
              });
              summary.episodesUpdated += 1;
              patientChanged = true;
            }
          }

          const syncRes = await syncPreviousPeriodsToEpisodes(tx, {
            patientAccountId: profile.id,
            patientId: profile.patientId,
            patientName: profile.patientName,
            previousTreatmentPeriods: active.previousTreatmentPeriods,
            excludeEpisodeId: active.currentEpisodeId,
            source: 'PREVIOUS_PERIOD_BACKFILL',
            resequence: false,
          });
          summary.episodesCreated += syncRes.created;
          summary.episodesUpdated += syncRes.updated;
          if (syncRes.created > 0 || syncRes.updated > 0) {
            patientChanged = true;
          }
        });
      }

      // 2. Sync encrypted B2 archive sidecars (previousTreatmentPeriods + full snapshot)
      // Only scan active ARCHIVED records — RESTORED archives have their B2 objects
      // permanently deleted once restored into PostgreSQL.
      for (const archive of profile.archives) {
        if (archive.archiveStatus !== AdmissionArchiveStatus.ARCHIVED) {
          continue;
        }
        if (!archive.sidecarKey) continue;
        if (!storageCfg) {
          summary.warnings.push(
            `Skipped B2 archive sidecar sync for ${profile.patientName} (${profile.patientId}): archive storage credentials unavailable.`,
          );
          break;
        }

        summary.archivesScanned += 1;
        try {
          const encryptedSidecar = await this.archiveStorage.downloadArchiveObject(
            { ...storageCfg, bucket: archive.archiveBucket },
            archive.sidecarKey,
          );
          const sidecar = decryptArchiveSidecar(
            encryptedSidecar,
            storageCfg.encryptionKeyring ?? storageCfg.encryptionKey,
            archive.sidecarChecksumSha256,
          );
          const p = sidecar.patient;
          const fields = extractEpisodeFieldsFromPatientRecord(p, {
            includeSnapshot: true,
          });

          await this.prisma.$transaction(async (tx) => {
            if (archive.episodeId) {
              const ep = await tx.admissionEpisode.findUnique({
                where: { id: archive.episodeId },
                select: {
                  id: true,
                  isHistorical: true,
                  totalTreatmentDays: true,
                  reasonForDischarge: true,
                  assignedCounsellor: true,
                  assignedRoomBedNo: true,
                  admissionType: true,
                  mainAddiction: true,
                  reasonForAdmission: true,
                  counsellorFinalRemarks: true,
                  doctorFinalRemarks: true,
                  followUpAppointmentDate: true,
                  aftercarePlan: true,
                  familyHandoverDetails: true,
                  medicationRecords: true,
                  clinicalSnapshotJson: true,
                },
              });
              if (ep) {
                await tx.admissionEpisode.update({
                  where: { id: ep.id },
                  data: {
                    totalTreatmentDays:
                      ep.totalTreatmentDays ?? fields.totalTreatmentDays,
                    reasonForDischarge:
                      ep.reasonForDischarge ?? fields.reasonForDischarge,
                    assignedCounsellor:
                      ep.assignedCounsellor ?? fields.assignedCounsellor,
                    assignedRoomBedNo:
                      ep.assignedRoomBedNo ?? fields.assignedRoomBedNo,
                    admissionType: ep.admissionType ?? fields.admissionType,
                    mainAddiction: ep.mainAddiction ?? fields.mainAddiction,
                    reasonForAdmission:
                      ep.reasonForAdmission ?? fields.reasonForAdmission,
                    counsellorFinalRemarks:
                      ep.counsellorFinalRemarks ?? fields.counsellorFinalRemarks,
                    doctorFinalRemarks:
                      ep.doctorFinalRemarks ?? fields.doctorFinalRemarks,
                    followUpAppointmentDate:
                      ep.followUpAppointmentDate ?? fields.followUpAppointmentDate,
                    aftercarePlan: ep.aftercarePlan ?? fields.aftercarePlan,
                    familyHandoverDetails:
                      ep.familyHandoverDetails ?? fields.familyHandoverDetails,
                    medicationRecords:
                      ep.medicationRecords ?? fields.medicationRecords,
                    ...(ep.clinicalSnapshotJson === null &&
                      fields.clinicalSnapshotJson
                      ? {
                        clinicalSnapshotJson:
                          fields.clinicalSnapshotJson as unknown as Prisma.InputJsonValue,
                      }
                      : {}),
                  },
                });
                summary.episodesUpdated += 1;
                patientChanged = true;
              }
            }

            const syncRes = await syncPreviousPeriodsToEpisodes(tx, {
              patientAccountId: profile.id,
              patientId: profile.patientId,
              patientName: profile.patientName,
              previousTreatmentPeriods: p.previousTreatmentPeriods,
              excludeEpisodeId: archive.episodeId,
              source: 'ARCHIVE_SYNC',
              resequence: false,
            });
            summary.episodesCreated += syncRes.created;
            summary.episodesUpdated += syncRes.updated;
            if (syncRes.created > 0 || syncRes.updated > 0) {
              patientChanged = true;
            }
          });
        } catch (err) {
          summary.archivesFailed += 1;
          const msg = err instanceof Error ? err.message : String(err);
          summary.warnings.push(
            `Archive sync failed for ${profile.patientName} (${profile.patientId}, archive ${archive.id}): ${msg}`,
          );
          this.logger.warn(
            `Episode archive sync failed for archiveId=${archive.id}: ${msg}`,
          );
        }
      }

      if (patientChanged) {
        const reseq = await this.prisma.$transaction((tx) =>
          resequencePatientEpisodes(tx, profile.id),
        );
        if (reseq) {
          summary.patientsResequenced += 1;
        }
      }
    }

    return summary;
  }

  /**
   * Rebuilds and replaces the encrypted Backblaze B2 archive object pair for an
   * archived patient after a previous episode is added or edited, so the archive
   * always contains all episode records. Uploads the new object FIRST, updates
   * `patient_archive_index`, then deletes the older object(s) with retry.
   */
  private async replaceArchivedPatientB2Object(
    patientAccountId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{
    remainingEpisodesCount: number;
    deletedTransactionsCount?: number;
    promotedEpisodeId?: string | null;
    oldKeysDeleted?: boolean;
    failedOldKeys?: string[];
  } | null> {
    if (this.archiveLock) {
      return this.archiveLock.withLockOrThrow(
        'SNAPSHOT_REBUILD',
        (lock) =>
          this.replaceArchivedPatientB2ObjectUnlocked(
            patientAccountId,
            actor,
            clientInfo,
            lock.abortSignal,
            () => lock.assertOwned(),
          ),
        'PREPARING',
      );
    }
    return this.replaceArchivedPatientB2ObjectUnlocked(
      patientAccountId,
      actor,
      clientInfo,
    );
  }

  private async runUnderArchivedSnapshotLock<T>(
    isArchivedPatient: boolean,
    fn: (lock: ArchiveLockHandle | null) => Promise<T>,
  ): Promise<T> {
    if (isArchivedPatient && this.archiveLock) {
      return this.archiveLock.withLockOrThrow(
        'SNAPSHOT_REBUILD',
        (lock) => fn(lock),
        'PREPARING',
      );
    }
    return fn(null);
  }

  private async assertNoInFlightArchive(
    patientAccountId: string,
  ): Promise<void> {
    if (typeof this.prisma.patientArchiveIndex?.findFirst !== 'function') {
      return;
    }
    const inFlight = await this.prisma.patientArchiveIndex.findFirst({
      where: {
        patientAccountId,
        archiveStatus: {
          in: [
            AdmissionArchiveStatus.ARCHIVING,
            AdmissionArchiveStatus.RESTORE_PENDING,
          ],
        },
      },
      select: { id: true, archiveStatus: true, patientName: true },
    });
    if (
      inFlight &&
      (inFlight.archiveStatus === AdmissionArchiveStatus.ARCHIVING ||
        inFlight.archiveStatus === AdmissionArchiveStatus.RESTORE_PENDING)
    ) {
      throw new ConflictException(
        `Cannot modify episodes for "${inFlight.patientName}" while an archive operation is in progress (${inFlight.archiveStatus}). Please wait and retry.`,
      );
    }
  }

  private async replaceArchivedPatientB2ObjectUnlocked(
    patientAccountId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
    abortSignal?: AbortSignal,
    assertOwned?: () => void,
    lock?: ArchiveLockHandle,
    options?: {
      deleteEpisodeId?: string;
      projectedEpisodes?: Array<{
        id: string;
        patientAccountId: string;
        patientId: string;
        patientName: string;
        admissionDate: Date;
        dischargeDate: Date | null;
        admissionStatus: string;
        episodeSequence: number;
        isCurrentActive: boolean;
        isHistorical: boolean;
        source: string;
        totalTreatmentDays: number | null;
        reasonForDischarge: string | null;
        assignedCounsellor: string | null;
        assignedRoomBedNo: string | null;
        admissionType: string | null;
        mainAddiction: string | null;
        reasonForAdmission: string | null;
        counsellorFinalRemarks: string | null;
        doctorFinalRemarks: string | null;
        followUpAppointmentDate: Date | null;
        aftercarePlan: string | null;
        familyHandoverDetails: string | null;
        medicationRecords: string | null;
        clinicalSnapshotJson: Prisma.JsonValue;
        createdAt: Date;
        updatedAt: Date;
      }>;
      commitMutationInTx?: (tx: Prisma.TransactionClient) => Promise<void>;
      deleteCascadeInTx?: (tx: Prisma.TransactionClient) => Promise<number>;
    },
  ): Promise<{
    remainingEpisodesCount: number;
    deletedTransactionsCount?: number;
    promotedEpisodeId?: string | null;
    oldKeysDeleted?: boolean;
    failedOldKeys?: string[];
  } | null> {
    if (
      typeof this.prisma.patientArchiveIndex?.findFirst !== 'function' ||
      typeof this.archiveStorage?.uploadArchivePair !== 'function'
    ) {
      return null;
    }

    const activeArchive = await this.prisma.patientArchiveIndex.findFirst({
      where: {
        patientAccountId,
        archiveStatus: AdmissionArchiveStatus.ARCHIVED,
      },
      orderBy: [{ dischargeDate: 'desc' }, { archivedAt: 'desc' }],
    });
    if (!activeArchive) {
      return null;
    }

    const isUploadFirstAtomic = Boolean(
      options?.deleteEpisodeId || options?.commitMutationInTx,
    );

    let storageCfg: ReturnType<AdmissionArchiveStorageService['loadConfig']>;
    try {
      storageCfg = this.archiveStorage.loadConfig();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const staleNote = formatSnapshotRebuildFailedMarker(
        `Archive storage config unavailable: ${msg}`,
      );
      if (!isUploadFirstAtomic) {
        await this.prisma.patientArchiveIndex
          .update({
            where: { id: activeArchive.id },
            data: { errorMessage: staleNote },
          })
          .catch(() => undefined);
      }
      if (typeof this.prisma.admissionArchiveOperation?.create === 'function') {
        await this.prisma.admissionArchiveOperation
          .create({
            data: {
              archiveId: activeArchive.id,
              patientAccountId,
              episodeId: activeArchive.episodeId,
              patientId: activeArchive.patientId,
              patientName: activeArchive.patientName,
              operationType: ArchiveOperationType.RECONCILE,
              status: ArchiveOperationStatus.FAILED,
              stage: 'SNAPSHOT_REBUILD_FAILED',
              initiatedById: actor.id,
              initiatedByEmail: actor.email,
              lastAttemptAt: new Date(),
              retryCount: 1,
              maxAttempts: 5,
              b2UploadStatus: 'FAILED',
              dbStatus: isUploadFirstAtomic
                ? 'EPISODE_MUTATION_ABORTED_ARCHIVE_UNCHANGED'
                : 'EPISODE_UPDATED_ARCHIVE_STALE',
              failureReason: staleNote,
              metadataJson: {
                archiveBucket: activeArchive.archiveBucket,
              },
            },
          })
          .catch(() => undefined);
      }
      if (isUploadFirstAtomic) {
        throw err;
      }
      this.logger.warn(
        `B2 archive replacement failed (missing config); flagged stale archiveId=${activeArchive.id}: ${msg}`,
      );
      return null;
    }

    const cfgForArchive = { ...storageCfg, bucket: activeArchive.archiveBucket };
    const oldArchiveKey = activeArchive.archiveKey;
    const oldSidecarKey = activeArchive.sidecarKey;

    const deleteEpisodeId = options?.deleteEpisodeId;
    const rawEpisodes = options?.projectedEpisodes
      ? options.projectedEpisodes.map((ep) => ({ ...ep }))
      : await this.prisma.admissionEpisode.findMany({
        where: { patientAccountId },
        orderBy: [{ episodeSequence: 'asc' }, { admissionDate: 'asc' }],
      });
    const allEpisodes = (
      deleteEpisodeId
        ? rawEpisodes.filter((ep) => ep.id !== deleteEpisodeId)
        : rawEpisodes
    ).sort((a, b) => {
      const admDiff = a.admissionDate.getTime() - b.admissionDate.getTime();
      if (admDiff !== 0) return admDiff;
      const aDis = a.dischargeDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const bDis = b.dischargeDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
      if (aDis !== bDis) return aDis - bDis;
      const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
      if (createdDiff !== 0) return createdDiff;
      return a.id.localeCompare(b.id);
    });
    if (allEpisodes.length === 0) {
      return null;
    }

    // For upload-first atomic mutations, assign projected post-resequence numbers in memory
    // so the uploaded B2 object key & sidecar match PostgreSQL after the atomic commit.
    if (isUploadFirstAtomic) {
      allEpisodes.forEach((ep, idx) => {
        ep.episodeSequence = idx + 1;
      });
    }

    // Always promote the latest chronological episode as primary so View Dossier
    // and subsequent readmissions reflect the newest treatment episode.
    const latestEpisode = allEpisodes[allEpisodes.length - 1];
    if (!isUploadFirstAtomic && latestEpisode.isHistorical) {
      if (
        typeof this.prisma.admissionEpisode?.updateMany === 'function' &&
        typeof this.prisma.admissionEpisode?.update === 'function'
      ) {
        await this.prisma.admissionEpisode.updateMany({
          where: { patientAccountId, id: { not: latestEpisode.id } },
          data: { isHistorical: true, isCurrentActive: false },
        });
        await this.prisma.admissionEpisode.update({
          where: { id: latestEpisode.id },
          data: { isHistorical: false, isCurrentActive: false },
        });
      }
    }
    for (const ep of allEpisodes) {
      ep.isHistorical = ep.id !== latestEpisode.id;
      ep.isCurrentActive = false;
    }
    const primaryEpisode = latestEpisode;

    let existingPatientSnapshot: Record<string, unknown> = {};
    if (oldSidecarKey) {
      await lock?.setStage('DOWNLOADING_ARCHIVE');
      try {
        const encryptedSidecar = await this.archiveStorage.downloadArchiveObject(
          cfgForArchive,
          oldSidecarKey,
        );
        const decoded = decryptArchiveSidecar(
          encryptedSidecar,
          storageCfg.encryptionKeyring ?? storageCfg.encryptionKey,
          activeArchive.sidecarChecksumSha256,
        );
        existingPatientSnapshot = { ...(decoded.patient ?? {}) };
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `Aborting archive rebuild for archiveId=${activeArchive.id}: failed reading/verifying existing sidecar ${oldSidecarKey}: ${detail}`,
        );
        throw new ServiceUnavailableException(
          `Cannot modify archived patient record because the existing encrypted snapshot could not be read or verified. No archive data was changed. (${detail})`,
        );
      }
    }

    await lock?.setStage('ENCRYPTING');
    const baseFromSnapshot =
      normalizeClinicalSnapshot(primaryEpisode.clinicalSnapshotJson) ?? {};
    const consolidatedPreviousPeriods =
      buildPreviousTreatmentPeriodsFromEpisodes(
        allEpisodes.map((ep) => ({
          ...ep,
          isHistorical: ep.id !== primaryEpisode.id,
        })),
        primaryEpisode.id,
      );

    const dischargeDateForKey =
      primaryEpisode.dischargeDate ?? activeArchive.dischargeDate;
    const basePatientSnapshot =
      primaryEpisode.id !== activeArchive.episodeId
        ? stripEpisodeSpecificSnapshotFields(existingPatientSnapshot)
        : existingPatientSnapshot;
    const mergedPatientSnapshot: Record<string, unknown> = {
      ...basePatientSnapshot,
      ...baseFromSnapshot,
      patientId: primaryEpisode.patientId,
      patientName: primaryEpisode.patientName,
      admissionDate: primaryEpisode.admissionDate.toISOString().slice(0, 10),
      dischargeDate: primaryEpisode.dischargeDate
        ? primaryEpisode.dischargeDate.toISOString().slice(0, 10)
        : null,
      admissionStatus: primaryEpisode.admissionStatus,
      totalTreatmentDays: primaryEpisode.totalTreatmentDays,
      admissionType:
        primaryEpisode.admissionType ??
        (primaryEpisode.id === activeArchive.episodeId
          ? (existingPatientSnapshot.admissionType ?? null)
          : null),
      mainAddiction:
        primaryEpisode.mainAddiction ??
        (primaryEpisode.id === activeArchive.episodeId
          ? (existingPatientSnapshot.mainAddiction ?? null)
          : null),
      reasonForAdmission:
        primaryEpisode.reasonForAdmission ??
        (primaryEpisode.id === activeArchive.episodeId
          ? (existingPatientSnapshot.reasonForAdmission ?? null)
          : null),
      reasonForDischarge: primaryEpisode.reasonForDischarge,
      assignedCounsellor: primaryEpisode.assignedCounsellor,
      assignedRoomBedNo: primaryEpisode.assignedRoomBedNo,
      counsellorFinalRemarks: primaryEpisode.counsellorFinalRemarks,
      doctorFinalRemarks: primaryEpisode.doctorFinalRemarks,
      followUpAppointmentDate: primaryEpisode.followUpAppointmentDate
        ? primaryEpisode.followUpAppointmentDate.toISOString().slice(0, 10)
        : null,
      aftercarePlan: primaryEpisode.aftercarePlan,
      familyHandoverDetails: primaryEpisode.familyHandoverDetails,
      medicationRecords: primaryEpisode.medicationRecords,
      previousTreatmentPeriods: consolidatedPreviousPeriods,
      patientAccountId,
      currentEpisodeId: primaryEpisode.id,
      needsDateReview: false,
      dateReviewNote: null,
    };

    const sqlText = buildDeterministicAdmissionSql(mergedPatientSnapshot);
    const encryptedSql = await compressAndEncryptAdmissionSqlAsync(
      sqlText,
      storageCfg.encryptionKey,
    );

    const replacedAt = new Date();
    const sidecarPayload: ArchiveSidecarPayload = {
      archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
      encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
      archivedAtIso: replacedAt.toISOString(),
      patient: mergedPatientSnapshot,
      episode: {
        id: primaryEpisode.id,
        episodeSequence: primaryEpisode.episodeSequence,
        admissionDate: primaryEpisode.admissionDate.toISOString().slice(0, 10),
        dischargeDate: dischargeDateForKey.toISOString().slice(0, 10),
      },
      episodes: allEpisodes.map((ep) => serializeEpisodeForArchive(ep)),
    };
    const encryptedSidecar = encryptArchiveSidecar(
      sidecarPayload,
      storageCfg.encryptionKey,
    );

    const { archiveKey: newArchiveKey, sidecarKey: newSidecarKey } =
      buildAdmissionArchiveKeys({
        environment: storageCfg.environment,
        dischargeDate: dischargeDateForKey,
        patientName: primaryEpisode.patientName,
        patientId: primaryEpisode.patientId,
        episodeSequence: primaryEpisode.episodeSequence,
        revision: replacedAt.getTime(),
      });

    // 1. Upload & verify NEW archive pair BEFORE touching DB or deleting old object.
    //    If upload fails, keep the previous valid archive keys intact and mark the
    //    archive stale so restoration cannot silently overwrite newer episode history.
    try {
      await lock?.setStage('UPLOADING_ARCHIVE');
      assertOwned?.();
      await retryArchiveOperation(
        () =>
          this.archiveStorage.uploadArchivePair(cfgForArchive, {
            archiveKey: newArchiveKey,
            archiveBuffer: encryptedSql.encryptedBuffer,
            archiveSha256: encryptedSql.encryptedSha256,
            sidecarKey: newSidecarKey,
            sidecarBuffer: encryptedSidecar.encryptedBuffer,
            sidecarSha256: encryptedSidecar.encryptedSha256,
            abortSignal,
          }),
        { maxAttempts: 3, baseDelayMs: 250 },
      );
      assertOwned?.();
    } catch (uploadErr) {
      const uploadMsg =
        uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
      const staleNote = formatSnapshotRebuildFailedMarker(uploadMsg);
      if (!isUploadFirstAtomic) {
        await this.prisma.patientArchiveIndex
          .update({
            where: { id: activeArchive.id },
            data: { errorMessage: staleNote },
          })
          .catch(() => undefined);
      }
      if (typeof this.prisma.admissionArchiveOperation?.create === 'function') {
        await this.prisma.admissionArchiveOperation
          .create({
            data: {
              archiveId: activeArchive.id,
              patientAccountId,
              episodeId: primaryEpisode.id,
              episodeSequence: primaryEpisode.episodeSequence,
              patientId: primaryEpisode.patientId,
              patientName: primaryEpisode.patientName,
              operationType: ArchiveOperationType.RECONCILE,
              status: ArchiveOperationStatus.FAILED,
              stage: 'SNAPSHOT_REBUILD_FAILED',
              initiatedById: actor.id,
              initiatedByEmail: actor.email,
              lastAttemptAt: replacedAt,
              retryCount: 1,
              maxAttempts: 5,
              b2UploadStatus: 'FAILED',
              b2DeleteStatus: 'SKIPPED_SAFETY',
              dbStatus: 'PREVIOUS_ARCHIVE_PRESERVED',
              orphanedB2Keys: [newArchiveKey, newSidecarKey],
              failureReason: staleNote,
              metadataJson: {
                archiveBucket: cfgForArchive.bucket,
              },
            },
          })
          .catch(() => undefined);
      }
      throw uploadErr;
    }

    // 2. Atomically commit DB changes:
    //    - For upload-first mutations (create / update / delete on archived patients),
    //      commit episode mutation + promote primary + resequence + repoint index
    //      inside ONE transaction so DB and B2 never diverge on failure.
    let deletedTransactionsCount = 0;
    const promotedEpisodeId =
      primaryEpisode.id !== activeArchive.episodeId ? primaryEpisode.id : null;
    try {
      if (isUploadFirstAtomic && typeof this.prisma.$transaction === 'function') {
        await this.prisma.$transaction(async (tx) => {
          if (options?.commitMutationInTx) {
            await options.commitMutationInTx(tx);
          }
          // Avoid @unique(episode_id) P2002 when promoting an earlier episode that
          // still has a superseded RESTORED/FAILED index row.
          if (
            primaryEpisode.id !== activeArchive.episodeId &&
            typeof tx.patientArchiveIndex?.findFirst === 'function'
          ) {
            const conflictingIndex = await tx.patientArchiveIndex.findFirst({
              where: {
                episodeId: primaryEpisode.id,
                id: { not: activeArchive.id },
              },
              select: { id: true, archiveStatus: true },
            });
            if (conflictingIndex) {
              if (
                conflictingIndex.archiveStatus ===
                  AdmissionArchiveStatus.ARCHIVED ||
                conflictingIndex.archiveStatus ===
                  AdmissionArchiveStatus.ARCHIVING ||
                conflictingIndex.archiveStatus ===
                  AdmissionArchiveStatus.RESTORE_PENDING
              ) {
                throw new ConflictException(
                  `Cannot promote episode "${primaryEpisode.id}" because another active archive record (${conflictingIndex.id}) already references it.`,
                );
              }
              if (typeof tx.patientArchiveIndex.delete === 'function') {
                await tx.patientArchiveIndex.delete({
                  where: { id: conflictingIndex.id },
                });
              }
            }
          }
          await tx.patientArchiveIndex.update({
            where: { id: activeArchive.id },
            data: {
              episodeId: primaryEpisode.id,
              archiveKey: newArchiveKey,
              sidecarKey: newSidecarKey,
              archiveChecksumSha256: encryptedSql.encryptedSha256,
              sidecarChecksumSha256: encryptedSidecar.encryptedSha256,
              admissionDate: primaryEpisode.admissionDate,
              dischargeDate: dischargeDateForKey,
              archivedAt: replacedAt,
              errorMessage: null,
            },
          });
          if (deleteEpisodeId) {
            if (options?.deleteCascadeInTx) {
              deletedTransactionsCount = await options.deleteCascadeInTx(tx);
            } else if (typeof tx.patientFinancialTransaction?.deleteMany === 'function') {
              const delTx = await tx.patientFinancialTransaction.deleteMany({
                where: { episodeId: deleteEpisodeId },
              });
              deletedTransactionsCount = delTx.count;
            }
            await tx.admissionEpisode.delete({
              where: { id: deleteEpisodeId },
            });
          }
          await tx.admissionEpisode.updateMany({
            where: { patientAccountId, id: { not: primaryEpisode.id } },
            data: { isHistorical: true, isCurrentActive: false },
          });
          await tx.admissionEpisode.update({
            where: { id: primaryEpisode.id },
            data: { isHistorical: false, isCurrentActive: false },
          });
          await resequencePatientEpisodes(tx, patientAccountId);
          if (!deleteEpisodeId) {
            await relinkPatientTransactionsToEpisodes(tx, patientAccountId);
          }
          if (typeof tx.patientFinanceProfile?.update === 'function') {
            await tx.patientFinanceProfile.update({
              where: { id: patientAccountId },
              data: {
                admissionDate: primaryEpisode.admissionDate,
                dischargeDate: primaryEpisode.dischargeDate,
                admissionStatus: primaryEpisode.admissionStatus,
                assignedRoomBedNo: primaryEpisode.assignedRoomBedNo,
              },
            });
          }
        });
      } else {
        await this.prisma.patientArchiveIndex.update({
          where: { id: activeArchive.id },
          data: {
            episodeId: primaryEpisode.id,
            archiveKey: newArchiveKey,
            sidecarKey: newSidecarKey,
            archiveChecksumSha256: encryptedSql.encryptedSha256,
            sidecarChecksumSha256: encryptedSidecar.encryptedSha256,
            admissionDate: primaryEpisode.admissionDate,
            dischargeDate: dischargeDateForKey,
            archivedAt: replacedAt,
            errorMessage: null,
          },
        });
      }
    } catch (dbErr) {
      // DB commit failed after uploading new B2 objects: attempt immediate verified
      // cleanup of the newly uploaded objects, and durably record any leftovers.
      let orphanKeys = [newArchiveKey, newSidecarKey];
      if (typeof this.archiveStorage.deleteArchivePair === 'function') {
        try {
          const cleanupRes = await this.archiveStorage.deleteArchivePair(
            cfgForArchive,
            { archiveKey: newArchiveKey, sidecarKey: newSidecarKey },
          );
          orphanKeys = (cleanupRes?.failedKeys ?? []).map((f) => f.key);
        } catch {
          orphanKeys = [newArchiveKey, newSidecarKey];
        }
      }
      if (
        orphanKeys.length > 0 &&
        typeof this.prisma.admissionArchiveOperation?.create === 'function'
      ) {
        const dbErrMsg = dbErr instanceof Error ? dbErr.message : String(dbErr);
        await this.prisma.admissionArchiveOperation
          .create({
            data: {
              archiveId: activeArchive.id,
              patientAccountId,
              episodeId: primaryEpisode.id,
              patientId: primaryEpisode.patientId,
              patientName: primaryEpisode.patientName,
              operationType: ArchiveOperationType.B2_CLEANUP,
              status: ArchiveOperationStatus.CLEANUP_PENDING,
              stage: 'B2_CLEANUP_PENDING',
              initiatedById: actor.id,
              initiatedByEmail: actor.email,
              lastAttemptAt: replacedAt,
              retryCount: 1,
              maxAttempts: 5,
              b2UploadStatus: 'VERIFIED',
              b2DeleteStatus: 'PENDING',
              dbStatus: 'PREVIOUS_ARCHIVE_PRESERVED',
              orphanedB2Keys: orphanKeys,
              failureReason:
                `Archive rebuild DB commit failed; cleanup pending for uploaded objects: ${dbErrMsg}`.slice(
                  0,
                  500,
                ),
              metadataJson: {
                archiveBucket: cfgForArchive.bucket,
              },
            },
          })
          .catch(() => undefined);
      }
      throw dbErr;
    }

    // 3. Delete OLD archive object pair from B2 storage with retry.
    await lock?.setStage('CLEANUP');
    let oldKeysDeleted = true;
    let remainingFailed: Array<{ key: string; error: string }> = [];
    const keysToDelete = {
      archiveKey: oldArchiveKey !== newArchiveKey ? oldArchiveKey : null,
      sidecarKey:
        oldSidecarKey && oldSidecarKey !== newSidecarKey ? oldSidecarKey : null,
    };

    if (
      (keysToDelete.archiveKey || keysToDelete.sidecarKey) &&
      typeof this.archiveStorage.deleteArchivePair === 'function'
    ) {
      let pendingArchiveKey = keysToDelete.archiveKey;
      let pendingSidecarKey = keysToDelete.sidecarKey;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (!pendingArchiveKey && !pendingSidecarKey) break;
        const delRes = await this.archiveStorage.deleteArchivePair(
          cfgForArchive,
          { archiveKey: pendingArchiveKey, sidecarKey: pendingSidecarKey },
        );
        remainingFailed = delRes?.failedKeys ?? [];
        if (remainingFailed.length === 0) break;
        const failedSet = new Set(remainingFailed.map((f) => f.key));
        pendingArchiveKey =
          pendingArchiveKey && failedSet.has(pendingArchiveKey)
            ? pendingArchiveKey
            : null;
        pendingSidecarKey =
          pendingSidecarKey && failedSet.has(pendingSidecarKey)
            ? pendingSidecarKey
            : null;
        if (attempt < 3) {
          await new Promise<void>((resolve) =>
            setTimeout(resolve, 250 * attempt),
          );
        }
      }
      oldKeysDeleted = remainingFailed.length === 0;
      if (!oldKeysDeleted) {
        this.logger.warn(
          `Old B2 archive deletion failed after retries for archiveId=${activeArchive.id}; recorded orphanedB2Keys for durable cleanup.`,
        );
        if (typeof this.prisma.admissionArchiveOperation?.create === 'function') {
          await this.prisma.admissionArchiveOperation
            .create({
              data: {
                archiveId: activeArchive.id,
                patientAccountId,
                episodeId: primaryEpisode.id,
                episodeSequence: primaryEpisode.episodeSequence,
                patientId: primaryEpisode.patientId,
                patientName: primaryEpisode.patientName,
                operationType: ArchiveOperationType.B2_CLEANUP,
                status: ArchiveOperationStatus.CLEANUP_PENDING,
                stage: 'OLD_ARCHIVE_ORPHAN_CLEANUP_PENDING',
                initiatedById: actor.id,
                initiatedByEmail: actor.email,
                lastAttemptAt: new Date(),
                retryCount: 1,
                maxAttempts: 5,
                b2UploadStatus: 'VERIFIED',
                b2DeleteStatus: 'PENDING',
                dbStatus: 'INDEX_UPDATED',
                orphanedB2Keys: remainingFailed.map((f) => f.key),
                failureReason: remainingFailed
                  .map((f) => f.error)
                  .join('; ')
                  .slice(0, 500),
                metadataJson: {
                  archiveBucket: cfgForArchive.bucket,
                },
              },
            })
            .catch(() => undefined);
        }
      }
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_ARCHIVE_REPLACED',
      resourceType: 'PATIENT_ADMISSION_ARCHIVE',
      resourceId: activeArchive.id,
      metadata: {
        patientId: primaryEpisode.patientId,
        oldArchiveKey,
        oldSidecarKey,
        newArchiveKey,
        newSidecarKey,
        episodeCount: allEpisodes.length,
        oldKeysDeleted,
        failedOldKeys: remainingFailed.map((f) => f.key),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      remainingEpisodesCount: allEpisodes.length,
      deletedTransactionsCount,
      promotedEpisodeId,
      oldKeysDeleted,
      failedOldKeys: remainingFailed.map((f) => f.key),
    };
  }
}
