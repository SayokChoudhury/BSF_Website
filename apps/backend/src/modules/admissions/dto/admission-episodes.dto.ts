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
      .refine(
        (s) =>
          ISO_DATE_ONLY_REGEX.test(s) &&
          !Number.isNaN(Date.parse(`${s}T00:00:00.000Z`)),
        { message: 'Date must be formatted as YYYY-MM-DD.' },
      )
      .nullable()
      .optional(),
  );

const requiredDateOnly = z
  .string()
  .trim()
  .refine(
    (s) =>
      ISO_DATE_ONLY_REGEX.test(s) &&
      !Number.isNaN(Date.parse(`${s}T00:00:00.000Z`)),
    { message: 'Date must be formatted as YYYY-MM-DD.' },
  );

export const EPISODE_STATUS_VALUES = [
  'Admitted',
  'Active',
  'Follow-Up',
  'Discharged',
] as const;

export const EPISODE_COHORT_VALUES = [
  'all',
  'current',
  'archived',
  'multi_episode',
] as const;

export const clinicalSnapshotSchema = z
  .record(z.string(), z.unknown())
  .nullable()
  .optional();

export const createEpisodeSchema = z
  .object({
    admissionDate: requiredDateOnly,
    dischargeDate: optionalDateOnly(),
    admissionStatus: z.enum(EPISODE_STATUS_VALUES).default('Discharged'),
    totalTreatmentDays: optionalInt(0, 36500),
    reasonForDischarge: optionalTrimmedString(4000),
    assignedCounsellor: optionalTrimmedString(160),
    assignedRoomBedNo: optionalTrimmedString(60),
    admissionType: optionalTrimmedString(80),
    mainAddiction: optionalTrimmedString(160),
    reasonForAdmission: optionalTrimmedString(4000),
    counsellorFinalRemarks: optionalTrimmedString(4000),
    doctorFinalRemarks: optionalTrimmedString(4000),
    followUpAppointmentDate: optionalDateOnly(),
    aftercarePlan: optionalTrimmedString(4000),
    familyHandoverDetails: optionalTrimmedString(4000),
    medicationRecords: optionalTrimmedString(8000),
    clinicalSnapshotJson: clinicalSnapshotSchema,
  })
  .superRefine((val, ctx) => {
    if (
      val.admissionStatus === 'Discharged' &&
      !val.dischargeDate
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['dischargeDate'],
        message: 'Discharge Date is required for a Discharged episode.',
      });
    }
    if (val.dischargeDate && val.dischargeDate < val.admissionDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['dischargeDate'],
        message: 'Discharge Date cannot be earlier than Admission Date.',
      });
    }
  });

export type CreateEpisodeInput = z.infer<typeof createEpisodeSchema>;

export const updateEpisodeSchema = z
  .object({
    admissionDate: requiredDateOnly.optional(),
    dischargeDate: optionalDateOnly(),
    admissionStatus: z.enum(EPISODE_STATUS_VALUES).optional(),
    totalTreatmentDays: optionalInt(0, 36500),
    reasonForDischarge: optionalTrimmedString(4000),
    assignedCounsellor: optionalTrimmedString(160),
    assignedRoomBedNo: optionalTrimmedString(60),
    admissionType: optionalTrimmedString(80),
    mainAddiction: optionalTrimmedString(160),
    reasonForAdmission: optionalTrimmedString(4000),
    counsellorFinalRemarks: optionalTrimmedString(4000),
    doctorFinalRemarks: optionalTrimmedString(4000),
    followUpAppointmentDate: optionalDateOnly(),
    aftercarePlan: optionalTrimmedString(4000),
    familyHandoverDetails: optionalTrimmedString(4000),
    medicationRecords: optionalTrimmedString(8000),
    clinicalSnapshotJson: clinicalSnapshotSchema,
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one episode field to update.',
  });

export type UpdateEpisodeInput = z.infer<typeof updateEpisodeSchema>;

export const listEpisodesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  patientId: z.string().trim().max(60).optional(),
  admissionStatus: z.string().trim().max(80).optional(),
  cohort: z.enum(EPISODE_COHORT_VALUES).default('all'),
  isHistorical: z
    .preprocess((val) => {
      if (val === undefined || val === null || val === '') return undefined;
      if (typeof val === 'boolean') return val;
      if (typeof val === 'string') {
        const norm = val.trim().toLowerCase();
        if (norm === 'true' || norm === '1') return true;
        if (norm === 'false' || norm === '0') return false;
      }
      return undefined;
    }, z.boolean().optional()),
});

export type ListEpisodesQuery = z.infer<typeof listEpisodesQuerySchema>;

export const patientIdParamSchema = z
  .string()
  .trim()
  .min(2, 'Invalid patient ID.')
  .max(60, 'Invalid patient ID.');

export const episodeUuidParamSchema = z.uuid({
  message: 'Valid episode UUID identifier is required.',
});

export interface AdmissionEpisodeView {
  id: string;
  patientAccountId: string;
  patientId: string;
  patientName: string;
  admissionDate: string;
  dischargeDate: string | null;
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
  followUpAppointmentDate: string | null;
  aftercarePlan: string | null;
  familyHandoverDetails: string | null;
  medicationRecords: string | null;
  clinicalSnapshotJson: Record<string, unknown> | null;
  hasArchiveRecord: boolean;
  archiveId: string | null;
  archiveStatus: string | null;
  isPatientArchived: boolean;
  totalPatientEpisodes: number;
  linkedTransactionsCount: number;
  linkedTransactionsTotalInr: number;
  linkedStatementsCount: number;
  overlappingStatementsCount: number;
  patientBalanceDueInr: number;
  patientAdvanceInr: number;
  createdAt: string;
  updatedAt: string;
}

export interface PatientEpisodesResponse {
  patient: {
    patientAccountId: string;
    patientId: string;
    patientName: string;
    admissionStatus: string;
    admissionDate: string;
    dischargeDate: string | null;
    isArchived: boolean;
    totalEpisodes: number;
    historicalEpisodesCount: number;
  };
  episodes: AdmissionEpisodeView[];
}

export interface EpisodeSyncSummaryResponse {
  patientsScanned: number;
  activePatientsScanned: number;
  archivesScanned: number;
  archivesFailed: number;
  episodesCreated: number;
  episodesUpdated: number;
  patientsResequenced: number;
  warnings: string[];
}

export interface DeleteEpisodeResponse {
  deleted: true;
  completed?: boolean;
  cleanupPending?: boolean;
  cleanupWarnings?: string[];
  deletedEntirePatient?: boolean;
  id: string;
  patientId: string;
  patientName: string;
  deletedEpisodeSequence: number;
  remainingEpisodesCount: number;
  deletedTransactionsCount: number;
  deletedStatementsCount?: number;
  deletedPdfObjectsCount?: number;
  prunedFinanceArchivesCount?: number;
  promotedEpisodeId?: string | null;
}

export const deleteEpisodeBodySchema = z
  .object({
    confirmPatientName: z.string().trim().min(1).max(160).optional(),
    acknowledged: z.boolean().optional(),
  })
  .strict()
  .optional();

export type DeleteEpisodeBodyInput = z.infer<typeof deleteEpisodeBodySchema>;
