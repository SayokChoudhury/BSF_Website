import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { buildDateRangeFilter } from '../../common/utils/date-range.util.js';
import type { PatientAdmission } from '../../generated/prisma/client.js';
import {
  AdmissionArchiveStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import { validateAndOptimizeImageToWebp } from '../../infrastructure/media/image-optimization.util.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ObjectStorageService } from '../../infrastructure/storage/object-storage.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { computeFinanceSummary } from '../finance/finance-summary.util.js';
import { loadStatementBrandingData } from '../finance/statement-queue.util.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { type UploadedImageFile } from '../media/media.schemas.js';
import { AdmissionArchiveLockService } from './admission-archive-lock.service.js';
import {
  extractEpisodeFieldsFromPatientRecord,
  findOverlappingEpisode,
  findTransactionsOrphanedByEpisodeChange,
  formatEpisodeOverlapMessage,
  relinkPatientTransactionsToEpisodes,
  resequencePatientEpisodes,
  syncPreviousPeriodsToEpisodes,
} from './admission-episodes.util.js';
import {
  formatPatientId,
  hashPatientId,
  parsePatientIdYearSeq,
  pickNextAvailablePatientSequence,
} from './patient-id.util.js';
import {
  buildAdmissionDocxDocument,
  buildAdmissionTextDocument,
  type AdmissionDocxWatermark,
} from './admission-export.util.js';
import {
  normalizePatientNameForDisplay,
  normalizePatientNameKey,
} from './patient-name.util.js';
import {
  normalizePreviousTreatmentPeriods,
  type AdmissionExportQuery,
  type AdmissionSuggestionsQuery,
  type AdmissionSuggestionView,
  type CreateAdmissionInput,
  type ListAdmissionsQuery,
  type PatientAdmissionDetailView,
  type PatientAdmissionListItemView,
  type UpdateAdmissionInput,
  type UpdateGuardianEmailPreferencesInput,
  type VerifyGuardianEmailInput,
} from './dto/admissions.dto.js';

const MAX_ID_RETRIES = 5;
const MAX_PATIENT_PHOTO_DIMENSION_PX = 640;

function toDateOnly(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function parseDateOnlyInput(
  value: string | null | undefined,
): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

function isUniqueConstraintError(error: unknown): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    return true;
  }
  if (error && typeof error === 'object') {
    const rec = error as {
      code?: unknown;
      meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
      message?: unknown;
    };
    if (rec.code === '23505') return true;
    if (rec.meta?.driverAdapterError?.cause?.originalCode === '23505') {
      return true;
    }
    if (
      typeof rec.message === 'string' &&
      /already belongs to existing patient finance profile|permanently retired/i.test(
        rec.message,
      )
    ) {
      return true;
    }
  }
  return false;
}

function sanitizeFilenamePart(
  raw: string,
  fallback: string,
  maxLen = 80,
): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|;\r\n]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

function buildProtectedPatientPhotoUrl(
  patientName: string,
  versionStamp?: Date | number | string | null,
): string {
  const base = `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/photo`;
  if (versionStamp instanceof Date) {
    return `${base}?v=${String(versionStamp.getTime())}`;
  }
  if (typeof versionStamp === 'number' || typeof versionStamp === 'string') {
    return `${base}?v=${encodeURIComponent(String(versionStamp))}`;
  }
  return base;
}

