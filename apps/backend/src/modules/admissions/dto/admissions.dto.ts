import { z } from 'zod';

const ISO_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalTrimmedString = (maxLength: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed.length === 0 ? null : trimmed;
      }
      return val;
    },
    z.string().max(maxLength).nullable().optional(),
  );

const optionalInt = (min: number, max: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      if (typeof val === 'string') {
        const parsed = Number(val.trim());
        return Number.isNaN(parsed) ? val : parsed;
      }
      return val;
    },
    z.number().int().min(min).max(max).nullable().optional(),
  );

const optionalDateOnly = () =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed.length === 0 ? null : trimmed;
      }
      return val;
    },
    z
      .string()
      .refine((s) => ISO_DATE_ONLY_REGEX.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00.000Z`)), {
        message: 'Date must be formatted as YYYY-MM-DD.',
      })
      .nullable()
      .optional(),
  );

const requiredDateOnly = z
  .string()
  .trim()
  .refine((s) => ISO_DATE_ONLY_REGEX.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00.000Z`)), {
    message: 'Admission Date must be formatted as YYYY-MM-DD.',
  });

const dateOnlyValueSchema = z
  .string()
  .trim()
  .refine(
    (s) =>
      ISO_DATE_ONLY_REGEX.test(s) &&
      !Number.isNaN(Date.parse(`${s}T00:00:00.000Z`)),
    {
      message: 'Date must be formatted as YYYY-MM-DD.',
    },
  );

export const previousTreatmentPeriodSchema = z
  .object({
    admissionDate: dateOnlyValueSchema,
    dischargeDate: dateOnlyValueSchema,
    totalTreatmentDays: optionalInt(0, 36500),
    reasonForDischarge: optionalTrimmedString(4000),
  })
  .refine((item) => item.dischargeDate >= item.admissionDate, {
    message:
      'Previous treatment Discharge Date cannot be earlier than its Admission Date.',
  });

export interface PreviousTreatmentPeriodView {
  admissionDate: string;
  dischargeDate: string;
  totalTreatmentDays: number | null;
  reasonForDischarge: string | null;
}

export const restoreAdmissionArchiveSchema = z
  .object({
    // Owner-approved §3.2: Neither option may be selected automatically.
    mode: z.enum(['readmission', 'exact'], {
      message:
        'Explicitly select a restore method: "exact" or "readmission".',
    }),
    // Owner-approved §3.3: Admin manually selects the readmission date (IST YYYY-MM-DD).
    readmissionDate: optionalDateOnly(),
    // Owner-approved §7: Allergies carry forward and require explicit confirmation on readmission.
    allergiesConfirmed: z.boolean().optional(),
    // Owner-approved §7: Optional new room/bed & counsellor assignment on readmission.
    assignedRoomBedNo: optionalTrimmedString(60),
    assignedCounsellor: optionalTrimmedString(160),
  })
  .superRefine((val, ctx) => {
    if (val.mode === 'readmission' && !val.readmissionDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['readmissionDate'],
        message:
          'A manual Readmission Date (YYYY-MM-DD) is required when restoring as readmission.',
      });
    }
  });

export type RestoreAdmissionArchiveInput = z.infer<
  typeof restoreAdmissionArchiveSchema
>;

function computeInclusiveDaysBetween(
  admissionDateIso: string,
  dischargeDateIso: string,
): number | null {
  const admMs = Date.parse(`${admissionDateIso}T00:00:00.000Z`);
  const disMs = Date.parse(`${dischargeDateIso}T00:00:00.000Z`);
  if (Number.isNaN(admMs) || Number.isNaN(disMs) || disMs < admMs) return null;
  const days = Math.round((disMs - admMs) / 86_400_000) + 1;
  return days >= 1 && days <= 36500 ? days : null;
}

function toIsoDateSlice(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const prefix = trimmed.slice(0, 10);
    if (
      ISO_DATE_ONLY_REGEX.test(prefix) &&
      !Number.isNaN(Date.parse(`${prefix}T00:00:00.000Z`))
    ) {
      return prefix;
    }
  }
  return null;
}

