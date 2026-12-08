import { describe, expect, it } from 'vitest';
import { UTF8_BOM } from '../../src/common/utils/csv-export.util.js';
import {
  buildAdmissionCsvDocument,
  buildAdmissionDocxDocument,
  buildAdmissionTextDocument,
} from '../../src/modules/admissions/admission-export.util.js';
import {
  createAdmissionSchema,
  type PatientAdmissionDetailView,
} from '../../src/modules/admissions/dto/admissions.dto.js';
import { createFinanceTransactionSchema } from '../../src/modules/finance/dto/finance.dto.js';
import {
  computeFinanceSummary,
  resolveFinanceStatusState,
} from '../../src/modules/finance/finance-summary.util.js';

const SAMPLE_ADMISSION: PatientAdmissionDetailView = {
  patientName: 'Aarav Sen',
  patientId: 'BSF-PAT-2026-0001',
  fatherName: 'Subrata Sen',
  age: 32,
  gender: 'Male',
  dateOfBirth: '1994-05-14',
  mobileNumber: '+91 9876543210',
  fullAddress: 'Bolpur, Birbhum, West Bengal',
  occupation: 'Accountant',
  maritalStatus: 'Married',
  emergencyContactNumber: '+91 9876543211',
  admissionDate: '2026-12-08',
  admissionTime: '10:15 AM',
  referredBy: 'Family',
  admissionType: 'Family-Assisted',
  mainAddiction: 'Alcohol',
  durationOfAddiction: '6 years',
  previousRehabHistory: 'None',
  reasonForAdmission: 'Structured recovery support',
  assignedCounsellor: 'Dr. R. Chatterjee',
  assignedRoomBedNo: 'Room-04 / Bed-B',
  alcoholConsumptionHistory: 'Daily intake for 6 years',
  drugConsumptionHistory: 'None',
  substanceType: 'Alcohol',
  dailyConsumptionQuantity: '500ml',
  consumptionFrequency: 'Daily',
  ageAtFirstUse: 25,
  lastConsumptionDate: '2026-12-07',
  withdrawalSymptoms: 'Mild tremors',
  previousRelapseHistory: 'One attempt in 2024',
  familyAddictionHistory: 'None reported',
  previousMedicalIllness: 'Mild hypertension',
  currentMedicalProblems: 'Stable',
  previousSurgery: 'Appendectomy 2018',
  currentMedications: 'Vitamin B complex',
  allergies: 'No known allergies',
  psychiatricHistory: 'Anxiety screening recommended',
  sleepPattern: 'Disturbed',
  appetite: 'Reduced',
  mentalHealthAssessment: 'Cooperative & oriented',
  doctorObservations: 'Vitals stable <ok & clear>',
  emergencyMedicalNotes: 'Monitor hydration',
  initialAssessmentDate: '2026-12-08',
  individualCounsellingSessions: 'Session 1 completed',
  familyCounsellingSessions: 'Orientation done',
  psychiatristConsultation: 'Scheduled Dec 10',
  generalPhysicianConsultation: 'Cleared on Dec 08',
  dailyProgressReport: 'Calm on day 1',
  behaviouralObservations: 'Respectful',
  treatmentPlan: '90-day structured recovery',
  medicationRecords: 'As prescribed',
  recoveryProgress: 'Early stabilization',
  dischargeDate: null,
  totalTreatmentDays: null,
  dischargeStatus: 'Active',
  reasonForDischarge: null,
  counsellorFinalRemarks: null,
  doctorFinalRemarks: null,
  followUpAppointmentDate: null,
  aftercarePlan: null,
  familyHandoverDetails: null,
  createdById: null,
  updatedById: null,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
};

