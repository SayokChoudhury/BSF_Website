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

const optionalAdmissionFields = {
  // Patient Personal Information
  fatherName: optionalTrimmedString(160),
  age: optionalInt(0, 130),
  gender: optionalTrimmedString(40),
  dateOfBirth: optionalDateOnly(),
  mobileNumber: optionalTrimmedString(40),
  fullAddress: optionalTrimmedString(2000),
  occupation: optionalTrimmedString(120),
  maritalStatus: optionalTrimmedString(40),
  emergencyContactNumber: optionalTrimmedString(40),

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
  dischargeStatus: optionalTrimmedString(80),
  reasonForDischarge: optionalTrimmedString(4000),
  counsellorFinalRemarks: optionalTrimmedString(4000),
  doctorFinalRemarks: optionalTrimmedString(4000),
  followUpAppointmentDate: optionalDateOnly(),
  aftercarePlan: optionalTrimmedString(4000),
  familyHandoverDetails: optionalTrimmedString(4000),
};

export const createAdmissionSchema = z.object({
  patientName: z
    .string()
    .trim()
    .min(2, 'Patient Full Name must be at least 2 characters.')
    .max(160, 'Patient Full Name must be at most 160 characters.'),
  patientId: optionalTrimmedString(60),
  admissionDate: requiredDateOnly,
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
  dischargeStatus: z.string().trim().max(80).optional(),
  admissionType: z.string().trim().max(80).optional(),
  fromDate: optionalDateOnly(),
  toDate: optionalDateOnly(),
});

export type ListAdmissionsQuery = z.infer<typeof listAdmissionsQuerySchema>;

export const admissionSuggestionsQuerySchema = z.object({
  q: z.string().trim().max(160).default(''),
  limit: z.coerce.number().int().min(1).max(15).default(15),
});

export type AdmissionSuggestionsQuery = z.infer<
  typeof admissionSuggestionsQuerySchema
>;

export const admissionExportQuerySchema = z.object({
  format: z.enum(['txt', 'docx', 'csv']).default('txt'),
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
  dischargeStatus: string | null;
}

export interface PatientAdmissionListItemView {
  patientName: string;
  patientId: string;
  fatherName: string | null;
  age: number | null;
  gender: string | null;
  admissionDate: string;
  mobileNumber: string | null;
  emergencyContactNumber: string | null;
  admissionType: string | null;
  mainAddiction: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  reasonForAdmission: string | null;
  dischargeStatus: string | null;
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
  mobileNumber: string | null;
  fullAddress: string | null;
  occupation: string | null;
  maritalStatus: string | null;
  emergencyContactNumber: string | null;
  admissionDate: string;
  admissionTime: string | null;
  referredBy: string | null;
  admissionType: string | null;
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
  dischargeStatus: string | null;
  reasonForDischarge: string | null;
  counsellorFinalRemarks: string | null;
  doctorFinalRemarks: string | null;
  followUpAppointmentDate: string | null;
  aftercarePlan: string | null;
  familyHandoverDetails: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}
