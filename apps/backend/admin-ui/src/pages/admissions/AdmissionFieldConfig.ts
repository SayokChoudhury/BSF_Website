import { getTodayIstDateInput } from '@/lib/ist-date';
import type { PatientAdmissionDetailView } from '@/types/step42b';

export type AdmissionEditableKey = Exclude<
  keyof PatientAdmissionDetailView,
  | 'createdById'
  | 'updatedById'
  | 'createdAt'
  | 'updatedAt'
  | 'patientPhotoUrl'
  | 'guardianEmailVerified'
  | 'guardianEmailVerifiedAt'
  | 'guardianEmailVerificationNote'
  | 'statementEmailExcluded'
  | 'statementEmailExclusionReason'
  | 'lastSettledCutoffAt'
  | 'previousTreatmentPeriods'
>;

export interface AdmissionFieldDef {
  key: AdmissionEditableKey;
  label: string;
  inputType: 'text' | 'number' | 'date' | 'email' | 'textarea' | 'select';
  options?: readonly string[];
  emptyOptionLabel?: string;
  requiredOnCreate?: boolean;
  placeholder?: string;
  helperText?: string;
  fullWidth?: boolean;
}

export interface AdmissionSectionDef {
  id: string;
  number: string;
  title: string;
  badge: string;
  description: string;
  fields: readonly AdmissionFieldDef[];
}

