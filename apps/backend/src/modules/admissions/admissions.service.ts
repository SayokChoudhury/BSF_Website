import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import sharp, { type OutputInfo } from 'sharp';
import { z } from 'zod';
import { buildDateRangeFilter } from '../../common/utils/date-range.util.js';
import type { PatientAdmission } from '../../generated/prisma/client.js';
import {
  EmailDeliveryStatus,
  JobQueueStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ObjectStorageService } from '../../infrastructure/storage/object-storage.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { computeFinanceSummary } from '../finance/finance-summary.util.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import {
  ALLOWED_MEDIA_MIME_TYPES,
  MAX_MEDIA_UPLOAD_BYTES,
  type UploadedImageFile,
} from '../media/media.schemas.js';
import {
  buildAdmissionDocxDocument,
  buildAdmissionTextDocument,
} from './admission-export.util.js';
import type {
  AdmissionExportQuery,
  AdmissionSuggestionsQuery,
  AdmissionSuggestionView,
  CreateAdmissionInput,
  ListAdmissionsQuery,
  PatientAdmissionDetailView,
  PatientAdmissionListItemView,
  UpdateAdmissionInput,
  UpdateGuardianEmailPreferencesInput,
  VerifyGuardianEmailInput,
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

function isUniqueConstraintError(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function formatPatientId(year: number, sequenceNumber: number): string {
  return `BSF-PAT-${year}-${String(sequenceNumber).padStart(4, '0')}`;
}

function extractPatientSequence(patientId: string): number {
  const match = patientId.match(/^BSF-PAT-\d{4}-(\d+)$/);
  if (!match) return 0;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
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
    patientPhotoUrl: row.patientPhotoUrl,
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
  ) {}

  async listSuggestions(
    query: AdmissionSuggestionsQuery,
  ): Promise<AdmissionSuggestionView[]> {
    const q = query.q.trim();
    const rows = await this.prisma.patientAdmission.findMany({
      where: q
        ? {
            OR: [
              { patientName: { contains: q, mode: 'insensitive' } },
              { patientId: { contains: q, mode: 'insensitive' } },
            ],
          }
        : undefined,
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
    }));
  }

  async getAdmissionStats(): Promise<{
    current: number;
    admitted: number;
    active: number;
    followUp: number;
    discharged: number;
    total: number;
  }> {
    const [admitted, active, followUp, discharged] = await Promise.all([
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
      this.prisma.patientAdmission.count({
        where: {
          admissionStatus: { equals: 'Discharged', mode: 'insensitive' },
        },
      }),
    ]);

    const current = admitted + active + followUp;
    return {
      current,
      admitted,
      active,
      followUp,
      discharged,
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
          patientPhotoUrl: true,
          admissionType: true,
          admissionStatus: true,
          mainAddiction: true,
          assignedCounsellor: true,
          assignedRoomBedNo: true,
          reasonForAdmission: true,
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
        patientPhotoUrl: row.patientPhotoUrl,
        admissionType: row.admissionType,
        admissionStatus: row.admissionStatus,
        mainAddiction: row.mainAddiction,
        assignedCounsellor: row.assignedCounsellor,
        assignedRoomBedNo: row.assignedRoomBedNo,
        reasonForAdmission: row.reasonForAdmission,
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
    const manualPatientId = input.patientId?.trim() || null;
    const year = new Date(`${input.admissionDate}T00:00:00.000Z`).getUTCFullYear();
    const commonData = buildAdmissionDataPayload(input);
    const admissionDate = new Date(`${input.admissionDate}T00:00:00.000Z`);

    let created: PatientAdmission | null = null;
    for (let attempt = 0; attempt < MAX_ID_RETRIES; attempt++) {
      const resolvedPatientId =
        manualPatientId ??
        (await this.generateNextPatientId(year, attempt));

      try {
        created = await this.prisma.patientAdmission.create({
          data: {
            patientName: input.patientName.trim(),
            patientId: resolvedPatientId,
            admissionDate,
            admissionStatus: input.admissionStatus,
            ...commonData,
            createdById: actor.id,
            updatedById: actor.id,
          },
        });
        break;
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          const rawTarget = err.meta?.target;
          const target = Array.isArray(rawTarget)
            ? rawTarget.join(',')
            : typeof rawTarget === 'string'
              ? rawTarget
              : '';
          if (target.includes('patient_name') || target.includes('pkey')) {
            throw new ConflictException(
              `A patient admission record for "${input.patientName}" already exists (PATIENT_NAME is the primary key).`,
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
    const existing = await this.findByPatientNameOrThrow(patientName);
    if (input.admissionStatus?.trim().toLowerCase() === 'discharged') {
      const transactions =
        await this.prisma.patientFinancialTransaction.findMany({
          where: { patientName: existing.patientName },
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
          `Patient "${existing.patientName}" has pending outstanding dues of ₹${formattedDue} and cannot be marked Discharged. Please clear pending dues first (advance credit is permitted).`,
        );
      }
    }

    const commonData = buildAdmissionDataPayload(input);
    const didGuardianEmailChange =
      input.guardianEmail !== undefined &&
      (input.guardianEmail ?? null) !== (existing.guardianEmail ?? null);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const saved = await tx.patientAdmission.update({
          where: { patientName: existing.patientName },
          data: {
            ...(input.patientName !== undefined
              ? { patientName: input.patientName.trim() }
              : {}),
            ...(input.patientId !== undefined
              ? { patientId: input.patientId.trim() }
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
      buffer = buildAdmissionDocxDocument(record);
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

  /**
   * Optimizes and compresses a patient photograph (EXIF-stripped WebP <= 640px)
   * directly into S3 object storage under `admissions/patients/` without adding
   * a row to the public CMS `media_assets` table.
   */
  async uploadPatientPhoto(
    patientName: string,
    file: UploadedImageFile | undefined,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    if (!file || !file.buffer || file.buffer.byteLength === 0) {
      throw new BadRequestException('A patient photograph file is required.');
    }

    if (file.buffer.byteLength > MAX_MEDIA_UPLOAD_BYTES) {
      throw new BadRequestException(
        'Patient photograph exceeds the maximum allowed size of 5 MB.',
      );
    }

    const detectedType = await fileTypeFromBuffer(file.buffer);
    if (!detectedType || !ALLOWED_MEDIA_MIME_TYPES.has(detectedType.mime)) {
      throw new UnprocessableEntityException({
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message:
          'Invalid file contents. Only JPEG, PNG, and WebP images are accepted.',
      });
    }

    const existing = await this.findByPatientNameOrThrow(patientName);

    let processed: { data: Buffer; info: OutputInfo };
    try {
      // Auto-orient, strip EXIF/GPS metadata, cap portrait bounds, and compress to WebP.
      processed = await sharp(file.buffer, { failOn: 'error' })
        .rotate()
        .resize({
          width: MAX_PATIENT_PHOTO_DIMENSION_PX,
          height: MAX_PATIENT_PHOTO_DIMENSION_PX,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 80, effort: 4 })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new UnprocessableEntityException({
        code: 'INVALID_IMAGE_DATA',
        message: 'Uploaded patient photograph is corrupted or cannot be processed.',
      });
    }

    const year = String(existing.admissionDate.getUTCFullYear());
    const storageKey = `admissions/patients/${year}/${randomUUID()}.webp`;
    const uploaded = await this.storage.uploadObject({
      key: storageKey,
      body: processed.data,
      contentType: 'image/webp',
    });

    let updated: PatientAdmission;
    try {
      updated = await this.prisma.patientAdmission.update({
        where: { patientName: existing.patientName },
        data: {
          patientPhotoUrl: uploaded.publicUrl,
          patientPhotoKey: uploaded.key,
          updatedById: actor.id,
        },
      });
    } catch (error) {
      await this.storage.deleteObject(uploaded.key);
      throw error;
    }

    if (existing.patientPhotoKey && existing.patientPhotoKey !== uploaded.key) {
      await this.storage.deleteObject(existing.patientPhotoKey);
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
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapDetail(updated);
  }

  async deletePatientPhoto(
    patientName: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<PatientAdmissionDetailView> {
    const existing = await this.findByPatientNameOrThrow(patientName);
    const updated = await this.prisma.patientAdmission.update({
      where: { patientName: existing.patientName },
      data: {
        patientPhotoUrl: null,
        patientPhotoKey: null,
        updatedById: actor.id,
      },
    });

    if (existing.patientPhotoKey) {
      await this.storage.deleteObject(existing.patientPhotoKey);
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

  private async generateNextPatientId(
    year: number,
    offset: number,
  ): Promise<string> {
    const prefix = `BSF-PAT-${year}-`;
    const latest = await this.prisma.patientAdmission.findFirst({
      where: { patientId: { startsWith: prefix } },
      orderBy: { patientId: 'desc' },
      select: { patientId: true },
    });
    const nextSeq = (latest ? extractPatientSequence(latest.patientId) : 0) + 1 + offset;
    return formatPatientId(year, nextSeq);
  }
}
