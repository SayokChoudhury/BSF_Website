import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { buildDateRangeFilter } from '../../common/utils/date-range.util.js';
import type { PatientAdmission } from '../../generated/prisma/client.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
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
} from './dto/admissions.dto.js';

const MAX_ID_RETRIES = 5;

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
    mobileNumber: row.mobileNumber,
    fullAddress: row.fullAddress,
    occupation: row.occupation,
    maritalStatus: row.maritalStatus,
    emergencyContactNumber: row.emergencyContactNumber,
    admissionDate: row.admissionDate.toISOString().slice(0, 10),
    admissionTime: row.admissionTime,
    referredBy: row.referredBy,
    admissionType: row.admissionType,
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
    dischargeStatus: row.dischargeStatus,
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
  input: Partial<Omit<CreateAdmissionInput, 'patientName' | 'patientId' | 'admissionDate'>>,
): Omit<
  Prisma.PatientAdmissionUncheckedCreateInput,
  'patientName' | 'patientId' | 'admissionDate' | 'createdById' | 'updatedById'
> {
  return {
    ...(input.fatherName !== undefined ? { fatherName: input.fatherName } : {}),
    ...(input.age !== undefined ? { age: input.age } : {}),
    ...(input.gender !== undefined ? { gender: input.gender } : {}),
    ...(input.dateOfBirth !== undefined
      ? { dateOfBirth: parseDateOnlyInput(input.dateOfBirth) }
      : {}),
    ...(input.mobileNumber !== undefined ? { mobileNumber: input.mobileNumber } : {}),
    ...(input.fullAddress !== undefined ? { fullAddress: input.fullAddress } : {}),
    ...(input.occupation !== undefined ? { occupation: input.occupation } : {}),
    ...(input.maritalStatus !== undefined ? { maritalStatus: input.maritalStatus } : {}),
    ...(input.emergencyContactNumber !== undefined
      ? { emergencyContactNumber: input.emergencyContactNumber }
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
    ...(input.dischargeStatus !== undefined
      ? { dischargeStatus: input.dischargeStatus }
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
        dischargeStatus: true,
      },
      orderBy: [{ patientName: 'asc' }],
      take: query.limit,
    });

    return rows.map((row) => ({
      patientName: row.patientName,
      patientId: row.patientId,
      admissionDate: row.admissionDate.toISOString().slice(0, 10),
      dischargeStatus: row.dischargeStatus,
    }));
  }

  async listAdmissions(query: ListAdmissionsQuery): Promise<{
    items: PatientAdmissionListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const search = query.search?.trim();
    const dischargeStatus = query.dischargeStatus?.trim();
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
              { mobileNumber: { contains: search, mode: 'insensitive' } },
              { fatherName: { contains: search, mode: 'insensitive' } },
              { assignedCounsellor: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(dischargeStatus
        ? { dischargeStatus: { equals: dischargeStatus, mode: 'insensitive' } }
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
          mobileNumber: true,
          emergencyContactNumber: true,
          admissionType: true,
          mainAddiction: true,
          assignedCounsellor: true,
          assignedRoomBedNo: true,
          reasonForAdmission: true,
          dischargeStatus: true,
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
        mobileNumber: row.mobileNumber,
        emergencyContactNumber: row.emergencyContactNumber,
        admissionType: row.admissionType,
        mainAddiction: row.mainAddiction,
        assignedCounsellor: row.assignedCounsellor,
        assignedRoomBedNo: row.assignedRoomBedNo,
        reasonForAdmission: row.reasonForAdmission,
        dischargeStatus: row.dischargeStatus,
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
    const commonData = buildAdmissionDataPayload(input);

    try {
      const updated = await this.prisma.patientAdmission.update({
        where: { patientName: existing.patientName },
        data: {
          ...(input.patientName !== undefined
            ? { patientName: input.patientName.trim() }
            : {}),
          ...(input.patientId !== undefined
            ? { patientId: input.patientId.trim() }
            : {}),
          ...(input.admissionDate !== undefined
            ? { admissionDate: new Date(`${input.admissionDate}T00:00:00.000Z`) }
            : {}),
          ...commonData,
          updatedById: actor.id,
        },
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