export function normalizePreviousTreatmentPeriods(
  raw: unknown,
): PreviousTreatmentPeriodView[] {
  let candidate: unknown = raw;
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(candidate)) {
    return [];
  }
  const normalized: PreviousTreatmentPeriodView[] = [];
  for (const item of candidate) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const admissionDate = toIsoDateSlice(obj.admissionDate);
    const dischargeDate = toIsoDateSlice(obj.dischargeDate);
    if (admissionDate && dischargeDate) {
      const rawDays = obj.totalTreatmentDays;
      const totalTreatmentDays =
        typeof rawDays === 'number' && Number.isFinite(rawDays)
          ? Math.trunc(rawDays)
          : typeof rawDays === 'string' && rawDays.trim() !== ''
            ? Number.isFinite(Number(rawDays.trim()))
              ? Math.trunc(Number(rawDays.trim()))
              : computeInclusiveDaysBetween(admissionDate, dischargeDate)
            : computeInclusiveDaysBetween(admissionDate, dischargeDate);
      const reasonForDischarge =
        typeof obj.reasonForDischarge === 'string' &&
        obj.reasonForDischarge.trim().length > 0
          ? obj.reasonForDischarge.trim()
          : null;
      normalized.push({
        admissionDate,
        dischargeDate,
        totalTreatmentDays,
        reasonForDischarge,
      });
    }
  }
  return normalized;
}

export function appendPreviousTreatmentPeriod(
  existing: unknown,
  entry: {
    admissionDate: string;
    dischargeDate: string;
    totalTreatmentDays?: number | null;
    reasonForDischarge?: string | null;
  },
): PreviousTreatmentPeriodView[] {
  const list = normalizePreviousTreatmentPeriods(existing);
  const admissionDate = toIsoDateSlice(entry.admissionDate);
  const dischargeDate = toIsoDateSlice(entry.dischargeDate);
  if (!admissionDate || !dischargeDate) {
    return list;
  }
  const alreadyExists = list.some(
    (item) =>
      item.admissionDate === admissionDate &&
      item.dischargeDate === dischargeDate,
  );
  if (!alreadyExists) {
    const totalTreatmentDays =
      typeof entry.totalTreatmentDays === 'number' &&
      Number.isFinite(entry.totalTreatmentDays)
        ? Math.trunc(entry.totalTreatmentDays)
        : computeInclusiveDaysBetween(admissionDate, dischargeDate);
    const reasonForDischarge =
      typeof entry.reasonForDischarge === 'string' &&
      entry.reasonForDischarge.trim().length > 0
        ? entry.reasonForDischarge.trim()
        : null;
    list.push({
      admissionDate,
      dischargeDate,
      totalTreatmentDays,
      reasonForDischarge,
    });
  }
  return list;
}

const optionalPreviousTreatmentPeriods = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    return val;
  },
  z.array(previousTreatmentPeriodSchema).max(100).nullable().optional(),
);

export const ADMISSION_STATUS_VALUES = [
  'Admitted',
  'Active',
  'Follow-Up',
  'Discharged',
] as const;

export type AdmissionStatusValue = (typeof ADMISSION_STATUS_VALUES)[number];

const optionalGuardianEmail = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed.length === 0 ? null : trimmed;
    }
    return val;
  },
  z
    .string()
    .max(255, 'Guardian email must be at most 255 characters.')
    .email('Provide a valid guardian email address.')
    .nullable()
    .optional(),
);