export const ADMISSION_SECTIONS: readonly AdmissionSectionDef[] = [
  {
    id: 'personal',
    number: '01',
    title: 'Patient Personal Information',
    badge: 'Required',
    description:
      'Primary demographic & residential identification. Patient Full Name (PATIENT_NAME) is the unique primary key.',
    fields: [
      {
        key: 'patientId',
        label: 'Patient ID',
        inputType: 'text',
        placeholder: 'Auto-generated (e.g. BSF-PAT-2026-0001) if blank',
      },
      {
        key: 'patientName',
        label: 'Patient Full Name',
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'Full legal name (Primary Key)',
        helperText:
          'Unique key (case-insensitive). For a different patient with the same name, add a qualifier (e.g. father’s name or "(2)").',
      },
      { key: 'fatherName', label: "Father's Name", inputType: 'text' },
      {
        key: 'age',
        label: 'Age',
        inputType: 'number',
        helperText: 'Auto-calculated from Date of Birth when provided.',
      },
      {
        key: 'gender',
        label: 'Gender',
        inputType: 'select',
        emptyOptionLabel: 'Select gender',
        options: ['Male', 'Female', 'Others'],
      },
      { key: 'dateOfBirth', label: 'Date of Birth', inputType: 'date' },
      { key: 'patientMobileNumber', label: 'Patient Mobile Number', inputType: 'text', placeholder: '+91 ...' },
      {
        key: 'guardianName',
        label: 'Guardian Name',
        inputType: 'text',
        placeholder: 'Full name of guardian / next of kin',
      },
      {
        key: 'guardianPhoneNumber',
        label: 'Guardian Phone Number',
        inputType: 'text',
        placeholder: '+91 ...',
      },
      {
        key: 'guardianEmail',
        label: 'Guardian Email Address',
        inputType: 'email',
        placeholder: 'guardian@example.com',
      },
      { key: 'occupation', label: 'Occupation', inputType: 'text' },
      {
        key: 'maritalStatus',
        label: 'Marital Status',
        inputType: 'select',
        emptyOptionLabel: 'Select marital status',
        options: [
          'Unmarried',
          'Married',
          'Divorced',
          'Widowed / Widower',
          'Separated',
        ],
      },
      {
        key: 'fullAddress',
        label: 'Full Address',
        inputType: 'textarea',
        fullWidth: true,
      },
    ],
  },
  {
    id: 'admission',
    number: '02',
    title: 'Admission Information',
    badge: 'Intake',
    description: 'Intake schedule, referral source, substance profile, and facility assignment.',
    fields: [
      {
        key: 'admissionDate',
        label: 'Admission Date',
        inputType: 'date',
        requiredOnCreate: true,
      },
      { key: 'admissionTime', label: 'Admission Time', inputType: 'text', placeholder: 'e.g. 10:30 AM' },
      { key: 'referredBy', label: 'Referred By', inputType: 'text' },
      {
        key: 'admissionType',
        label: 'Admission Type',
        inputType: 'select',
        emptyOptionLabel: 'Select admission type',
        options: ['Voluntary', 'Family-Assisted', 'Medical Detox', 'Outpatient'],
      },
      {
        key: 'admissionStatus',
        label: 'Admission Status',
        inputType: 'select',
        requiredOnCreate: true,
        emptyOptionLabel: 'Select admission status',
        options: ['Admitted', 'Active', 'Follow-Up', 'Discharged'],
      },
      { key: 'mainAddiction', label: 'Main Addiction', inputType: 'text' },
      { key: 'durationOfAddiction', label: 'Duration of Addiction', inputType: 'text' },
      { key: 'assignedCounsellor', label: 'Assigned Counsellor', inputType: 'text' },
      { key: 'assignedRoomBedNo', label: 'Assigned Room / Bed No.', inputType: 'text' },
      {
        key: 'previousRehabHistory',
        label: 'Previous Rehabilitation History',
        inputType: 'textarea',
        fullWidth: true,
      },
      {
        key: 'reasonForAdmission',
        label: 'Reason for Admission',
        inputType: 'textarea',
        fullWidth: true,
      },
    ],
  },
  {
    id: 'addiction',
    number: '03',
    title: 'Addiction History',
    badge: 'History',
    description: 'Substance consumption timeline, frequency, withdrawal, and relapse background.',
    fields: [
      { key: 'substanceType', label: 'Type of substance used', inputType: 'text' },
      { key: 'dailyConsumptionQuantity', label: 'Daily consumption quantity (if known)', inputType: 'text' },
      { key: 'consumptionFrequency', label: 'Frequency of consumption', inputType: 'text' },
      { key: 'ageAtFirstUse', label: 'Age at first use', inputType: 'number' },
      { key: 'lastConsumptionDate', label: 'Last consumption date', inputType: 'date' },
      { key: 'alcoholConsumptionHistory', label: 'Alcohol consumption history', inputType: 'textarea', fullWidth: true },
      { key: 'drugConsumptionHistory', label: 'Drug consumption history', inputType: 'textarea', fullWidth: true },
      { key: 'withdrawalSymptoms', label: 'Withdrawal symptoms', inputType: 'textarea', fullWidth: true },
      { key: 'previousRelapseHistory', label: 'Previous relapse history', inputType: 'textarea', fullWidth: true },
      { key: 'familyAddictionHistory', label: 'Family history of addiction', inputType: 'textarea', fullWidth: true },
    ],
  },
  {
    id: 'medical',
    number: '04',
    title: 'Medical and Psychological History',
    badge: 'Clinical',
    description: 'Physical health, medications, allergies, psychiatric assessment, and doctor observations.',
    fields: [
      { key: 'sleepPattern', label: 'Sleep pattern', inputType: 'text' },
      { key: 'appetite', label: 'Appetite', inputType: 'text' },
      { key: 'previousMedicalIllness', label: 'Previous medical illness', inputType: 'textarea', fullWidth: true },
      { key: 'currentMedicalProblems', label: 'Current medical problems', inputType: 'textarea', fullWidth: true },
      { key: 'previousSurgery', label: 'Previous surgery', inputType: 'textarea', fullWidth: true },
      { key: 'currentMedications', label: 'Current medications', inputType: 'textarea', fullWidth: true },
      { key: 'allergies', label: 'Allergies', inputType: 'textarea', fullWidth: true },
      { key: 'psychiatricHistory', label: 'Psychiatric history', inputType: 'textarea', fullWidth: true },
      { key: 'mentalHealthAssessment', label: 'Mental health assessment', inputType: 'textarea', fullWidth: true },
      { key: "doctorObservations", label: "Doctor's observations", inputType: 'textarea', fullWidth: true },
      { key: 'emergencyMedicalNotes', label: 'Emergency medical notes', inputType: 'textarea', fullWidth: true },
    ],
  },
  {
    id: 'treatment',
    number: '05',
    title: 'Treatment and Counselling Records',
    badge: 'Treatment',
    description: 'Assessments, individual & family therapy sessions, consultations, and progress notes.',
    fields: [
      { key: 'initialAssessmentDate', label: 'Initial assessment date', inputType: 'date' },
      { key: 'individualCounsellingSessions', label: 'Individual counselling sessions', inputType: 'textarea', fullWidth: true },
      { key: 'familyCounsellingSessions', label: 'Family counselling sessions', inputType: 'textarea', fullWidth: true },
      { key: 'psychiatristConsultation', label: 'Psychiatrist consultation', inputType: 'textarea', fullWidth: true },
      { key: 'generalPhysicianConsultation', label: 'General physician consultation', inputType: 'textarea', fullWidth: true },
      { key: 'dailyProgressReport', label: 'Daily progress report', inputType: 'textarea', fullWidth: true },
      { key: 'behaviouralObservations', label: 'Behavioural observations', inputType: 'textarea', fullWidth: true },
      { key: 'treatmentPlan', label: 'Treatment plan', inputType: 'textarea', fullWidth: true },
      { key: 'medicationRecords', label: 'Medication records', inputType: 'textarea', fullWidth: true },
      { key: 'recoveryProgress', label: 'Recovery progress', inputType: 'textarea', fullWidth: true },
    ],
  },
  {
    id: 'discharge',
    number: '06',
    title: 'Discharge Information',
    badge: 'Discharge',
    description: 'Completion summary, clinician final remarks, follow-up schedule, and family handover.',
    fields: [
      { key: 'dischargeDate', label: 'Discharge Date', inputType: 'date' },
      {
        key: 'totalTreatmentDays',
        label: 'Total Treatment Days',
        inputType: 'number',
        helperText:
          'Auto-calculated inclusively from Admission Date to Discharge Date.',
      },
      { key: 'followUpAppointmentDate', label: 'Follow-up Appointment Date', inputType: 'date' },
      { key: 'reasonForDischarge', label: 'Reason for Discharge', inputType: 'textarea', fullWidth: true },
      { key: 'counsellorFinalRemarks', label: "Counsellor's Final Remarks", inputType: 'textarea', fullWidth: true },
      { key: 'doctorFinalRemarks', label: "Doctor's Final Remarks", inputType: 'textarea', fullWidth: true },
      { key: 'aftercarePlan', label: 'Aftercare Plan', inputType: 'textarea', fullWidth: true },
      { key: 'familyHandoverDetails', label: 'Family Handover Details', inputType: 'textarea', fullWidth: true },
    ],
  },
];

