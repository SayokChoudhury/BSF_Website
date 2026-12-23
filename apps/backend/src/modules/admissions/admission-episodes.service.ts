import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AdmissionArchiveStatus, Prisma } from '../../generated/prisma/client.js';
import { decryptArchiveSidecar } from '../../infrastructure/backup/admission-archive-crypto.util.js';
import { AdmissionArchiveStorageService } from '../../infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import {
  buildPreviousTreatmentPeriodsFromEpisodes,
  computeInclusiveDays,
  extractEpisodeFieldsFromPatientRecord,
  normalizeClinicalSnapshot,
  parseDateOnly,
  resequencePatientEpisodes,
  syncPreviousPeriodsToEpisodes,
} from './admission-episodes.util.js';
import type {
  AdmissionEpisodeView,
  CreateEpisodeInput,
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
              { reasonForDischarge: { contains: search, mode: 'insensitive' } },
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

    const mergedSnapshot =
      input.clinicalSnapshotJson !== undefined
        ? input.clinicalSnapshotJson === null
          ? Prisma.DbNull
          : (normalizeClinicalSnapshot(input.clinicalSnapshotJson) as unknown as Prisma.InputJsonValue)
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
        select: { patientName: true, currentEpisodeId: true },
      });

      if (activeAdmission) {
        if (activeAdmission.currentEpisodeId === existing.id) {
          await tx.patientAdmission.update({
            where: { patientName: activeAdmission.patientName },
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
            },
          });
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
      for (const archive of profile.archives) {
        if (
          archive.archiveStatus !== AdmissionArchiveStatus.ARCHIVED &&
          archive.archiveStatus !== AdmissionArchiveStatus.RESTORED
        ) {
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
}