const optionalAdmissionFields = {
  // Patient Personal Information
  fatherName: optionalTrimmedString(160),
  age: optionalInt(0, 130),
  gender: optionalTrimmedString(40),
  dateOfBirth: optionalDateOnly(),
  patientMobileNumber: optionalTrimmedString(40),
  fullAddress: optionalTrimmedString(2000),
  occupation: optionalTrimmedString(120),
  maritalStatus: optionalTrimmedString(40),
  guardianName: optionalTrimmedString(160),
  guardianPhoneNumber: optionalTrimmedString(40),
  guardianEmail: optionalGuardianEmail,

  // Admission Information
  admissionTime: optionalTrimmedString(30),
  referredBy: optionalTrimmedString(160),
  admissionType: optionalTrimmedString(80),
  mainAddiction: optionalTrimmedString(160),
  durationOfAddiction: optionalTrimmedString(120),
  previousRehabHistory: optionalTrimmedString(4000),
  reasonForAdmission: optionalTrimmedString(4000),
  assignedCounsellor: optionalTrimmedString(160),
  assignedRoomBedNo: optionalTrimmedString(60),

  // Addiction History
  alcoholConsumptionHistory: optionalTrimmedString(4000),
  drugConsumptionHistory: optionalTrimmedString(4000),
  substanceType: optionalTrimmedString(200),
  dailyConsumptionQuantity: optionalTrimmedString(160),
  consumptionFrequency: optionalTrimmedString(120),
  ageAtFirstUse: optionalInt(0, 130),
  lastConsumptionDate: optionalDateOnly(),
  withdrawalSymptoms: optionalTrimmedString(4000),
  previousRelapseHistory: optionalTrimmedString(4000),
  familyAddictionHistory: optionalTrimmedString(4000),

  // Medical and Psychological History
  previousMedicalIllness: optionalTrimmedString(4000),
  currentMedicalProblems: optionalTrimmedString(4000),
  previousSurgery: optionalTrimmedString(4000),
  currentMedications: optionalTrimmedString(4000),
  allergies: optionalTrimmedString(4000),
  psychiatricHistory: optionalTrimmedString(4000),
  sleepPattern: optionalTrimmedString(160),
  appetite: optionalTrimmedString(160),
  mentalHealthAssessment: optionalTrimmedString(4000),
  doctorObservations: optionalTrimmedString(4000),
  emergencyMedicalNotes: optionalTrimmedString(4000),

  // Treatment and Counselling Records
  initialAssessmentDate: optionalDateOnly(),
  individualCounsellingSessions: optionalTrimmedString(4000),
  familyCounsellingSessions: optionalTrimmedString(4000),
  psychiatristConsultation: optionalTrimmedString(4000),
  generalPhysicianConsultation: optionalTrimmedString(4000),
  dailyProgressReport: optionalTrimmedString(8000),
  behaviouralObservations: optionalTrimmedString(4000),
  treatmentPlan: optionalTrimmedString(4000),
  medicationRecords: optionalTrimmedString(4000),
  recoveryProgress: optionalTrimmedString(4000),

  // Discharge Information
  dischargeDate: optionalDateOnly(),
  totalTreatmentDays: optionalInt(0, 36500),
  reasonForDischarge: optionalTrimmedString(4000),
  counsellorFinalRemarks: optionalTrimmedString(4000),
  doctorFinalRemarks: optionalTrimmedString(4000),
  followUpAppointmentDate: optionalDateOnly(),
  aftercarePlan: optionalTrimmedString(4000),
  familyHandoverDetails: optionalTrimmedString(4000),
  previousTreatmentPeriods: optionalPreviousTreatmentPeriods,
};

export const createAdmissionSchema = z.object({
  patientName: z
    .string()
    .trim()
    .min(2, 'Patient Full Name must be at least 2 characters.')
    .max(160, 'Patient Full Name must be at most 160 characters.'),
  patientId: optionalTrimmedString(60),
  admissionDate: requiredDateOnly,
  admissionStatus: z.enum(ADMISSION_STATUS_VALUES).default('Admitted'),
  ...optionalAdmissionFields,
});

export type CreateAdmissionInput = z.infer<typeof createAdmissionSchema>;

export const updateAdmissionSchema = z
  .object({
    patientName: z
      .string()
      .trim()
      .min(2, 'Patient Full Name must be at least 2 characters.')
      .max(160, 'Patient Full Name must be at most 160 characters.')
      .optional(),
    patientId: z
      .string()
      .trim()
      .min(1, 'Patient ID cannot be empty.')
      .max(60)
      .optional(),
    admissionDate: requiredDateOnly.optional(),
    admissionStatus: z.enum(ADMISSION_STATUS_VALUES).optional(),
    ...optionalAdmissionFields,
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

export type UpdateAdmissionInput = z.infer<typeof updateAdmissionSchema>;

export const listAdmissionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  admissionStatus: z.string().trim().max(80).optional(),
  admissionType: z.string().trim().max(80).optional(),
  fromDate: optionalDateOnly(),
  toDate: optionalDateOnly(),
});

export type ListAdmissionsQuery = z.infer<typeof listAdmissionsQuerySchema>;