export type AdmissionFormValues = Record<AdmissionEditableKey, string>;

const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function parseIsoDateParts(
  value: string | null | undefined,
): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const match = ISO_DATE_ONLY_REGEX.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function calculateAgeFromDateOfBirth(
  dateOfBirth: string | null | undefined,
  referenceDateIso = getTodayIstDateInput(),
): number | null {
  const dob = parseIsoDateParts(dateOfBirth);
  const today = parseIsoDateParts(referenceDateIso);
  if (!dob || !today) return null;

  let age = today.year - dob.year;
  if (
    today.month < dob.month ||
    (today.month === dob.month && today.day < dob.day)
  ) {
    age -= 1;
  }

  if (age < 0 || age > 130) return null;
  return age;
}

export function calculateTotalTreatmentDays(
  admissionDate: string | null | undefined,
  dischargeDate: string | null | undefined,
): number | null {
  const adm = parseIsoDateParts(admissionDate);
  const dis = parseIsoDateParts(dischargeDate);
  if (!adm || !dis) return null;

  const admMs = Date.UTC(adm.year, adm.month - 1, adm.day);
  const disMs = Date.UTC(dis.year, dis.month - 1, dis.day);
  if (disMs < admMs) return null;

  const days = Math.round((disMs - admMs) / MS_PER_DAY) + 1;
  if (days < 1 || days > 36500) return null;
  return days;
}

export function applyAdmissionAutoCalculations(
  values: AdmissionFormValues,
  changedKey?: AdmissionEditableKey,
): AdmissionFormValues {
  let next = values;

  if (changedKey === 'dateOfBirth') {
    const age = calculateAgeFromDateOfBirth(values.dateOfBirth);
    next = { ...next, age: age === null ? '' : String(age) };
  }

  if (
    changedKey === 'dischargeDate' ||
    (changedKey === 'admissionDate' && values.dischargeDate.trim().length > 0)
  ) {
    const days = calculateTotalTreatmentDays(
      values.admissionDate,
      values.dischargeDate,
    );
    next = {
      ...next,
      totalTreatmentDays: days === null ? '' : String(days),
      ...(changedKey === 'dischargeDate' &&
      values.dischargeDate.trim().length > 0
        ? { admissionStatus: 'Discharged' }
        : {}),
    };
  }

  return next;
}

export function createEmptyAdmissionForm(): AdmissionFormValues {
  const today = getTodayIstDateInput();
  const values = {} as AdmissionFormValues;
  for (const sec of ADMISSION_SECTIONS) {
    for (const field of sec.fields) {
      values[field.key] = field.key === 'admissionDate' ? today : '';
    }
  }
  return values;
}

export function admissionDetailToFormValues(
  detail: PatientAdmissionDetailView,
): AdmissionFormValues {
  const values = {} as AdmissionFormValues;
  for (const sec of ADMISSION_SECTIONS) {
    for (const field of sec.fields) {
      const raw = detail[field.key];
      values[field.key] = raw === null || raw === undefined ? '' : String(raw);
    }
  }
  if (!values.age.trim() && values.dateOfBirth.trim()) {
    const age = calculateAgeFromDateOfBirth(values.dateOfBirth);
    if (age !== null) {
      values.age = String(age);
    }
  }
  if (
    !values.totalTreatmentDays.trim() &&
    values.admissionDate.trim() &&
    values.dischargeDate.trim()
  ) {
    const days = calculateTotalTreatmentDays(
      values.admissionDate,
      values.dischargeDate,
    );
    if (days !== null) {
      values.totalTreatmentDays = String(days);
    }
  }
  return values;
}

export function formValuesToApiPayload(
  values: AdmissionFormValues,
  mode: 'create' | 'update',
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const sec of ADMISSION_SECTIONS) {
    for (const field of sec.fields) {
      const raw = (values[field.key] ?? '').trim();
      if (field.key === 'patientId' && mode === 'create' && !raw) {
        continue;
      }
      if (field.key === 'patientId' && mode === 'update') {
        continue;
      }
      if (field.inputType === 'number') {
        if (raw === '') {
          payload[field.key] = mode === 'create' ? null : null;
        } else {
          payload[field.key] = Number(raw);
        }
      } else {
        payload[field.key] = raw === '' ? null : raw;
      }
    }
  }
  return payload;
}
