import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  ArchiveOperationType,
  EmailDeliveryStatus,
  JobQueueStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import {
  ARCHIVE_ENCRYPTION_KEY_ID,
  ARCHIVE_FORMAT_VERSION,
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  decryptArchiveSidecar,
  encryptArchiveSidecar,
  type ArchiveSidecarPayload,
} from '../../infrastructure/backup/admission-archive-crypto.util.js';
import {
  AdmissionArchiveStorageService,
  buildAdmissionArchiveKeys,
} from '../../infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { AdmissionArchiveLockService } from './admission-archive-lock.service.js';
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
  formatEpisodeOverlapMessage,
  normalizeClinicalSnapshot,
  parseDateOnly,
  resequencePatientEpisodes,
  serializeEpisodeForArchive,
  syncPreviousPeriodsToEpisodes,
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

function mapEpisodeView(
  row: EpisodeRowWithRelations,
  context: {
    isPatientArchived: boolean;
    totalPatientEpisodes: number;
  },
): AdmissionEpisodeView {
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
    @Optional()
    private readonly archiveLock?: AdmissionArchiveLockService,
  ) {}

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

    return {
      items: rows.map((row) =>
        mapEpisodeView(row, {
          isPatientArchived: !activeAccountIds.has(row.patientAccountId),
          totalPatientEpisodes: episodeCountByAccount.get(row.patientAccountId) ?? 1,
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

    const [activeRow, totalPatientEpisodes] = await Promise.all([
      this.prisma.patientAdmission.findFirst({
        where: { patientAccountId: row.patientAccountId },
        select: { patientName: true },
      }),
      this.prisma.admissionEpisode.count({
        where: { patientAccountId: row.patientAccountId },
      }),
    ]);

    return mapEpisodeView(row, {
      isPatientArchived: !activeRow,
      totalPatientEpisodes,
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
    const episodes = profile.episodes.map((ep) =>
      mapEpisodeView(ep, {
        isPatientArchived: isArchived,
        totalPatientEpisodes: profile.episodes.length,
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
          select: { patientName: true, currentEpisodeId: true },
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

    const activeAdmission = profile.admissions[0] ?? null;

    const existingEpisodesForOverlap = await this.prisma.admissionEpisode.findMany({
      where: { patientAccountId: profile.id },
      select: {
        id: true,
        episodeSequence: true,
        admissionDate: true,
        dischargeDate: true,
      },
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

    const createdId = await this.prisma.$transaction(async (tx) => {
      const latestEp = await tx.admissionEpisode.findFirst({
        where: { patientAccountId: profile.id },
        orderBy: { episodeSequence: 'desc' },
        select: { episodeSequence: true },
      });

      const created = await tx.admissionEpisode.create({
        data: {
          patientAccountId: profile.id,
          patientId: profile.patientId,
          patientName: profile.patientName,
          admissionDate: admDate,
          dischargeDate: disDate,
          admissionStatus: input.admissionStatus,
          episodeSequence: (latestEp?.episodeSequence ?? 0) + 1,
          isCurrentActive: false,
          isHistorical: true,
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
          followUpAppointmentDate: parseDateOnly(input.followUpAppointmentDate),
          aftercarePlan: input.aftercarePlan ?? null,
          familyHandoverDetails: input.familyHandoverDetails ?? null,
          medicationRecords: input.medicationRecords ?? null,
          ...(normalizedSnapshot
            ? {
                clinicalSnapshotJson:
                  normalizedSnapshot as unknown as Prisma.InputJsonValue,
              }
            : {}),
        },
      });

      await resequencePatientEpisodes(tx, profile.id);

      if (activeAdmission) {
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

      return created.id;
    });

    if (!activeAdmission) {
      await this.replaceArchivedPatientB2Object(profile.id, actor, clientInfo);
    }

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
    const siblingEpisodes = await this.prisma.admissionEpisode.findMany({
      where: { patientAccountId: existing.patientAccountId },
      select: {
        id: true,
        episodeSequence: true,
        admissionDate: true,
        dischargeDate: true,
      },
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

    const datesChanged =
      input.admissionDate !== undefined || input.dischargeDate !== undefined;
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

    await this.prisma.$transaction(async (tx) => {
      await tx.admissionEpisode.update({
        where: { id: existing.id },
        data: {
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
        },
      });

      if (input.admissionDate !== undefined || input.dischargeDate !== undefined) {
        await resequencePatientEpisodes(tx, existing.patientAccountId);
      }

      const activeAdmission = await tx.patientAdmission.findFirst({
        where: { patientAccountId: existing.patientAccountId },
        select: { patientName: true, currentEpisodeId: true, guardianEmail: true },
      });

      if (activeAdmission) {
        if (activeAdmission.currentEpisodeId === existing.id) {
          const snapshotPatch =
            extractPatientAdmissionPatchFromSnapshot(normalizedSnapshot);
          const didGuardianEmailChange =
            Object.prototype.hasOwnProperty.call(snapshotPatch, 'guardianEmail') &&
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

    if (
      typeof this.prisma.patientAdmission?.findFirst === 'function'
    ) {
      const hasActive = await this.prisma.patientAdmission.findFirst({
        where: { patientAccountId: existing.patientAccountId },
        select: { patientName: true },
      });
      if (!hasActive) {
        await this.replaceArchivedPatientB2Object(
          existing.patientAccountId,
          actor,
          clientInfo,
        );
      }
    }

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

    const activeAdmission =
      typeof this.prisma.patientAdmission?.findFirst === 'function'
        ? await this.prisma.patientAdmission.findFirst({
            where: { patientAccountId: existing.patientAccountId },
            select: { patientName: true, currentEpisodeId: true },
          })
        : null;

    if (activeAdmission && activeAdmission.currentEpisodeId === existing.id) {
      throw new ConflictException(
        'Cannot delete the current admission episode. Edit or archive the current admission dossier instead.',
      );
    }

    const lockedArchiveStatuses = new Set<string>([
      AdmissionArchiveStatus.ARCHIVING,
      AdmissionArchiveStatus.ARCHIVED,
      AdmissionArchiveStatus.RESTORE_PENDING,
    ]);
    if (
      existing.archiveRecord &&
      lockedArchiveStatuses.has(existing.archiveRecord.archiveStatus)
    ) {
      throw new ConflictException(
        `Cannot delete Episode #${existing.episodeSequence} because it is linked to an active Backblaze B2 archive (${existing.archiveRecord.archiveStatus}).`,
      );
    }

    const siblingCount = await this.prisma.admissionEpisode.count({
      where: {
        patientAccountId: existing.patientAccountId,
        id: { not: existing.id },
      },
    });
    if (siblingCount === 0) {
      throw new ConflictException(
        `Cannot delete the only remaining episode for "${existing.patientName}".`,
      );
    }

    const remainingEpisodesCount = await this.prisma.$transaction(async (tx) => {
      await tx.admissionEpisode.delete({
        where: { id: existing.id },
      });

      await resequencePatientEpisodes(tx, existing.patientAccountId);

      const remaining = await tx.admissionEpisode.findMany({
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

      if (activeAdmission) {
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

      return remaining.length;
    });

    if (!activeAdmission) {
      await this.replaceArchivedPatientB2Object(
        existing.patientAccountId,
        actor,
        clientInfo,
      );
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_EPISODE_DELETED',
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
        remainingEpisodesCount,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      deleted: true,
      id: existing.id,
      patientId: existing.patientId,
      patientName: existing.patientName,
      deletedEpisodeSequence: existing.episodeSequence,
      remainingEpisodesCount,
    };
  }

  async syncPatientEpisodes(
    patientId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<EpisodeSyncSummaryResponse> {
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
  }

  async syncAllEpisodes(
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<EpisodeSyncSummaryResponse> {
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
            storageCfg.encryptionKey,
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
  ): Promise<void> {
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

  private async replaceArchivedPatientB2ObjectUnlocked(
    patientAccountId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
    abortSignal?: AbortSignal,
    assertOwned?: () => void,
  ): Promise<void> {
    if (
      typeof this.prisma.patientArchiveIndex?.findFirst !== 'function' ||
      typeof this.archiveStorage?.uploadArchivePair !== 'function'
    ) {
      return;
    }

    const activeArchive = await this.prisma.patientArchiveIndex.findFirst({
      where: {
        patientAccountId,
        archiveStatus: AdmissionArchiveStatus.ARCHIVED,
      },
      orderBy: [{ dischargeDate: 'desc' }, { archivedAt: 'desc' }],
    });
    if (!activeArchive) {
      return;
    }

    let storageCfg: ReturnType<AdmissionArchiveStorageService['loadConfig']>;
    try {
      storageCfg = this.archiveStorage.loadConfig();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const staleNote = formatSnapshotRebuildFailedMarker(
        `Archive storage config unavailable: ${msg}`,
      );
      await this.prisma.patientArchiveIndex
        .update({
          where: { id: activeArchive.id },
          data: { errorMessage: staleNote },
        })
        .catch(() => undefined);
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
              dbStatus: 'EPISODE_UPDATED_ARCHIVE_STALE',
              failureReason: staleNote,
              metadataJson: {
                archiveBucket: activeArchive.archiveBucket,
              },
            },
          })
          .catch(() => undefined);
      }
      this.logger.warn(
        `B2 archive replacement failed (missing config); flagged stale archiveId=${activeArchive.id}: ${msg}`,
      );
      return;
    }

    const cfgForArchive = { ...storageCfg, bucket: activeArchive.archiveBucket };
    const oldArchiveKey = activeArchive.archiveKey;
    const oldSidecarKey = activeArchive.sidecarKey;

    const allEpisodes = await this.prisma.admissionEpisode.findMany({
      where: { patientAccountId },
      orderBy: [{ episodeSequence: 'asc' }, { admissionDate: 'asc' }],
    });
    if (allEpisodes.length === 0) {
      return;
    }

    // Always promote the latest chronological episode as primary so View Dossier
    // and subsequent readmissions reflect the newest treatment episode.
    const latestEpisode = allEpisodes[allEpisodes.length - 1];
    if (
      latestEpisode.isHistorical &&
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
      for (const ep of allEpisodes) {
        ep.isHistorical = ep.id !== latestEpisode.id;
        ep.isCurrentActive = false;
      }
    }
    const primaryEpisode = latestEpisode;

    let existingPatientSnapshot: Record<string, unknown> = {};
    if (oldSidecarKey) {
      try {
        const encryptedSidecar = await this.archiveStorage.downloadArchiveObject(
          cfgForArchive,
          oldSidecarKey,
        );
        const decoded = decryptArchiveSidecar(
          encryptedSidecar,
          storageCfg.encryptionKey,
          activeArchive.sidecarChecksumSha256,
        );
        existingPatientSnapshot = { ...(decoded.patient ?? {}) };
      } catch (err) {
        this.logger.warn(
          `Could not read existing sidecar archiveId=${activeArchive.id} before archive replacement; reconstructing from DB episodes: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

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
    const mergedPatientSnapshot: Record<string, unknown> = {
      ...existingPatientSnapshot,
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
    const encryptedSql = compressAndEncryptAdmissionSql(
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
      await this.prisma.patientArchiveIndex
        .update({
          where: { id: activeArchive.id },
          data: { errorMessage: staleNote },
        })
        .catch(() => undefined);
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

    // 2. Atomically repoint patient_archive_index to the NEW object keys.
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

    // 3. Delete OLD archive object pair from B2 storage with retry.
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
  }
}