export const admissionSuggestionsQuerySchema = z.object({
  q: z.string().trim().max(160).default(''),
  limit: z.coerce.number().int().min(1).max(15).default(15),
  includeArchived: z
    .preprocess((val) => {
      if (typeof val === 'boolean') return val;
      if (typeof val === 'string') {
        const norm = val.trim().toLowerCase();
        return norm === 'true' || norm === '1';
      }
      return false;
    }, z.boolean())
    .default(false),
});

export type AdmissionSuggestionsQuery = z.infer<
  typeof admissionSuggestionsQuerySchema
>;

export const admissionExportQuerySchema = z.object({
  format: z.enum(['txt', 'docx']).default('txt'),
});

export type AdmissionExportQuery = z.infer<typeof admissionExportQuerySchema>;

export const patientNameParamSchema = z
  .string()
  .trim()
  .min(2, 'Invalid patient name.')
  .max(160, 'Invalid patient name.');

export interface AdmissionSuggestionView {
  patientName: string;
  patientId: string;
  admissionDate: string;
  admissionStatus: string;
  guardianEmail?: string | null;
  guardianEmailVerified?: boolean;
  statementEmailExcluded?: boolean;
  isArchived?: boolean;
}

export interface PatientAdmissionListItemView {
  patientName: string;
  patientId: string;
  fatherName: string | null;
  age: number | null;
  gender: string | null;
  admissionDate: string;
  patientMobileNumber: string | null;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  guardianEmail: string | null;
  guardianEmailVerified: boolean;
  statementEmailExcluded: boolean;
  patientPhotoUrl: string | null;
  admissionType: string | null;
  admissionStatus: string;
  mainAddiction: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  reasonForAdmission: string | null;
  needsDateReview: boolean;
  dateReviewNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientAdmissionDetailView {
  patientName: string;
  patientId: string;
  fatherName: string | null;
  age: number | null;
  gender: string | null;
  dateOfBirth: string | null;
  patientMobileNumber: string | null;
  fullAddress: string | null;
  occupation: string | null;
  maritalStatus: string | null;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  guardianEmail: string | null;
  guardianEmailVerified: boolean;
  guardianEmailVerifiedAt: string | null;
  guardianEmailVerificationNote: string | null;
  statementEmailExcluded: boolean;
  statementEmailExclusionReason: string | null;
  lastSettledCutoffAt: string | null;
  needsDateReview: boolean;
  dateReviewNote: string | null;
  patientPhotoUrl: string | null;
  admissionDate: string;
  admissionTime: string | null;
  referredBy: string | null;
  admissionType: string | null;
  admissionStatus: string;
  mainAddiction: string | null;
  durationOfAddiction: string | null;
  previousRehabHistory: string | null;
  reasonForAdmission: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  alcoholConsumptionHistory: string | null;
  drugConsumptionHistory: string | null;
  substanceType: string | null;
  dailyConsumptionQuantity: string | null;
  consumptionFrequency: string | null;
  ageAtFirstUse: number | null;
  lastConsumptionDate: string | null;
  withdrawalSymptoms: string | null;
  previousRelapseHistory: string | null;
  familyAddictionHistory: string | null;
  previousMedicalIllness: string | null;
  currentMedicalProblems: string | null;
  previousSurgery: string | null;
  currentMedications: string | null;
  allergies: string | null;
  psychiatricHistory: string | null;
  sleepPattern: string | null;
  appetite: string | null;
  mentalHealthAssessment: string | null;
  doctorObservations: string | null;
  emergencyMedicalNotes: string | null;
  initialAssessmentDate: string | null;
  individualCounsellingSessions: string | null;
  familyCounsellingSessions: string | null;
  psychiatristConsultation: string | null;
  generalPhysicianConsultation: string | null;
  dailyProgressReport: string | null;
  behaviouralObservations: string | null;
  treatmentPlan: string | null;
  medicationRecords: string | null;
  recoveryProgress: string | null;
  dischargeDate: string | null;
  totalTreatmentDays: number | null;
  reasonForDischarge: string | null;
  counsellorFinalRemarks: string | null;
  doctorFinalRemarks: string | null;
  followUpAppointmentDate: string | null;
  aftercarePlan: string | null;
  familyHandoverDetails: string | null;
  previousTreatmentPeriods: PreviousTreatmentPeriodView[];
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export const verifyGuardianEmailSchema = z.object({
  verified: z.boolean().default(true),
  note: z
    .string()
    .trim()
    .min(3, 'Verification note must be at least 3 characters')
    .max(300, 'Verification note must not exceed 300 characters'),
});

export type VerifyGuardianEmailInput = z.infer<typeof verifyGuardianEmailSchema>;

export const updateGuardianEmailPreferencesSchema = z
  .object({
    statementEmailExcluded: z.boolean(),
    reason: z
      .string()
      .trim()
      .max(300, 'Exclusion reason must not exceed 300 characters')
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.statementEmailExcluded &&
      (!val.reason || val.reason.trim().length < 3)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message:
          'Exclusion reason must be at least 3 characters when excluding guardian statement emails.',
      });
    }
  });

