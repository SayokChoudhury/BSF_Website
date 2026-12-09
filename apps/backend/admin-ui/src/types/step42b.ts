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

export type FinanceTransactionType =
  | 'PAYMENT'
  | 'BILL'
  | 'EXPENSE'
  | 'ADVANCE'
  | 'ADJUSTMENT';

export type FinanceCategory =
  | 'TREATMENT_FEE'
  | 'MEDICINE'
  | 'DOCTOR_VISIT'
  | 'ROOM_BOARD'
  | 'DIAGNOSTICS'
  | 'ADMISSION_ADVANCE'
  | 'OTHER';

export type FinancePaymentMethod =
  | 'CASH'
  | 'UPI'
  | 'BANK_TRANSFER'
  | 'CARD'
  | 'CHEQUE'
  | 'N_A';

export type FinanceTransactionStatus =
  | 'PENDING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUNDED';

export interface FinanceTransactionView {
  id: string;
  patientName: string;
  patientId?: string;
  transactionType: FinanceTransactionType;
  category: FinanceCategory;
  currency: 'INR';
  transactionAmountInr: number;
  transactionDate: string;
  transactionReason: string;
  paymentMethod: FinancePaymentMethod | null;
  referenceNo: string | null;
  status: FinanceTransactionStatus;
  isSettled: boolean;
  settledAt: string | null;
  cancelledOrRefundedAt: string | null;
  statusNote: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientFinanceSummaryView {
  currency: 'INR';
  totalTransactions: number;
  completedBilledInr: number;
  completedPaidInr: number;
  completedAdjustmentsInr: number;
  completedExpensesInr: number;
  pendingPaymentsInr: number;
  advanceInr: number;
  balanceDueInr: number;
  pendingCount: number;
  pendingTotalInr: number;
  cancelledCount: number;
  cancelledTotalInr: number;
  refundedCount: number;
  refundedTotalInr: number;
}

export interface PatientFinanceDashboardResponse {
  patient: {
    patientName: string;
    patientId: string;
    admissionDate: string;
    dischargeStatus: string | null;
    assignedRoomBedNo: string | null;
  };
  summary: PatientFinanceSummaryView;
  transactions: FinanceTransactionView[];
}