describe('Step 42B Admissions DTO & Exporters', () => {
  it('validates minimal admission creation payload with optional auto-generated patientId', () => {
    const parsed = createAdmissionSchema.parse({
      patientName: '  Rohan Das  ',
      admissionDate: '2026-12-08',
    });

    expect(parsed.patientName).toBe('Rohan Das');
    expect(parsed.admissionDate).toBe('2026-12-08');
    expect(parsed.patientId).toBeUndefined();
  });

  it('generates Simple Text (.txt), OpenXML Word (.docx), and formula-safe CSV documents', () => {
    const txt = buildAdmissionTextDocument(SAMPLE_ADMISSION).toString('utf8');
    expect(txt).toContain('1. PATIENT PERSONAL INFORMATION');
    expect(txt).toContain('6. DISCHARGE INFORMATION');
    expect(txt).toContain('Patient Full Name: Aarav Sen');
    expect(txt).toContain('Patient ID: BSF-PAT-2026-0001');

    const docx = buildAdmissionDocxDocument(SAMPLE_ADMISSION);
    // Valid ZIP local file header magic bytes: PK\x03\x04
    expect(docx.subarray(0, 4).toString('binary')).toBe('PK\x03\x04');
    expect(docx.toString('utf8')).toContain('word/document.xml');

    const injectedRecord: PatientAdmissionDetailView = {
      ...SAMPLE_ADMISSION,
      reasonForAdmission: '=HYPERLINK("http://evil")',
    };
    const csv = buildAdmissionCsvDocument(injectedRecord).toString('utf8');
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toContain('"\'=HYPERLINK(""http://evil"")"');
  });
});

describe('Step 42B Finance Ledger & Status Logic', () => {
  it('computes exact INR totals keeping Balance Due = Completed Bills - Completed Payments - Adjustments', () => {
    const summary = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '15000.50', status: 'COMPLETED' },
      { transactionType: 'PAYMENT', transactionAmountInr: '8000.25', status: 'COMPLETED' },
      { transactionType: 'ADVANCE', transactionAmountInr: '2000.00', status: 'COMPLETED' },
      { transactionType: 'ADJUSTMENT', transactionAmountInr: '500.00', status: 'COMPLETED' },
      { transactionType: 'EXPENSE', transactionAmountInr: '1250.75', status: 'COMPLETED' },
      { transactionType: 'BILL', transactionAmountInr: '3000.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '1000.00', status: 'CANCELLED' },
      { transactionType: 'PAYMENT', transactionAmountInr: '500.00', status: 'REFUNDED' },
    ]);

    expect(summary.currency).toBe('INR');
    expect(summary.completedBilledInr).toBe(15000.5);
    expect(summary.completedPaidInr).toBe(10000.25);
    expect(summary.completedAdjustmentsInr).toBe(500);
    expect(summary.completedExpensesInr).toBe(1250.75);
    expect(summary.balanceDueInr).toBe(4500.25);
    expect(summary.pendingCount).toBe(1);
    expect(summary.pendingTotalInr).toBe(3000);
    expect(summary.cancelledCount).toBe(1);
    expect(summary.cancelledTotalInr).toBe(1000);
    expect(summary.refundedCount).toBe(1);
    expect(summary.refundedTotalInr).toBe(500);
  });

  it('syncs check/uncheck isSettled and cancelled/refunded transitions cleanly', () => {
    const settled = resolveFinanceStatusState({ isSettled: true });
    expect(settled.status).toBe('COMPLETED');
    expect(settled.isSettled).toBe(true);
    expect(settled.settledAt).toBeInstanceOf(Date);

    const pending = resolveFinanceStatusState({ isSettled: false });
    expect(pending.status).toBe('PENDING');
    expect(pending.isSettled).toBe(false);
    expect(pending.settledAt).toBeNull();

    const cancelled = resolveFinanceStatusState({
      status: 'CANCELLED',
      isSettled: true,
    });
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.isSettled).toBe(false);
    expect(cancelled.cancelledOrRefundedAt).toBeInstanceOf(Date);
  });

  it('enforces INR currency and positive amount in finance DTO validation', () => {
    expect(() =>
      createFinanceTransactionSchema.parse({
        patientName: 'Aarav Sen',
        transactionType: 'BILL',
        transactionAmountInr: -100,
        transactionDate: '2026-12-08',
        transactionReason: 'Invalid negative bill',
      }),
    ).toThrow();

    const valid = createFinanceTransactionSchema.parse({
      patientName: 'Aarav Sen',
      transactionType: 'PAYMENT',
      transactionAmountInr: 4500,
      transactionDate: '2026-12-08',
      transactionReason: 'Monthly installment',
      isSettled: true,
    });
    expect(valid.currency).toBe('INR');
    expect(valid.transactionAmountInr).toBe(4500);
  });
});