export type UpdateGuardianEmailPreferencesInput = z.infer<
  typeof updateGuardianEmailPreferencesSchema
>;

export const archiveUuidParamSchema = z.uuid({
  message: 'Valid archive UUID identifier is required.',
});

export const archiveAdmissionSchema = z.object({
  dischargeDate: optionalDateOnly(),
  note: z.string().trim().max(300).optional(),
});

export type ArchiveAdmissionInput = z.infer<typeof archiveAdmissionSchema>;

export const listAdmissionArchivesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  archiveStatus: z
    .enum([
      'PENDING',
      'ARCHIVING',
      'ARCHIVED',
      'FAILED',
      'RESTORE_PENDING',
      'RESTORED',
    ])
    .optional(),
});

export type ListAdmissionArchivesQuery = z.infer<
  typeof listAdmissionArchivesQuerySchema
>;

export interface AdmissionArchiveListItemView {
  id: string;
  episodeId?: string | null;
  episodeSequence?: number | null;
  patientId: string;
  patientName: string;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  admissionDate: string;
  dischargeDate: string;
  archiveStatus: string;
  archiveFormatVersion: string;
  archivedAt: string | null;
  restoredAt: string | null;
  updatedAt: string;
  errorMessage?: string | null;
  b2CleanupPending?: boolean;
  b2CleanupFailed?: boolean;
}

export const ARCHIVE_OPERATION_TYPE_VALUES = [
  'ARCHIVE',
  'EXACT_RESTORE',
  'READMISSION_RESTORE',
  'B2_CLEANUP',
  'RECONCILE',
] as const;

export const ARCHIVE_OPERATION_STATUS_VALUES = [
  'PENDING',
  'PROCESSING',
  'ARCHIVED',
  'RESTORE_PENDING',
  'RESTORED',
  'CLEANUP_PENDING',
  'COMPLETED',
  'FAILED',
] as const;

export const listArchiveOperationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  operationType: z.enum(ARCHIVE_OPERATION_TYPE_VALUES).optional(),
  status: z.enum(ARCHIVE_OPERATION_STATUS_VALUES).optional(),
  fromDate: optionalDateOnly(),
  toDate: optionalDateOnly(),
});

export type ListArchiveOperationsQuery = z.infer<
  typeof listArchiveOperationsQuerySchema
>;

export interface ArchiveOperationListItemView {
  id: string;
  archiveId: string | null;
  episodeId: string | null;
  episodeSequence: number | null;
  patientId: string;
  patientName: string;
  operationType: (typeof ARCHIVE_OPERATION_TYPE_VALUES)[number];
  status: (typeof ARCHIVE_OPERATION_STATUS_VALUES)[number];
  stage: string;
  initiatedById: string | null;
  initiatedByEmail: string | null;
  initiatedAt: string;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  retryCount: number;
  maxAttempts: number;
  b2UploadStatus: string | null;
  b2DeleteStatus: string | null;
  dbStatus: string | null;
  readmissionDate: string | null;
  failureReason: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArchiveOperationDetailView
  extends ArchiveOperationListItemView {
  orphanedB2Keys: string[];
  metadataJson: Record<string, unknown> | null;
}

export interface FinanceRestoreSummaryView {
  archivesFound: number;
  archivedTransactionsCount: number;
  liveTransactionsBeforeCount: number;
  insertedCount: number;
  skippedDuplicateCount: number;
  totalTransactionsAfterCount: number;
  balanceDueInr: number;
  advanceInr: number;
  completedPaidInr: number;
  refundedTotalInr: number;
  sourceKeys: string[];
  statementsCount?: number;
  emailDeliveriesCount?: number;
  historicalPdfsAvailable?: false;
}