function resolveDisplayedPatientPhotoUrl(row: {
  patientName: string;
  patientPhotoKey?: string | null;
  patientPhotoUrl: string | null;
  updatedAt?: Date;
}): string | null {
  if (!row.patientPhotoUrl && !row.patientPhotoKey) {
    return null;
  }
  if (row.patientPhotoUrl?.startsWith('/api/v1/admin/admissions/')) {
    const vMatch = /[?&]v=([^&#]+)/.exec(row.patientPhotoUrl);
    if (vMatch?.[1]) {
      return buildProtectedPatientPhotoUrl(
        row.patientName,
        decodeURIComponent(vMatch[1]),
      );
    }
  }
  return buildProtectedPatientPhotoUrl(
    row.patientName,
    row.updatedAt ?? Date.now(),
  );
}

function mapDetail(row: PatientAdmission): PatientAdmissionDetailView {
  return {
    patientName: row.patientName,
    patientId: row.patientId,
    fatherName: row.fatherName,
    age: row.age,
    gender: row.gender,
    dateOfBirth: toDateOnly(row.dateOfBirth),
    patientMobileNumber: row.patientMobileNumber,
    fullAddress: row.fullAddress,
    occupation: row.occupation,
    maritalStatus: row.maritalStatus,
    guardianName: row.guardianName,
    guardianPhoneNumber: row.guardianPhoneNumber,
    guardianEmail: row.guardianEmail,
    guardianEmailVerified: row.guardianEmailVerified,
    guardianEmailVerifiedAt: row.guardianEmailVerifiedAt?.toISOString() ?? null,
    guardianEmailVerificationNote: row.guardianEmailVerificationNote,
    statementEmailExcluded: row.statementEmailExcluded,
    statementEmailExclusionReason: row.statementEmailExclusionReason,
    lastSettledCutoffAt: row.lastSettledCutoffAt?.toISOString() ?? null,
    needsDateReview: row.needsDateReview ?? false,
    dateReviewNote: row.dateReviewNote ?? null,
    patientPhotoUrl: resolveDisplayedPatientPhotoUrl(row),
    admissionDate: row.admissionDate.toISOString().slice(0, 10),
    admissionTime: row.admissionTime,
    referredBy: row.referredBy,
    admissionType: row.admissionType,
    admissionStatus: row.admissionStatus,
    mainAddiction: row.mainAddiction,
    durationOfAddiction: row.durationOfAddiction,
    previousRehabHistory: row.previousRehabHistory,
    reasonForAdmission: row.reasonForAdmission,
    assignedCounsellor: row.assignedCounsellor,
    assignedRoomBedNo: row.assignedRoomBedNo,
    alcoholConsumptionHistory: row.alcoholConsumptionHistory,
    drugConsumptionHistory: row.drugConsumptionHistory,
    substanceType: row.substanceType,
    dailyConsumptionQuantity: row.dailyConsumptionQuantity,
    consumptionFrequency: row.consumptionFrequency,
    ageAtFirstUse: row.ageAtFirstUse,
    lastConsumptionDate: toDateOnly(row.lastConsumptionDate),
    withdrawalSymptoms: row.withdrawalSymptoms,
    previousRelapseHistory: row.previousRelapseHistory,
    familyAddictionHistory: row.familyAddictionHistory,
    previousMedicalIllness: row.previousMedicalIllness,
    currentMedicalProblems: row.currentMedicalProblems,
    previousSurgery: row.previousSurgery,
    currentMedications: row.currentMedications,
    allergies: row.allergies,
    psychiatricHistory: row.psychiatricHistory,
    sleepPattern: row.sleepPattern,
    appetite: row.appetite,
    mentalHealthAssessment: row.mentalHealthAssessment,
    doctorObservations: row.doctorObservations,
    emergencyMedicalNotes: row.emergencyMedicalNotes,
    initialAssessmentDate: toDateOnly(row.initialAssessmentDate),
    individualCounsellingSessions: row.individualCounsellingSessions,
    familyCounsellingSessions: row.familyCounsellingSessions,
    psychiatristConsultation: row.psychiatristConsultation,
    generalPhysicianConsultation: row.generalPhysicianConsultation,
    dailyProgressReport: row.dailyProgressReport,
    behaviouralObservations: row.behaviouralObservations,
    treatmentPlan: row.treatmentPlan,
    medicationRecords: row.medicationRecords,
    recoveryProgress: row.recoveryProgress,
    dischargeDate: toDateOnly(row.dischargeDate),
    totalTreatmentDays: row.totalTreatmentDays,
    reasonForDischarge: row.reasonForDischarge,
    counsellorFinalRemarks: row.counsellorFinalRemarks,
    doctorFinalRemarks: row.doctorFinalRemarks,
    followUpAppointmentDate: toDateOnly(row.followUpAppointmentDate),
    aftercarePlan: row.aftercarePlan,
    familyHandoverDetails: row.familyHandoverDetails,
    previousTreatmentPeriods: normalizePreviousTreatmentPeriods(
      row.previousTreatmentPeriods,
    ),
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function buildAdmissionDataPayload(
  input: Partial<
    Omit<
      CreateAdmissionInput,
      'patientName' | 'patientId' | 'admissionDate' | 'admissionStatus'
    >
  >,
): Omit<
  Prisma.PatientAdmissionUncheckedCreateInput,
  'patientName' | 'patientId' | 'admissionDate' | 'admissionStatus' | 'createdById' | 'updatedById'
> {
  return {
    ...(input.fatherName !== undefined ? { fatherName: input.fatherName } : {}),
    ...(input.age !== undefined ? { age: input.age } : {}),
    ...(input.gender !== undefined ? { gender: input.gender } : {}),
    ...(input.dateOfBirth !== undefined
      ? { dateOfBirth: parseDateOnlyInput(input.dateOfBirth) }
      : {}),
    ...(input.patientMobileNumber !== undefined
      ? { patientMobileNumber: input.patientMobileNumber }
      : {}),
    ...(input.fullAddress !== undefined ? { fullAddress: input.fullAddress } : {}),
    ...(input.occupation !== undefined ? { occupation: input.occupation } : {}),
    ...(input.maritalStatus !== undefined ? { maritalStatus: input.maritalStatus } : {}),
    ...(input.guardianName !== undefined ? { guardianName: input.guardianName } : {}),
    ...(input.guardianPhoneNumber !== undefined
      ? { guardianPhoneNumber: input.guardianPhoneNumber }
      : {}),
    ...(input.guardianEmail !== undefined
      ? { guardianEmail: input.guardianEmail }
      : {}),
    ...(input.admissionTime !== undefined ? { admissionTime: input.admissionTime } : {}),
    ...(input.referredBy !== undefined ? { referredBy: input.referredBy } : {}),
    ...(input.admissionType !== undefined ? { admissionType: input.admissionType } : {}),
    ...(input.mainAddiction !== undefined ? { mainAddiction: input.mainAddiction } : {}),
    ...(input.durationOfAddiction !== undefined
      ? { durationOfAddiction: input.durationOfAddiction }
      : {}),
    ...(input.previousRehabHistory !== undefined
      ? { previousRehabHistory: input.previousRehabHistory }
      : {}),
    ...(input.reasonForAdmission !== undefined
      ? { reasonForAdmission: input.reasonForAdmission }
      : {}),
    ...(input.assignedCounsellor !== undefined
      ? { assignedCounsellor: input.assignedCounsellor }
      : {}),
    ...(input.assignedRoomBedNo !== undefined
      ? { assignedRoomBedNo: input.assignedRoomBedNo }
      : {}),
    ...(input.alcoholConsumptionHistory !== undefined
      ? { alcoholConsumptionHistory: input.alcoholConsumptionHistory }
      : {}),
    ...(input.drugConsumptionHistory !== undefined
      ? { drugConsumptionHistory: input.drugConsumptionHistory }
      : {}),
    ...(input.substanceType !== undefined ? { substanceType: input.substanceType } : {}),
    ...(input.dailyConsumptionQuantity !== undefined
      ? { dailyConsumptionQuantity: input.dailyConsumptionQuantity }
      : {}),
    ...(input.consumptionFrequency !== undefined
      ? { consumptionFrequency: input.consumptionFrequency }
      : {}),
    ...(input.ageAtFirstUse !== undefined ? { ageAtFirstUse: input.ageAtFirstUse } : {}),
    ...(input.lastConsumptionDate !== undefined
      ? { lastConsumptionDate: parseDateOnlyInput(input.lastConsumptionDate) }
      : {}),
    ...(input.withdrawalSymptoms !== undefined
      ? { withdrawalSymptoms: input.withdrawalSymptoms }
      : {}),
    ...(input.previousRelapseHistory !== undefined
      ? { previousRelapseHistory: input.previousRelapseHistory }
      : {}),
    ...(input.familyAddictionHistory !== undefined
      ? { familyAddictionHistory: input.familyAddictionHistory }
      : {}),
    ...(input.previousMedicalIllness !== undefined
      ? { previousMedicalIllness: input.previousMedicalIllness }
      : {}),
    ...(input.currentMedicalProblems !== undefined
      ? { currentMedicalProblems: input.currentMedicalProblems }
      : {}),
    ...(input.previousSurgery !== undefined
      ? { previousSurgery: input.previousSurgery }
      : {}),
    ...(input.currentMedications !== undefined
      ? { currentMedications: input.currentMedications }
      : {}),
    ...(input.allergies !== undefined ? { allergies: input.allergies } : {}),
    ...(input.psychiatricHistory !== undefined
      ? { psychiatricHistory: input.psychiatricHistory }
      : {}),
    ...(input.sleepPattern !== undefined ? { sleepPattern: input.sleepPattern } : {}),
    ...(input.appetite !== undefined ? { appetite: input.appetite } : {}),
    ...(input.mentalHealthAssessment !== undefined
      ? { mentalHealthAssessment: input.mentalHealthAssessment }
      : {}),
    ...(input.doctorObservations !== undefined
      ? { doctorObservations: input.doctorObservations }
      : {}),
    ...(input.emergencyMedicalNotes !== undefined
      ? { emergencyMedicalNotes: input.emergencyMedicalNotes }
      : {}),
    ...(input.initialAssessmentDate !== undefined
      ? { initialAssessmentDate: parseDateOnlyInput(input.initialAssessmentDate) }
      : {}),
    ...(input.individualCounsellingSessions !== undefined
      ? { individualCounsellingSessions: input.individualCounsellingSessions }
      : {}),
    ...(input.familyCounsellingSessions !== undefined
      ? { familyCounsellingSessions: input.familyCounsellingSessions }
      : {}),
    ...(input.psychiatristConsultation !== undefined
      ? { psychiatristConsultation: input.psychiatristConsultation }
      : {}),
    ...(input.generalPhysicianConsultation !== undefined
      ? { generalPhysicianConsultation: input.generalPhysicianConsultation }
      : {}),
    ...(input.dailyProgressReport !== undefined
      ? { dailyProgressReport: input.dailyProgressReport }
      : {}),
    ...(input.behaviouralObservations !== undefined
      ? { behaviouralObservations: input.behaviouralObservations }
      : {}),
    ...(input.treatmentPlan !== undefined ? { treatmentPlan: input.treatmentPlan } : {}),
    ...(input.medicationRecords !== undefined
      ? { medicationRecords: input.medicationRecords }
      : {}),
    ...(input.recoveryProgress !== undefined
      ? { recoveryProgress: input.recoveryProgress }
      : {}),
    ...(input.dischargeDate !== undefined
      ? { dischargeDate: parseDateOnlyInput(input.dischargeDate) }
      : {}),
    ...(input.totalTreatmentDays !== undefined
      ? { totalTreatmentDays: input.totalTreatmentDays }
      : {}),
    ...(input.reasonForDischarge !== undefined
      ? { reasonForDischarge: input.reasonForDischarge }
      : {}),
    ...(input.counsellorFinalRemarks !== undefined
      ? { counsellorFinalRemarks: input.counsellorFinalRemarks }
      : {}),
    ...(input.doctorFinalRemarks !== undefined
      ? { doctorFinalRemarks: input.doctorFinalRemarks }
      : {}),
    ...(input.followUpAppointmentDate !== undefined
      ? { followUpAppointmentDate: parseDateOnlyInput(input.followUpAppointmentDate) }
      : {}),
    ...(input.aftercarePlan !== undefined ? { aftercarePlan: input.aftercarePlan } : {}),
    ...(input.familyHandoverDetails !== undefined
      ? { familyHandoverDetails: input.familyHandoverDetails }
      : {}),
    ...(input.previousTreatmentPeriods !== undefined
      ? {
          previousTreatmentPeriods:
            input.previousTreatmentPeriods === null
              ? Prisma.DbNull
              : (input.previousTreatmentPeriods as unknown as Prisma.InputJsonValue),
        }
      : {}),
  };
}

/**
 * Manages internal Step 42B patient admission intake, database search/autocomplete,
 * 6-section updates, and .txt / .docx / .csv export.
 */
@Injectable()
export class AdmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorageService,
    private readonly auditLogs: AuditLogsService,
    private readonly archiveLock: AdmissionArchiveLockService,
  ) {}

  async listSuggestions(
    query: AdmissionSuggestionsQuery,
  ): Promise<AdmissionSuggestionView[]> {
    const q = query.q.trim();
    const whereClause = q
      ? {
          OR: [
            { patientName: { contains: q, mode: 'insensitive' as const } },
            { patientId: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : undefined;

    if (query.includeArchived) {
      const profiles = await this.prisma.patientFinanceProfile.findMany({
        where: whereClause,
        select: {
          patientName: true,
          patientId: true,
          admissionDate: true,
          admissionStatus: true,
          guardianEmail: true,
          guardianEmailVerified: true,
          statementEmailExcluded: true,
        },
        orderBy: [{ patientName: 'asc' }],
        take: query.limit,
      });

      if (profiles.length === 0) {
        return [];
      }

      const activeRows = await this.prisma.patientAdmission.findMany({
        where: {
          patientId: { in: profiles.map((row) => row.patientId) },
        },
        select: { patientId: true },
      });
      const activeIds = new Set(activeRows.map((row) => row.patientId));

      return profiles.map((row) => ({
        patientName: row.patientName,
        patientId: row.patientId,
        admissionDate: row.admissionDate.toISOString().slice(0, 10),
        admissionStatus: row.admissionStatus,
        guardianEmail: row.guardianEmail,
        guardianEmailVerified: row.guardianEmailVerified,
        statementEmailExcluded: row.statementEmailExcluded,
        isArchived: !activeIds.has(row.patientId),
      }));
    }

    const rows = await this.prisma.patientAdmission.findMany({
      where: whereClause,
      select: {
        patientName: true,
        patientId: true,
        admissionDate: true,
        admissionStatus: true,
        guardianEmail: true,
        guardianEmailVerified: true,
        statementEmailExcluded: true,
      },
      orderBy: [{ patientName: 'asc' }],
      take: query.limit,
    });

    return rows.map((row) => ({
      patientName: row.patientName,
      patientId: row.patientId,
      admissionDate: row.admissionDate.toISOString().slice(0, 10),
      admissionStatus: row.admissionStatus,
      guardianEmail: row.guardianEmail,
      guardianEmailVerified: row.guardianEmailVerified,
      statementEmailExcluded: row.statementEmailExcluded,
      isArchived: false,
    }));
  }

  async getAdmissionStats(): Promise<{
    current: number;
    admitted: number;
    active: number;
    followUp: number;
    discharged: number;
    dischargedActive: number;
    dischargedArchived: number;
    total: number;
  }> {
    const [
      admitted,
      active,
      followUp,
      activeDischargedRows,
      archivedDischargedRows,
    ] = await Promise.all([
      this.prisma.patientAdmission.count({
        where: { admissionStatus: { equals: 'Admitted', mode: 'insensitive' } },
      }),
      this.prisma.patientAdmission.count({
        where: { admissionStatus: { equals: 'Active', mode: 'insensitive' } },
      }),
      this.prisma.patientAdmission.count({
        where: {
          OR: [
            { admissionStatus: { equals: 'Follow-Up', mode: 'insensitive' } },
            { admissionStatus: { equals: 'Follow Up', mode: 'insensitive' } },
          ],
        },
      }),
      this.prisma.patientAdmission.findMany({
        where: {
          admissionStatus: { equals: 'Discharged', mode: 'insensitive' },
        },
        select: { patientId: true },
      }),
      this.prisma.patientArchiveIndex.findMany({
        where: { archiveStatus: AdmissionArchiveStatus.ARCHIVED },
        select: { patientId: true },
        distinct: ['patientId'],
      }),
    ]);

    const activeDischargedIds = new Set(
      activeDischargedRows.map((row) => row.patientId),
    );
    const dischargedActive = activeDischargedRows.length;
    const dischargedArchived = archivedDischargedRows.filter(
      (row) => !activeDischargedIds.has(row.patientId),
    ).length;
    const discharged = dischargedActive + dischargedArchived;
    const current = admitted + active + followUp;

    return {
      current,
      admitted,
      active,
      followUp,
      discharged,
      dischargedActive,
      dischargedArchived,
      total: current + discharged,
    };
  }

  async listAdmissions(query: ListAdmissionsQuery): Promise<{
    items: PatientAdmissionListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const search = query.search?.trim();
    const admissionStatus = query.admissionStatus?.trim();
    const admissionType = query.admissionType?.trim();
    const dateRange = buildDateRangeFilter(
      query.fromDate ?? undefined,
      query.toDate ?? undefined,
    );
    const where: Prisma.PatientAdmissionWhereInput = {
      ...(search
        ? {
            OR: [
              { patientName: { contains: search, mode: 'insensitive' } },
              { patientId: { contains: search, mode: 'insensitive' } },
              { patientMobileNumber: { contains: search, mode: 'insensitive' } },
              { guardianPhoneNumber: { contains: search, mode: 'insensitive' } },
              { guardianName: { contains: search, mode: 'insensitive' } },
              { fatherName: { contains: search, mode: 'insensitive' } },
              { assignedCounsellor: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(admissionStatus
        ? { admissionStatus: { equals: admissionStatus, mode: 'insensitive' } }
        : {}),
      ...(admissionType
        ? { admissionType: { equals: admissionType, mode: 'insensitive' } }
        : {}),
      ...(dateRange ? { admissionDate: dateRange } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.patientAdmission.findMany({
        where,
        select: {
          patientName: true,
          patientId: true,
          fatherName: true,
          age: true,
          gender: true,
          admissionDate: true,
          patientMobileNumber: true,
          guardianName: true,
          guardianPhoneNumber: true,
          guardianEmail: true,
          guardianEmailVerified: true,
          statementEmailExcluded: true,
          patientPhotoKey: true,
          patientPhotoUrl: true,
          admissionType: true,
          admissionStatus: true,
          mainAddiction: true,
          assignedCounsellor: true,
          assignedRoomBedNo: true,
          reasonForAdmission: true,
          needsDateReview: true,
          dateReviewNote: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: [{ admissionDate: 'desc' }, { updatedAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.patientAdmission.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        patientName: row.patientName,
        patientId: row.patientId,
        fatherName: row.fatherName,
        age: row.age,
        gender: row.gender,
        admissionDate: row.admissionDate.toISOString().slice(0, 10),
        patientMobileNumber: row.patientMobileNumber,
        guardianName: row.guardianName,
        guardianPhoneNumber: row.guardianPhoneNumber,
        guardianEmail: row.guardianEmail,
        guardianEmailVerified: row.guardianEmailVerified,
        statementEmailExcluded: row.statementEmailExcluded,
        patientPhotoUrl: resolveDisplayedPatientPhotoUrl(row),
        admissionType: row.admissionType,
        admissionStatus: row.admissionStatus,
        mainAddiction: row.mainAddiction,
        assignedCounsellor: row.assignedCounsellor,
        assignedRoomBedNo: row.assignedRoomBedNo,
        reasonForAdmission: row.reasonForAdmission,
        needsDateReview: row.needsDateReview ?? false,
        dateReviewNote: row.dateReviewNote ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async createAdmission(
    input: CreateAdmissionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    const trimmedPatientName = normalizePatientNameForDisplay(
      input.patientName,
    );
    const manualPatientId = input.patientId?.trim() || null;
    const year = new Date(`${input.admissionDate}T00:00:00.000Z`).getUTCFullYear();
    const commonData = buildAdmissionDataPayload(input);
    const admissionDate = new Date(`${input.admissionDate}T00:00:00.000Z`);
    const dischargeDate = parseDateOnlyInput(input.dischargeDate);

    if (
      input.admissionStatus.trim().toLowerCase() === 'discharged' &&
      !dischargeDate
    ) {
      throw new BadRequestException(
        'Discharge Date is required when Admission Status is marked Discharged.',
      );
    }
    if (dischargeDate && dischargeDate.getTime() < admissionDate.getTime()) {
      throw new BadRequestException(
        'Discharge Date cannot be earlier than Admission Date.',
      );
    }

    const createPeriods = normalizePreviousTreatmentPeriods(
      input.previousTreatmentPeriods,
    );
    if (createPeriods.length > 0) {
      const checkedRanges: Array<{
        episodeSequence?: number;
        admissionDate: string;
        dischargeDate: string | null;
      }> = [];
      for (let idx = 0; idx < createPeriods.length; idx += 1) {
        const p = createPeriods[idx];
        const periodOverlap = findOverlappingEpisode(
          { admissionDate: p.admissionDate, dischargeDate: p.dischargeDate },
          checkedRanges,
        );
        if (periodOverlap) {
          throw new BadRequestException(
            formatEpisodeOverlapMessage(
              trimmedPatientName,
              { admissionDate: p.admissionDate, dischargeDate: p.dischargeDate },
              periodOverlap,
            ),
          );
        }
        checkedRanges.push({
          episodeSequence: idx + 1,
          admissionDate: p.admissionDate,
          dischargeDate: p.dischargeDate,
        });
      }
      const currentOverlap = findOverlappingEpisode(
        {
          admissionDate: input.admissionDate,
          dischargeDate: input.dischargeDate ?? null,
        },
        checkedRanges,
      );
      if (currentOverlap) {
        throw new BadRequestException(
          formatEpisodeOverlapMessage(
            trimmedPatientName,
            {
              admissionDate: input.admissionDate,
              dischargeDate: input.dischargeDate ?? null,
            },
            currentOverlap,
          ),
        );
      }
    }

    await this.assertUniquePatientNameCaseInsensitive(trimmedPatientName);
    if (manualPatientId) {
      await this.assertUniquePatientId(manualPatientId);
    }

    let created: PatientAdmission | null = null;
    for (let attempt = 0; attempt < MAX_ID_RETRIES; attempt++) {
      const resolvedPatientId =
        manualPatientId ??
        (await this.generateNextPatientId(year, attempt));

      try {
        if (typeof this.prisma.$transaction === 'function') {
          created = await this.prisma.$transaction(async (tx) => {
            const row = await tx.patientAdmission.create({
              data: {
                patientName: trimmedPatientName,
                patientId: resolvedPatientId,
                admissionDate,
                admissionStatus: input.admissionStatus,
                ...commonData,
                createdById: actor.id,
                updatedById: actor.id,
              },
            });
            await this.syncAdmissionEpisodeRecords(row, tx);
            return row;
          });
        } else {
          created = await this.prisma.patientAdmission.create({
            data: {
              patientName: trimmedPatientName,
              patientId: resolvedPatientId,
              admissionDate,
              admissionStatus: input.admissionStatus,
              ...commonData,
              createdById: actor.id,
              updatedById: actor.id,
            },
          });
          await this.syncAdmissionEpisodeRecords(created);
        }
        break;
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          const rawTarget =
            err instanceof Prisma.PrismaClientKnownRequestError
              ? err.meta?.target
              : undefined;
          const target = Array.isArray(rawTarget)
            ? rawTarget.join(',')
            : typeof rawTarget === 'string'
              ? rawTarget
              : '';
          if (
            target.includes('patient_name') ||
            target.includes('pkey') ||
            target.includes('name_ci')
          ) {
            throw new ConflictException(
              `A patient admission record for "${trimmedPatientName}" already exists (PATIENT_NAME is unique, case-insensitive). If this is a different person, add a qualifier (e.g. father's name or "(2)").`,
            );
          }
          if (manualPatientId) {
            throw new ConflictException(
              `Patient ID "${manualPatientId}" is already assigned to another patient.`,
            );
          }
          continue;
        }
        throw err;
      }
    }

    if (!created) {
      throw new ConflictException(
        'Could not allocate a unique Patient ID. Please retry or supply a custom Patient ID.',
      );
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_CREATED',
      resourceType: 'PATIENT_ADMISSION',
      resourceId: created.patientId,
      metadata: {
        patientId: created.patientId,
        admissionDate: toDateOnly(created.admissionDate),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapDetail(created);
  }

  async getAdmissionByName(
    patientName: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    const record = await this.findByPatientNameOrThrow(patientName);

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_VIEWED',
      resourceType: 'PATIENT_ADMISSION',
      resourceId: record.patientId,
      metadata: {
        patientId: record.patientId,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapDetail(record);
  }

  async updateAdmissionByName(
    patientName: string,
    input: UpdateAdmissionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    return this.archiveLock.withLockOrThrow(
      'SNAPSHOT_REBUILD',
      () =>
        this.updateAdmissionByNameUnlocked(
          patientName,
          input,
          actor,
          clientInfo,
        ),
      'PREPARING',
    );
  }

  private async updateAdmissionByNameUnlocked(
    patientName: string,
    input: UpdateAdmissionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    const existing = await this.findByPatientNameOrThrow(patientName);

    if (input.patientName !== undefined) {
      const normalizedNextName = normalizePatientNameForDisplay(
        input.patientName,
      );
      if (
        normalizePatientNameKey(normalizedNextName) !==
        normalizePatientNameKey(existing.patientName)
      ) {
        await this.assertUniquePatientNameCaseInsensitive(normalizedNextName, {
          excludePatientName: existing.patientName,
          excludePatientId: existing.patientId,
        });
      }
    }

    const effectiveStatus = (
      input.admissionStatus ?? existing.admissionStatus
    ).trim();
    const effectiveAdmissionDate =
      input.admissionDate !== undefined
        ? new Date(`${input.admissionDate}T00:00:00.000Z`)
        : existing.admissionDate;
    const effectiveDischargeDate =
      input.dischargeDate !== undefined
        ? parseDateOnlyInput(input.dischargeDate)
        : existing.dischargeDate;

    if (
      effectiveStatus.toLowerCase() === 'discharged' &&
      !effectiveDischargeDate
    ) {
      throw new BadRequestException(
        'Discharge Date is required when Admission Status is marked Discharged.',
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

    if (
      input.previousTreatmentPeriods !== undefined &&
      existing.patientAccountId &&
      typeof this.prisma.admissionEpisode?.findMany === 'function'
    ) {
      const existingPeriods = normalizePreviousTreatmentPeriods(
        existing.previousTreatmentPeriods,
      );
      const submittedPeriods = normalizePreviousTreatmentPeriods(
        input.previousTreatmentPeriods,
      );
      const existingKeys = new Set(
        existingPeriods.map((p) => `${p.admissionDate}|${p.dischargeDate}`),
      );
      const submittedKeys = new Set(
        submittedPeriods.map((p) => `${p.admissionDate}|${p.dischargeDate}`),
      );
      const didPreviousPeriodsChange =
        existingKeys.size !== submittedKeys.size ||
        [...existingKeys].some((key) => !submittedKeys.has(key));

      if (didPreviousPeriodsChange) {
        const existingHistoricalEpisodes =
          await this.prisma.admissionEpisode.findMany({
            where: { patientAccountId: existing.patientAccountId },
            select: {
              id: true,
              episodeSequence: true,
              admissionDate: true,
              dischargeDate: true,
              isHistorical: true,
            },
          });
        const removedOrChanged = existingHistoricalEpisodes.filter((ep) => {
          if (existing.currentEpisodeId && ep.id === existing.currentEpisodeId) {
            return false;
          }
          if (!ep.isHistorical || !ep.dischargeDate) {
            return false;
          }
          const key = `${ep.admissionDate.toISOString().slice(0, 10)}|${ep.dischargeDate.toISOString().slice(0, 10)}`;
          return !submittedKeys.has(key);
        });
        if (removedOrChanged.length > 0) {
          const labels = removedOrChanged
            .map(
              (ep) =>
                `Episode #${ep.episodeSequence} (${ep.admissionDate.toISOString().slice(0, 10)} to ${ep.dischargeDate!.toISOString().slice(0, 10)})`,
            )
            .join(', ');
          throw new BadRequestException(
            `Cannot remove or change dates of existing historical episode(s) (${labels}) from Edit Dossier. Use the Admission Episodes & Prior History panel (or /admin/admissions/episodes) so date edits are validated and deletions confirm linked financial transactions via the Deletion Warning modal.`,
          );
        }
      }
    }

    const datesOrPeriodsChanged =
      input.admissionDate !== undefined ||
      input.dischargeDate !== undefined ||
      input.previousTreatmentPeriods !== undefined;

    if (datesOrPeriodsChanged) {
      const effectiveAdmIso = effectiveAdmissionDate.toISOString().slice(0, 10);
      const effectiveDisIso = effectiveDischargeDate
        ? effectiveDischargeDate.toISOString().slice(0, 10)
        : null;
      const effectivePeriods = normalizePreviousTreatmentPeriods(
        input.previousTreatmentPeriods !== undefined
          ? input.previousTreatmentPeriods
          : existing.previousTreatmentPeriods,
      );
      if (effectivePeriods.length > 0) {
        const checkedRanges: Array<{
          episodeSequence?: number;
          admissionDate: string;
          dischargeDate: string | null;
        }> = [];
        for (let idx = 0; idx < effectivePeriods.length; idx += 1) {
          const p = effectivePeriods[idx];
          const periodOverlap = findOverlappingEpisode(
            { admissionDate: p.admissionDate, dischargeDate: p.dischargeDate },
            checkedRanges,
          );
          if (periodOverlap) {
            throw new BadRequestException(
              formatEpisodeOverlapMessage(
                existing.patientName,
                { admissionDate: p.admissionDate, dischargeDate: p.dischargeDate },
                periodOverlap,
              ),
            );
          }
          checkedRanges.push({
            episodeSequence: idx + 1,
            admissionDate: p.admissionDate,
            dischargeDate: p.dischargeDate,
          });
        }
        const currentOverlap = findOverlappingEpisode(
          { admissionDate: effectiveAdmIso, dischargeDate: effectiveDisIso },
          checkedRanges,
        );
        if (currentOverlap) {
          throw new BadRequestException(
            formatEpisodeOverlapMessage(
              existing.patientName,
              { admissionDate: effectiveAdmIso, dischargeDate: effectiveDisIso },
              currentOverlap,
            ),
          );
        }
      }
      if (
        existing.patientAccountId &&
        typeof this.prisma.admissionEpisode?.findMany === 'function'
      ) {
        const siblingEpisodes = await this.prisma.admissionEpisode.findMany({
          where: { patientAccountId: existing.patientAccountId },
          select: {
            id: true,
            episodeSequence: true,
            admissionDate: true,
            dischargeDate: true,
            isCurrentActive: true,
          },
        });
        const nonCurrentSiblings = siblingEpisodes.filter((ep) =>
          existing.currentEpisodeId
            ? ep.id !== existing.currentEpisodeId
            : !ep.isCurrentActive,
        );
        const dbOverlap = findOverlappingEpisode(
          { admissionDate: effectiveAdmIso, dischargeDate: effectiveDisIso },
          nonCurrentSiblings.map((ep) => ({
            id: ep.id,
            episodeSequence: ep.episodeSequence,
            admissionDate: ep.admissionDate.toISOString().slice(0, 10),
            dischargeDate: ep.dischargeDate
              ? ep.dischargeDate.toISOString().slice(0, 10)
              : null,
          })),
        );
        if (dbOverlap) {
          throw new BadRequestException(
            formatEpisodeOverlapMessage(
              existing.patientName,
              { admissionDate: effectiveAdmIso, dischargeDate: effectiveDisIso },
              dbOverlap,
            ),
          );
        }

        if (
          (input.admissionDate !== undefined ||
            input.dischargeDate !== undefined) &&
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
          const nextEpisodes = siblingEpisodes.map((ep) => {
            const isCurrent = existing.currentEpisodeId
              ? ep.id === existing.currentEpisodeId
              : ep.isCurrentActive;
            return isCurrent
              ? {
                  id: ep.id,
                  episodeSequence: ep.episodeSequence,
                  admissionDate: effectiveAdmissionDate,
                  dischargeDate: effectiveDischargeDate ?? null,
                }
              : ep;
          });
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
              `Cannot update admission/discharge dates because ${orphaned.length} financial transaction(s) (dated ${sampleDates}${orphaned.length > 5 ? ', ...' : ''}) would fall outside all valid episode date ranges. Update or remove those transactions first.`,
            );
          }
        }
      }
    }

    // Patient ID is strictly immutable once assigned (even casing/whitespace edits).
    if (
      input.patientId !== undefined &&
      input.patientId.trim() !== existing.patientId
    ) {
      throw new ConflictException(
        'Patient ID is permanent once assigned and cannot be changed.',
      );
    }

    const commonData = buildAdmissionDataPayload(input);
    const didGuardianEmailChange =
      input.guardianEmail !== undefined &&
      (input.guardianEmail ?? null) !== (existing.guardianEmail ?? null);
    const isMarkingDischarged =
      input.admissionStatus?.trim().toLowerCase() === 'discharged';

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (isMarkingDischarged) {
          const transactions = await tx.patientFinancialTransaction.findMany({
            where: { patientName: existing.patientName },
            select: {
              transactionType: true,
              transactionAmountInr: true,
              status: true,
            },
          });
          const financeSummary = computeFinanceSummary(transactions);
          if (financeSummary.balanceDueInr > 0) {
            const formattedDue = financeSummary.balanceDueInr.toLocaleString(
              'en-IN',
              {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              },
            );
            throw new BadRequestException(
              `Patient "${existing.patientName}" has pending outstanding dues of ₹${formattedDue} and cannot be marked Discharged. Please clear pending dues first (advance credit is permitted).`,
            );
          }
        }

        const nextPatientName =
          input.patientName !== undefined
            ? normalizePatientNameForDisplay(input.patientName)
            : existing.patientName;
        const didRename = nextPatientName !== existing.patientName;
        const rewrittenPhotoUrl =
          didRename &&
          existing.patientPhotoUrl?.startsWith('/api/v1/admin/admissions/')
            ? resolveDisplayedPatientPhotoUrl({
                patientName: nextPatientName,
                patientPhotoKey: existing.patientPhotoKey,
                patientPhotoUrl: existing.patientPhotoUrl,
                updatedAt: existing.updatedAt,
              })
            : undefined;

        const saved = await tx.patientAdmission.update({
          where: { patientName: existing.patientName },
          data: {
            ...(input.patientName !== undefined
              ? { patientName: nextPatientName }
              : {}),
            ...(input.admissionDate !== undefined
              ? {
                  admissionDate: new Date(`${input.admissionDate}T00:00:00.000Z`),
                }
              : {}),
            ...(input.admissionStatus !== undefined
              ? { admissionStatus: input.admissionStatus }
              : {}),
            ...commonData,
            ...(rewrittenPhotoUrl !== undefined
              ? { patientPhotoUrl: rewrittenPhotoUrl }
              : {}),
            ...(input.admissionDate !== undefined ||
            input.dischargeDate !== undefined ||
            input.admissionStatus !== undefined
              ? { needsDateReview: false, dateReviewNote: null }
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

        if (didRename) {
          if (typeof tx.admissionEpisode?.updateMany === 'function') {
            await tx.admissionEpisode.updateMany({
              where: saved.patientAccountId
                ? { patientAccountId: saved.patientAccountId }
                : { patientId: saved.patientId },
              data: { patientName: saved.patientName },
            });
          }
          // Preserve patient_archive_index.patient_name on immutable B2-backed snapshots
          // so validateArchivePairConsistency & pre-rename finance-ledger lookups remain valid (POST-H11).
          if (typeof tx.admissionArchiveOperation?.updateMany === 'function') {
            await tx.admissionArchiveOperation.updateMany({
              where: { patientId: saved.patientId },
              data: { patientName: saved.patientName },
            });
          }
        }

        if (didGuardianEmailChange) {
          await tx.emailDeliveryJob.updateMany({
            where: {
              patientName: saved.patientName,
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

        await this.syncAdmissionEpisodeRecords(saved, tx);

        return saved;
      });

      await this.auditLogs.record({
        actorId: actor.id,
        actorEmail: actor.email,
        action: 'ADMISSION_UPDATED',
        resourceType: 'PATIENT_ADMISSION',
        resourceId: updated.patientId,
        metadata: {
          patientId: updated.patientId,
          updatedFieldCount: Object.keys(input).length,
        },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
      });

      return mapDetail(updated);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(
          'Patient Full Name or Patient ID already belongs to another admission record.',
        );
      }
      throw err;
    }
  }

  async exportAdmissionDocument(
    patientName: string,
    query: AdmissionExportQuery,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ filename: string; contentType: string; buffer: Buffer }> {
    const record = mapDetail(await this.findByPatientNameOrThrow(patientName));
    const safeName = sanitizeFilenamePart(record.patientName, 'Patient');
    const safeId = sanitizeFilenamePart(record.patientId, 'ID', 60);
    const baseFilename = `${safeName}_${safeId}`;

    let filename: string;
    let contentType: string;
    let buffer: Buffer;

    if (query.format === 'docx') {
      filename = `${baseFilename}.docx`;
      contentType =
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const branding = await loadStatementBrandingData(
        this.prisma,
        (key, url) =>
          this.storage.fetchMediaObjectAsDataUri(key, {
            allowIcon: true,
            fallbackUrl: url,
          }),
      );
      const watermark = await this.prepareAdmissionDocxWatermark(
        branding.documentWatermarkDataUri,
        branding.documentWatermarkOpacity,
      );
      buffer = buildAdmissionDocxDocument(record, watermark);
    } else {
      filename = `${baseFilename}.txt`;
      contentType = 'text/plain; charset=utf-8';
      buffer = buildAdmissionTextDocument(record);
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMISSION_EXPORTED',
      resourceType: 'PATIENT_ADMISSION',
      resourceId: record.patientId,
      metadata: {
        patientId: record.patientId,
        format: query.format,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { filename, contentType, buffer };
  }

  private async prepareAdmissionDocxWatermark(
    dataUri: string | null,
    opacity: number,
  ): Promise<AdmissionDocxWatermark | null> {
    if (!dataUri || opacity <= 0) return null;
    const match =
      /^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(
        dataUri,
      );
    if (!match) return null;

    try {
      const rendered = await sharp(Buffer.from(match[1], 'base64'))
        .png()
        .toBuffer({ resolveWithObject: true });
      return {
        pngBuffer: rendered.data,
        widthPx: rendered.info.width,
        heightPx: rendered.info.height,
        opacity: Math.min(60, Math.max(0, Math.round(opacity))),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[AdmissionExport] Could not prepare configured document watermark: ${message}`,
      );
      return null;
    }
  }

  /**
   * Optimizes and compresses a patient photograph (EXIF-stripped WebP <= 640px)
   * directly into private S3 object storage (`STORAGE_INVOICE_BUCKET` under `patient-photos/`)
   * without adding a row to the public CMS `media_assets` table (#5).
   */
  async uploadPatientPhoto(
    patientName: string,
    file: UploadedImageFile | undefined,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    const processed = await validateAndOptimizeImageToWebp(file, {
      maxWidth: MAX_PATIENT_PHOTO_DIMENSION_PX,
      maxHeight: MAX_PATIENT_PHOTO_DIMENSION_PX,
      fit: 'inside',
      quality: 80,
      effort: 4,
      label: 'patient photograph',
    });

    return this.archiveLock.withLockOrThrow(
      'SNAPSHOT_REBUILD',
      async (lock) => {
        const existing = await this.findByPatientNameOrThrow(patientName);

        const year = String(existing.admissionDate.getUTCFullYear());
        const storageKey = `patient-photos/${year}/${randomUUID()}.webp`;
        lock?.assertOwned();
        const uploaded = await this.storage.uploadPrivatePatientPhoto({
          key: storageKey,
          body: processed.buffer,
          contentType: 'image/webp',
        });
        const protectedUrl = buildProtectedPatientPhotoUrl(
          existing.patientName,
          Date.now(),
        );

        let updated: PatientAdmission;
        try {
          lock?.assertOwned();
          updated = await this.prisma.patientAdmission.update({
            where: { patientName: existing.patientName },
            data: {
              patientPhotoUrl: protectedUrl,
              patientPhotoKey: uploaded.key,
              updatedById: actor.id,
            },
          });
        } catch (error) {
          await this.storage.deletePatientPhotoObject(uploaded.key);
          throw error;
        }

        if (
          existing.patientPhotoKey &&
          existing.patientPhotoKey !== uploaded.key
        ) {
          try {
            if (typeof this.storage.deletePatientPhotoObjectStrict === 'function') {
              await this.storage.deletePatientPhotoObjectStrict(
                existing.patientPhotoKey,
              );
            } else {
              await this.storage.deletePatientPhotoObject(
                existing.patientPhotoKey,
              );
            }
          } catch (cleanupErr) {
            const msg =
              cleanupErr instanceof Error
                ? cleanupErr.message
                : String(cleanupErr);
            throw new BadGatewayException(
              `New patient photograph was saved, but removing the replaced photograph from storage failed and requires cleanup retry: ${msg}`,
            );
          }
        }

        await this.auditLogs.record({
          actorId: actor.id,
          actorEmail: actor.email,
          action: 'ADMISSION_PHOTO_UPDATED',
          resourceType: 'PATIENT_ADMISSION',
          resourceId: updated.patientId,
          metadata: {
            patientId: updated.patientId,
            mimeType: 'image/webp',
            sizeBytes: processed.info.size,
            width: processed.info.width,
            height: processed.info.height,
            privateStorage: true,
          },
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
        });

        return mapDetail(updated);
      },
      'PREPARING',
    );
  }

  async getPatientPhoto(
    patientName: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const existing = await this.findByPatientNameOrThrow(patientName);
    if (!existing.patientPhotoKey && !existing.patientPhotoUrl) {
      throw new NotFoundException(
        `No photograph is stored for patient "${patientName}".`,
      );
    }
    const fetched = await this.storage.fetchPrivatePatientPhotoBuffer(
      existing.patientPhotoKey,
      existing.patientPhotoUrl,
    );
    if (!fetched) {
      throw new NotFoundException(
        `Photograph asset for patient "${patientName}" could not be retrieved.`,
      );
    }
    return fetched;
  }

  async deletePatientPhoto(
    patientName: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    return this.archiveLock.withLockOrThrow(
      'SNAPSHOT_REBUILD',
      async (lock) => {
        const existing = await this.findByPatientNameOrThrow(patientName);
        lock?.assertOwned();
        const updated = await this.prisma.patientAdmission.update({
          where: { patientName: existing.patientName },
          data: {
            patientPhotoUrl: null,
            patientPhotoKey: null,
            updatedById: actor.id,
          },
        });

        if (existing.patientPhotoKey) {
          try {
            if (typeof this.storage.deletePatientPhotoObjectStrict === 'function') {
              await this.storage.deletePatientPhotoObjectStrict(
                existing.patientPhotoKey,
              );
            } else {
              await this.storage.deletePatientPhotoObject(
                existing.patientPhotoKey,
              );
            }
          } catch (cleanupErr) {
            const msg =
              cleanupErr instanceof Error
                ? cleanupErr.message
                : String(cleanupErr);
            await this.auditLogs.record({
              actorId: actor.id,
              actorEmail: actor.email,
              action: 'ADMISSION_PHOTO_DELETE_CLEANUP_FAILED',
              resourceType: 'PATIENT_ADMISSION',
              resourceId: updated.patientId,
              metadata: {
                patientId: updated.patientId,
                photoKey: existing.patientPhotoKey,
                error: msg.slice(0, 240),
              },
              ipAddress: clientInfo.ipAddress,
              userAgent: clientInfo.userAgent,
            });
            throw new BadGatewayException(
              `Patient photograph reference was cleared in the database, but deleting the stored file from private storage failed and requires cleanup retry: ${msg}`,
            );
          }
        }

        await this.auditLogs.record({
          actorId: actor.id,
          actorEmail: actor.email,
          action: 'ADMISSION_PHOTO_REMOVED',
          resourceType: 'PATIENT_ADMISSION',
          resourceId: updated.patientId,
          metadata: {
            patientId: updated.patientId,
          },
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
        });

        return mapDetail(updated);
      },
      'CLEANUP',
    );
  }

  /**
   * Authorised Admin manual verification or revocation of a guardian's statement delivery email.
   * Zero public self-verification tokens/endpoints exist per DEC-07.
   */
  async verifyGuardianEmail(
    patientName: string,
    input: VerifyGuardianEmailInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    const existing = await this.findByPatientNameOrThrow(patientName);
    const trimmedEmail = existing.guardianEmail?.trim() ?? '';

    if (
      input.verified &&
      (!trimmedEmail || !z.email().safeParse(trimmedEmail).success)
    ) {
      throw new BadRequestException(
        'Cannot verify guardian email because a valid guardianEmail is not stored on this admission.',
      );
    }

    const now = new Date();
    const { updated, cancelledQueued } = await this.prisma.$transaction(
      async (tx) => {
        const saved = await tx.patientAdmission.update({
          where: { patientName: existing.patientName },
          data: input.verified
            ? {
                guardianEmailVerified: true,
                guardianEmailVerifiedAt: now,
                guardianEmailVerificationNote: input.note.trim(),
                guardianEmailVerifiedById: actor.id,
                updatedById: actor.id,
              }
            : {
                guardianEmailVerified: false,
                guardianEmailVerifiedAt: null,
                guardianEmailVerificationNote: input.note.trim(),
                guardianEmailVerifiedById: null,
                updatedById: actor.id,
              },
        });

        let cancelled = 0;
        if (!input.verified) {
          const result = await tx.emailDeliveryJob.updateMany({
            where: {
              patientName: saved.patientName,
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
                'Cancelled automatically: guardian verification revoked by admin.',
            },
          });
          cancelled = result.count;
        }

        return { updated: saved, cancelledQueued: cancelled };
      },
    );

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: input.verified
        ? 'GUARDIAN_EMAIL_VERIFIED'
        : 'GUARDIAN_EMAIL_UNVERIFIED',
      resourceType: 'PATIENT_ADMISSION',
      resourceId: updated.patientId,
      metadata: {
        patientId: updated.patientId,
        verified: input.verified,
        cancelledQueuedDeliveries: cancelledQueued,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapDetail(updated);
  }

  /**
   * Allows authorised Admins to exclude or re-include a guardian from automated statement emails.
   * Immediately cancels any pending queued jobs when excluded.
   */
  async updateGuardianEmailPreferences(
    patientName: string,
    input: UpdateGuardianEmailPreferencesInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    const existing = await this.findByPatientNameOrThrow(patientName);

    const { updated, cancelledQueued } = await this.prisma.$transaction(
      async (tx) => {
        const saved = await tx.patientAdmission.update({
          where: { patientName: existing.patientName },
          data: {
            statementEmailExcluded: input.statementEmailExcluded,
            statementEmailExclusionReason: input.statementEmailExcluded
              ? input.reason!.trim()
              : input.reason?.trim() || null,
            updatedById: actor.id,
          },
        });

        let cancelled = 0;
        if (input.statementEmailExcluded) {
          const result = await tx.emailDeliveryJob.updateMany({
            where: {
              patientName: saved.patientName,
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
                'Cancelled automatically: guardian excluded from statement delivery.',
            },
          });
          cancelled = result.count;
        }

        return { updated: saved, cancelledQueued: cancelled };
      },
    );

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'GUARDIAN_EMAIL_PREFERENCES_UPDATED',
      resourceType: 'PATIENT_ADMISSION',
      resourceId: updated.patientId,
      metadata: {
        patientId: updated.patientId,
        statementEmailExcluded: updated.statementEmailExcluded,
        cancelledQueuedDeliveries: cancelledQueued,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapDetail(updated);
  }

  private async assertUniquePatientNameCaseInsensitive(
    patientName: string,
    exclude?: { excludePatientName?: string; excludePatientId?: string },
  ): Promise<void> {
    const normalized = normalizePatientNameForDisplay(patientName);
    const normalizedKey = normalizePatientNameKey(patientName);

    let existingActive: { patientName: string; patientId: string } | undefined;
    let existingArchived: { patientName: string; patientId: string } | undefined;
    let existingProfile: { patientName: string; patientId: string } | undefined;
    let existingEpisode: { patientName: string; patientId: string } | undefined;

    if (typeof this.prisma.$queryRaw === 'function') {
      const excludeNameSql = exclude?.excludePatientName
        ? Prisma.sql`AND "patient_name" <> ${exclude.excludePatientName}`
        : Prisma.empty;
      const excludeIdSql = exclude?.excludePatientId
        ? Prisma.sql`AND "patient_id" <> ${exclude.excludePatientId}`
        : Prisma.empty;
      const [aRows, arRows, pRows, eRows] = await Promise.all([
        this.prisma.$queryRaw<
          Array<{ patientName: string; patientId: string }>
        >`
          SELECT "patient_name" AS "patientName", "patient_id" AS "patientId"
          FROM "patient_admissions"
          WHERE LOWER(REGEXP_REPLACE(TRIM("patient_name"), '\\s+', ' ', 'g')) = ${normalizedKey}
          ${excludeNameSql}
          LIMIT 1
        `,
        this.prisma.$queryRaw<
          Array<{ patientName: string; patientId: string }>
        >`
          SELECT "patient_name" AS "patientName", "patient_id" AS "patientId"
          FROM "patient_archive_index"
          WHERE LOWER(REGEXP_REPLACE(TRIM("patient_name"), '\\s+', ' ', 'g')) = ${normalizedKey}
          ${excludeIdSql}
          LIMIT 1
        `,
        this.prisma.$queryRaw<
          Array<{ patientName: string; patientId: string }>
        >`
          SELECT "patient_name" AS "patientName", "patient_id" AS "patientId"
          FROM "patient_finance_profiles"
          WHERE LOWER(REGEXP_REPLACE(TRIM("patient_name"), '\\s+', ' ', 'g')) = ${normalizedKey}
          ${excludeIdSql}
          LIMIT 1
        `,
        this.prisma.$queryRaw<
          Array<{ patientName: string; patientId: string }>
        >`
          SELECT "patient_name" AS "patientName", "patient_id" AS "patientId"
          FROM "admission_episodes"
          WHERE LOWER(REGEXP_REPLACE(TRIM("patient_name"), '\\s+', ' ', 'g')) = ${normalizedKey}
          ${excludeIdSql}
          LIMIT 1
        `,
      ]);
      existingActive = aRows[0];
      existingArchived = arRows[0];
      existingProfile = pRows[0];
      existingEpisode = eRows[0];
    } else {
      const [activeRows, archivedRows, profileRows, episodeRows] =
        await Promise.all([
          this.prisma.patientAdmission.findMany({
            where: exclude?.excludePatientName
              ? { NOT: { patientName: exclude.excludePatientName } }
              : undefined,
            select: { patientName: true, patientId: true },
          }),
          this.prisma.patientArchiveIndex.findMany({
            where: exclude?.excludePatientId
              ? { NOT: { patientId: exclude.excludePatientId } }
              : undefined,
            select: { patientName: true, patientId: true, archiveStatus: true },
          }),
          this.prisma.patientFinanceProfile.findMany({
            where: exclude?.excludePatientId
              ? { NOT: { patientId: exclude.excludePatientId } }
              : undefined,
            select: { patientName: true, patientId: true },
          }),
          this.prisma.admissionEpisode.findMany({
            where: exclude?.excludePatientId
              ? { NOT: { patientId: exclude.excludePatientId } }
              : undefined,
            select: { patientName: true, patientId: true },
          }),
        ]);
      existingActive = activeRows.find(
        (r) => normalizePatientNameKey(r.patientName) === normalizedKey,
      );
      existingArchived = archivedRows.find(
        (r) => normalizePatientNameKey(r.patientName) === normalizedKey,
      );
      existingProfile = profileRows.find(
        (r) => normalizePatientNameKey(r.patientName) === normalizedKey,
      );
      existingEpisode = episodeRows.find(
        (r) => normalizePatientNameKey(r.patientName) === normalizedKey,
      );
    }
    if (existingActive) {
      throw new ConflictException(
        `A patient admission record for "${existingActive.patientName}" (${existingActive.patientId}) already exists (PATIENT_NAME is unique, ignoring case and extra spaces). If this is a different person, add a qualifier (e.g. father's name or "(2)").`,
      );
    }

    if (existingArchived) {
      throw new ConflictException(
        `A discharged/archived patient named "${existingArchived.patientName}" (${existingArchived.patientId}) already exists in the Admission Archive. If this is the same person returning, restore them from /admin/admissions/archives. If this is a different person, add a qualifier (e.g. father's name or "(2)").`,
      );
    }

    if (existingProfile) {
      throw new ConflictException(
        `A patient profile named "${existingProfile.patientName}" (${existingProfile.patientId}) already exists in Patient Finance. If this is a different person, add a qualifier (e.g. father's name or "(2)").`,
      );
    }

    if (existingEpisode) {
      throw new ConflictException(
        `A historical admission episode for "${existingEpisode.patientName}" (${existingEpisode.patientId}) already exists for "${normalized}". If this is a returning patient, restore/readmit the existing patient instead of creating a duplicate identity.`,
      );
    }
  }

  private async syncAdmissionEpisodeRecords(
    record: PatientAdmission,
    txClient?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = txClient ?? this.prisma;
    if (
      typeof db.admissionEpisode?.findMany !== 'function' ||
      typeof db.admissionEpisode?.create !== 'function' ||
      typeof db.admissionEpisode?.update !== 'function' ||
      (!txClient && typeof this.prisma.$transaction !== 'function')
    ) {
      return;
    }

    // Re-read link columns in case the DB AFTER INSERT trigger just populated them.
    const fresh =
      typeof db.patientAdmission?.findUnique === 'function'
        ? await db.patientAdmission.findUnique({
            where: { patientName: record.patientName },
            select: {
              patientAccountId: true,
              currentEpisodeId: true,
              previousTreatmentPeriods: true,
            },
          })
        : null;

    const patientAccountId =
      fresh?.patientAccountId ?? record.patientAccountId ?? null;
    const currentEpisodeId =
      fresh?.currentEpisodeId ?? record.currentEpisodeId ?? null;
    const previousTreatmentPeriods =
      fresh?.previousTreatmentPeriods ?? record.previousTreatmentPeriods;

    if (!patientAccountId) {
      return;
    }

    const runSync = async (tx: Prisma.TransactionClient) => {
      if (currentEpisodeId) {
        const fields = extractEpisodeFieldsFromPatientRecord(
          record as unknown as Record<string, unknown>,
          { includeSnapshot: true },
        );
        await tx.admissionEpisode.update({
          where: { id: currentEpisodeId },
          data: {
            patientId: record.patientId,
            patientName: record.patientName,
            admissionDate: record.admissionDate,
            dischargeDate: record.dischargeDate,
            admissionStatus: record.admissionStatus,
            isCurrentActive:
              record.admissionStatus.trim().toLowerCase() !== 'discharged',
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
            ...(fields.clinicalSnapshotJson
              ? {
                  clinicalSnapshotJson:
                    fields.clinicalSnapshotJson as unknown as Prisma.InputJsonValue,
                }
              : {}),
          },
        });
      }

      const periodSync = await syncPreviousPeriodsToEpisodes(tx, {
        patientAccountId,
        patientId: record.patientId,
        patientName: record.patientName,
        previousTreatmentPeriods,
        excludeEpisodeId: currentEpisodeId,
        source: 'PREVIOUS_PERIOD_BACKFILL',
        resequence: true,
      });

      if (!periodSync.resequenced) {
        await resequencePatientEpisodes(tx, patientAccountId);
      }
      await relinkPatientTransactionsToEpisodes(tx, patientAccountId);
    };

    if (txClient) {
      await runSync(txClient);
    } else {
      await this.prisma.$transaction(runSync);
    }
  }

  private async findByPatientNameOrThrow(
    rawName: string,
  ): Promise<PatientAdmission> {
    const trimmed = rawName.trim();
    const record = await this.prisma.patientAdmission.findUnique({
      where: { patientName: trimmed },
    });
    if (!record) {
      throw new NotFoundException(
        `Admission record for patient "${trimmed}" was not found.`,
      );
    }
    return record;
  }

  private async assertUniquePatientId(
    patientId: string,
    exclude?: { excludePatientName?: string; excludePatientId?: string },
  ): Promise<void> {
    const trimmedId = patientId.trim();
    if (!trimmedId) return;

    const notExcludedId = exclude?.excludePatientId
      ? {
          NOT: {
            patientId: {
              equals: exclude.excludePatientId,
              mode: 'insensitive' as const,
            },
          },
        }
      : undefined;
    const eqIdInsensitive = {
      equals: trimmedId,
      mode: 'insensitive' as const,
    };

    if (typeof this.prisma.retiredPatientId?.findUnique === 'function') {
      const retiredHit = await this.prisma.retiredPatientId.findUnique({
        where: { patientIdHash: hashPatientId(trimmedId) },
        select: { id: true },
      });
      if (retiredHit) {
        throw new ConflictException(
          `Patient ID "${trimmedId}" has been permanently retired and can never be reused. Leave Patient ID blank to auto-generate a new unique ID.`,
        );
      }
    }

    if (typeof this.prisma.patientAdmission?.findFirst === 'function') {
      const activeHit = await this.prisma.patientAdmission.findFirst({
        where: {
          patientId: eqIdInsensitive,
          ...(exclude?.excludePatientName
            ? { NOT: { patientName: exclude.excludePatientName } }
            : {}),
        },
        select: { patientName: true, patientId: true },
      });
      if (activeHit) {
        throw new ConflictException(
          `Patient ID "${trimmedId}" is already assigned to active patient "${activeHit.patientName}".`,
        );
      }
    }

    if (typeof this.prisma.patientFinanceProfile?.findFirst === 'function') {
      const profileHit = await this.prisma.patientFinanceProfile.findFirst({
        where: { patientId: eqIdInsensitive, ...notExcludedId },
        select: { patientName: true, patientId: true },
      });
      if (profileHit) {
        throw new ConflictException(
          `Patient ID "${trimmedId}" already belongs to existing patient profile "${profileHit.patientName}" (possibly archived). If this is the same person returning, restore/readmit them from /admin/admissions/archives. Otherwise leave Patient ID blank to auto-generate a new unique ID.`,
        );
      }
    }

    if (typeof this.prisma.admissionEpisode?.findFirst === 'function') {
      const epHit = await this.prisma.admissionEpisode.findFirst({
        where: { patientId: eqIdInsensitive, ...notExcludedId },
        select: { patientName: true, patientId: true },
      });
      if (epHit) {
        throw new ConflictException(
          `Patient ID "${trimmedId}" already belongs to historical episode records for "${epHit.patientName}". Choose a new unique Patient ID or leave blank to auto-generate.`,
        );
      }
    }

    if (typeof this.prisma.patientArchiveIndex?.findFirst === 'function') {
      const archiveHit = await this.prisma.patientArchiveIndex.findFirst({
        where: { patientId: eqIdInsensitive, ...notExcludedId },
        select: { patientName: true, patientId: true },
      });
      if (archiveHit) {
        throw new ConflictException(
          `Patient ID "${trimmedId}" already belongs to archived patient "${archiveHit.patientName}". Restore/readmit them from /admin/admissions/archives or leave Patient ID blank to auto-generate a new unique ID.`,
        );
      }
    }

    if (
      typeof this.prisma.admissionArchiveOperation?.findFirst === 'function'
    ) {
      const opHit = await this.prisma.admissionArchiveOperation.findFirst({
        where: { patientId: eqIdInsensitive, ...notExcludedId },
        select: { patientName: true, patientId: true },
      });
      if (opHit) {
        throw new ConflictException(
          `Patient ID "${trimmedId}" already belongs to archive operation history for "${opHit.patientName}". Choose a new unique Patient ID or leave blank to auto-generate.`,
        );
      }
    }
  }

  private async generateNextPatientId(
    year: number,
    offset: number,
  ): Promise<string> {
    const prefix = `BSF-PAT-${year}-`;
    const candidates: string[] = [];

    const collectFrom = async (
      queryFn:
        | (() => Promise<Array<{ patientId: string }>>)
        | undefined,
    ) => {
      if (!queryFn) return;
      const rows = await queryFn();
      for (const row of rows) {
        candidates.push(row.patientId);
      }
    };

    const startsWithInsensitive = {
      startsWith: prefix,
      mode: 'insensitive' as const,
    };

    await Promise.all([
      collectFrom(
        typeof this.prisma.patientAdmission?.findMany === 'function'
          ? () =>
              this.prisma.patientAdmission.findMany({
                where: { patientId: startsWithInsensitive },
                select: { patientId: true },
              })
          : undefined,
      ),
      collectFrom(
        typeof this.prisma.patientFinanceProfile?.findMany === 'function'
          ? () =>
              this.prisma.patientFinanceProfile.findMany({
                where: { patientId: startsWithInsensitive },
                select: { patientId: true },
              })
          : undefined,
      ),
      collectFrom(
        typeof this.prisma.admissionEpisode?.findMany === 'function'
          ? () =>
              this.prisma.admissionEpisode.findMany({
                where: { patientId: startsWithInsensitive },
                select: { patientId: true },
              })
          : undefined,
      ),
      collectFrom(
        typeof this.prisma.patientArchiveIndex?.findMany === 'function'
          ? () =>
              this.prisma.patientArchiveIndex.findMany({
                where: { patientId: startsWithInsensitive },
                select: { patientId: true },
              })
          : undefined,
      ),
      collectFrom(
        typeof this.prisma.admissionArchiveOperation?.findMany === 'function'
          ? () =>
              this.prisma.admissionArchiveOperation.findMany({
                where: { patientId: startsWithInsensitive },
                select: { patientId: true },
              })
          : undefined,
      ),
      typeof this.prisma.retiredPatientId?.findMany === 'function'
        ? this.prisma.retiredPatientId
            .findMany({
              where: { idYear: year, idSeq: { not: null } },
              select: { idSeq: true },
            })
            .then((rows) => {
              for (const row of rows) {
                if (row.idSeq && row.idSeq > 0) {
                  candidates.push(formatPatientId(year, row.idSeq));
                }
              }
            })
        : typeof this.prisma.retiredPatientId?.findFirst === 'function'
          ? this.prisma.retiredPatientId
              .findFirst({
                where: { idYear: year, idSeq: { not: null } },
                orderBy: { idSeq: 'desc' },
                select: { idSeq: true },
              })
              .then((row) => {
                if (row?.idSeq && row.idSeq > 0) {
                  candidates.push(formatPatientId(year, row.idSeq));
                }
              })
          : Promise.resolve(),
    ]);

    // Backwards-compatible fallback for lightweight unit test mocks that only stub findFirst.
    if (
      candidates.length === 0 &&
      typeof this.prisma.patientAdmission?.findFirst === 'function' &&
      typeof this.prisma.patientAdmission?.findMany !== 'function'
    ) {
      const latest = await this.prisma.patientAdmission.findFirst({
        where: { patientId: { startsWith: prefix } },
        orderBy: { patientId: 'desc' },
        select: { patientId: true },
      });
      if (latest) candidates.push(latest.patientId);
    }

    const takenSeqs = new Set<number>();
    for (const id of candidates) {
      const parsed = parsePatientIdYearSeq(id);
      if (parsed && parsed.year === year && parsed.seq > 0) {
        takenSeqs.add(parsed.seq);
      }
    }

    return formatPatientId(
      year,
      pickNextAvailablePatientSequence(takenSeqs, offset),
    );
  }
}
