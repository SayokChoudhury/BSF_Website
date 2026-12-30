import { inflateRawSync } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import {
  buildAdmissionDocxDocument,
  buildAdmissionTextDocument,
} from '../../src/modules/admissions/admission-export.util.js';
import {
  createAdmissionSchema,
  type PatientAdmissionDetailView,
} from '../../src/modules/admissions/dto/admissions.dto.js';
import { createFinanceTransactionSchema } from '../../src/modules/finance/dto/finance.dto.js';
import { FinanceService } from '../../src/modules/finance/finance.service.js';
import {
  computeFinanceSummary,
  resolveFinanceStatusState,
} from '../../src/modules/finance/finance-summary.util.js';
import { buildFinanceWorkbookXlsx } from '../../src/modules/finance/finance-xlsx-export.util.js';

function readZipXmlEntries(zipBuf: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    if (zipBuf.readUInt32LE(offset) !== 0x04034b50) break;
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const name = zipBuf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compSize);
    result[name] = inflateRawSync(compressed).toString('utf8');
    offset = dataStart + compSize;
  }
  return result;
}

const SAMPLE_ADMISSION: PatientAdmissionDetailView = {
  patientName: 'Aarav Sen',
  patientId: 'BSF-PAT-2026-0001',
  fatherName: 'Subrata Sen',
  age: 32,
  gender: 'Male',
  dateOfBirth: '1994-05-14',
  patientMobileNumber: '+91 9876543210',
  fullAddress: 'Bolpur, Birbhum, West Bengal',
  occupation: 'Accountant',
  maritalStatus: 'Married',
  guardianName: 'Subrata Sen',
  guardianPhoneNumber: '+91 9876543211',
  guardianEmail: 'guardian.sen@example.com',
  guardianEmailVerified: false,
  guardianEmailVerifiedAt: null,
  guardianEmailVerificationNote: null,
  statementEmailExcluded: false,
  statementEmailExclusionReason: null,
  lastSettledCutoffAt: null,
  patientPhotoUrl: null,
  admissionDate: '2026-12-08',
  admissionTime: '10:15 AM',
  referredBy: 'Family',
  admissionType: 'Family-Assisted',
  admissionStatus: 'Active',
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
    expect(parsed.admissionStatus).toBe('Admitted');
    expect(parsed.patientId).toBeUndefined();
  });

  it('generates Simple Text (.txt) and OpenXML Word (.docx) admission documents with guardianEmail & Admission Status in Section 2', () => {
    const txt = buildAdmissionTextDocument(SAMPLE_ADMISSION).toString('utf8');
    expect(txt).toContain('1. PATIENT PERSONAL INFORMATION');
    expect(txt).toContain('Patient Mobile Number: +91 9876543210');
    expect(txt).toContain('Guardian Phone Number: +91 9876543211');
    expect(txt).toContain('Guardian Email Address: guardian.sen@example.com');
    expect(txt).toContain('2. ADMISSION INFORMATION');
    expect(txt).toContain('Admission Status: Active');
    expect(txt).toContain('6. DISCHARGE INFORMATION');
    expect(txt).not.toContain('Discharge Status:');
    expect(txt).toContain('Patient Full Name: Aarav Sen');
    expect(txt).toContain('Patient ID: BSF-PAT-2026-0001');
    expect(txt).not.toContain('Previous Treatment Periods');

    const docx = buildAdmissionDocxDocument(SAMPLE_ADMISSION);
    // Valid ZIP local file header magic bytes: PK\x03\x04
    expect(docx.subarray(0, 4).toString('binary')).toBe('PK\x03\x04');
    const emptyDocXml = readZipXmlEntries(docx)['word/document.xml'];
    expect(emptyDocXml).toBeDefined();
    expect(emptyDocXml).not.toContain('headerReference');
    expect(emptyDocXml).not.toContain('Previous Treatment Periods');

    const withHistory = {
      ...SAMPLE_ADMISSION,
      previousTreatmentPeriods: [
        {
          admissionDate: '2025-01-01',
          dischargeDate: '2025-02-01',
          totalTreatmentDays: 32,
          reasonForDischarge: 'Completed Stay 1',
        },
      ],
    };
    const txtWithHistory = buildAdmissionTextDocument(withHistory).toString('utf8');
    expect(txtWithHistory).toContain(
      'Previous Treatment Periods: 2025-01-01 to 2025-02-01 (32 days, Reason: Completed Stay 1)',
    );
    const docxWithHistory = buildAdmissionDocxDocument(withHistory);
    const historyDocXml = readZipXmlEntries(docxWithHistory)['word/document.xml'];
    expect(historyDocXml).toContain('Previous Treatment Periods');
    expect(historyDocXml).toContain('2025-01-01 to 2025-02-01');
  });

  it('adds an optional centered translucent watermark to every Word page through the default header', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 640,
        height: 360,
        channels: 4,
        background: { r: 30, g: 95, b: 91, alpha: 0.7 },
      },
    })
      .png()
      .toBuffer();
    const docx = buildAdmissionDocxDocument(SAMPLE_ADMISSION, {
      pngBuffer,
      widthPx: 640,
      heightPx: 360,
      opacity: 60,
    });
    const entries = readZipXmlEntries(docx);

    expect(entries['word/document.xml']).toContain(
      '<w:headerReference w:type="default" r:id="rId2"/>',
    );
    expect(entries['word/header1.xml']).toContain('behindDoc="1"');
    expect(entries['word/header1.xml']).toContain('a:alphaModFix amt="60000"');
    expect(entries['word/_rels/header1.xml.rels']).toContain(
      'Target="media/watermark.png"',
    );
    expect(Object.keys(entries)).toContain('word/media/watermark.png');
  });

  it('compresses patient photographs to WebP in private STORAGE_INVOICE_BUCKET patient-photos/ prefix without touching mediaAsset table', async () => {
    const rawPng = await sharp({
      create: {
        width: 900,
        height: 600,
        channels: 3,
        background: { r: 30, g: 95, b: 91 },
      },
    })
      .png()
      .toBuffer();

    const uploadPrivatePatientPhoto = vi.fn(
      async ({ key }: { key: string }) => ({
        bucket: 'bsf-preprod-invoices',
        key,
      }),
    );
    const deletePatientPhotoObject = vi.fn(async () => undefined);
    const fetchPrivatePatientPhotoBuffer = vi.fn(async () => ({
      buffer: Buffer.from('mock-webp'),
      contentType: 'image/webp',
    }));
    const mediaAssetCreate = vi.fn();
    const updateAdmission = vi.fn(async ({ data }: { data: { patientPhotoUrl: string; patientPhotoKey: string } }) => ({
      patientName: 'Aarav Sen',
      patientId: 'BSF-PAT-2026-0001',
      fatherName: null,
      age: null,
      gender: null,
      dateOfBirth: null,
      patientMobileNumber: null,
      fullAddress: null,
      occupation: null,
      maritalStatus: null,
      guardianName: null,
      guardianPhoneNumber: null,
      guardianEmail: null,
      guardianEmailVerified: false,
      guardianEmailVerifiedAt: null,
      guardianEmailVerificationNote: null,
      guardianEmailVerifiedById: null,
      statementEmailExcluded: false,
      statementEmailExclusionReason: null,
      lastSettledCutoffAt: null,
      patientPhotoUrl: data.patientPhotoUrl,
      patientPhotoKey: data.patientPhotoKey,
      admissionDate: new Date('2026-12-08T00:00:00.000Z'),
      admissionTime: null,
      referredBy: null,
      admissionType: null,
      admissionStatus: 'Admitted',
      mainAddiction: null,
      durationOfAddiction: null,
      previousRehabHistory: null,
      reasonForAdmission: null,
      assignedCounsellor: null,
      assignedRoomBedNo: null,
      alcoholConsumptionHistory: null,
      drugConsumptionHistory: null,
      substanceType: null,
      dailyConsumptionQuantity: null,
      consumptionFrequency: null,
      ageAtFirstUse: null,
      lastConsumptionDate: null,
      withdrawalSymptoms: null,
      previousRelapseHistory: null,
      familyAddictionHistory: null,
      previousMedicalIllness: null,
      currentMedicalProblems: null,
      previousSurgery: null,
      currentMedications: null,
      allergies: null,
      psychiatricHistory: null,
      sleepPattern: null,
      appetite: null,
      mentalHealthAssessment: null,
      doctorObservations: null,
      emergencyMedicalNotes: null,
      initialAssessmentDate: null,
      individualCounsellingSessions: null,
      familyCounsellingSessions: null,
      psychiatristConsultation: null,
      generalPhysicianConsultation: null,
      dailyProgressReport: null,
      behaviouralObservations: null,
      treatmentPlan: null,
      medicationRecords: null,
      recoveryProgress: null,
      dischargeDate: null,
      totalTreatmentDays: null,
      reasonForDischarge: null,
      counsellorFinalRemarks: null,
      doctorFinalRemarks: null,
      followUpAppointmentDate: null,
      aftercarePlan: null,
      familyHandoverDetails: null,
      createdById: null,
      updatedById: null,
      createdAt: new Date('2026-12-08T10:00:00.000Z'),
      updatedAt: new Date('2026-12-08T10:00:00.000Z'),
    }));

    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Aarav Sen',
          patientId: 'BSF-PAT-2026-0001',
          admissionDate: new Date('2026-12-08T00:00:00.000Z'),
          patientPhotoKey: null,
        }),
        update: updateAdmission,
      },
      mediaAsset: { create: mediaAssetCreate },
    } as unknown as PrismaService;

    const service = new AdmissionsService(
      prisma,
      {
        uploadPrivatePatientPhoto,
        deletePatientPhotoObject,
        fetchPrivatePatientPhotoBuffer,
      } as unknown as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    const actor: AuthenticatedUserView = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@bsf.local',
      fullName: 'Admin User',
      lastLoginAt: null,
      roles: ['ADMIN'],
      permissions: ['admission:write', 'admission:read'],
    };

    const updated = await service.uploadPatientPhoto(
      'Aarav Sen',
      {
        fieldname: 'file',
        originalname: 'portrait.png',
        encoding: '7bit',
        mimetype: 'image/png',
        buffer: rawPng,
        size: rawPng.byteLength,
      },
      actor,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(mediaAssetCreate).not.toHaveBeenCalled();
    expect(uploadPrivatePatientPhoto).toHaveBeenCalledWith(
      expect.objectContaining({
        contentType: 'image/webp',
        key: expect.stringMatching(/^patient-photos\/2026\/.+\.webp$/),
      }),
    );
    const uploadedPayload = uploadPrivatePatientPhoto.mock.calls[0]?.[0] as {
      body: Buffer;
    };
    const meta = await sharp(uploadedPayload.body).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(427);
    expect(meta.exif).toBeUndefined();
    expect(updated.patientPhotoUrl).toMatch(
      /^\/api\/v1\/admin\/admissions\/Aarav%20Sen\/photo\?v=\d+$/,
    );

    prisma.patientAdmission.findUnique = vi.fn().mockResolvedValue({
      patientName: 'Aarav Sen',
      patientId: 'BSF-PAT-2026-0001',
      patientPhotoKey: 'patient-photos/2026/mock.webp',
      patientPhotoUrl: updated.patientPhotoUrl,
    });
    const streamed = await service.getPatientPhoto('Aarav Sen');
    expect(streamed.contentType).toBe('image/webp');
    expect(fetchPrivatePatientPhotoBuffer).toHaveBeenCalledWith(
      'patient-photos/2026/mock.webp',
      updated.patientPhotoUrl,
    );
  });
});

describe('Step 42B Finance Ledger & Status Logic', () => {
  it('computes exact INR totals keeping Balance Due = Pending Dues - Completed Payments/Adjustments and ensures completed bills never add to due', () => {
    const summary = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '15000.50', status: 'COMPLETED' },
      { transactionType: 'PAYMENT', transactionAmountInr: '2000.00', status: 'COMPLETED' },
      { transactionType: 'ADVANCE', transactionAmountInr: '1000.00', status: 'COMPLETED' },
      { transactionType: 'ADJUSTMENT', transactionAmountInr: '500.00', status: 'COMPLETED' },
      { transactionType: 'EXPENSE', transactionAmountInr: '1250.75', status: 'COMPLETED' },
      { transactionType: 'BILL', transactionAmountInr: '10000.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '1500.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '1000.00', status: 'CANCELLED' },
      { transactionType: 'PAYMENT', transactionAmountInr: '500.00', status: 'REFUNDED' },
    ]);

    expect(summary.currency).toBe('INR');
    expect(summary.completedBilledInr).toBe(15000.5);
    expect(summary.completedPaidInr).toBe(3000);
    expect(summary.completedAdjustmentsInr).toBe(500);
    expect(summary.completedExpensesInr).toBe(1250.75);
    expect(summary.pendingPaymentsInr).toBe(1500);
    // 10000 (pending bill) + 1500 (pending payment) + 500 (refunded) - 3000 (completed paid) - 500 (adjustment) = 8500
    expect(summary.balanceDueInr).toBe(8500);
    expect(summary.advanceInr).toBe(0);
    expect(summary.pendingCount).toBe(2);
    expect(summary.pendingTotalInr).toBe(11500);
    expect(summary.cancelledCount).toBe(1);
    expect(summary.cancelledTotalInr).toBe(1000);
    expect(summary.refundedCount).toBe(1);
    expect(summary.refundedTotalInr).toBe(500);

    // Completed-only BILL must result in 0 balance due and 0 advance
    const settledBillSummary = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '5000.00', status: 'COMPLETED' },
    ]);
    expect(settledBillSummary.balanceDueInr).toBe(0);
    expect(settledBillSummary.advanceInr).toBe(0);

    // Overpayment: 16000 pending due with 20000 completed payment -> Net Balance Due = 0, Advance = 4000
    const overpaymentSummary = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '16000.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '20000.00', status: 'COMPLETED' },
    ]);
    expect(overpaymentSummary.completedPaidInr).toBe(20000);
    expect(overpaymentSummary.balanceDueInr).toBe(0);
    expect(overpaymentSummary.advanceInr).toBe(4000);

    // Refunded transaction reduces Advance when advance exists
    const refundReducesAdvance = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '16000.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '20000.00', status: 'COMPLETED' },
      { transactionType: 'PAYMENT', transactionAmountInr: '1500.00', status: 'REFUNDED' },
    ]);
    expect(refundReducesAdvance.advanceInr).toBe(2500);
    expect(refundReducesAdvance.balanceDueInr).toBe(0);
    expect(refundReducesAdvance.refundedTotalInr).toBe(1500);

    // Refunded transaction exceeding Advance flips remaining amount into Net Balance Due
    const refundExceedsAdvance = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '16000.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '20000.00', status: 'COMPLETED' },
      { transactionType: 'PAYMENT', transactionAmountInr: '5000.00', status: 'REFUNDED' },
    ]);
    expect(refundExceedsAdvance.advanceInr).toBe(0);
    expect(refundExceedsAdvance.balanceDueInr).toBe(1000);

    // Refunded transaction when already due increases Net Balance Due further
    const refundIncreasesDue = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '10000.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '2000.00', status: 'REFUNDED' },
    ]);
    expect(refundIncreasesDue.advanceInr).toBe(0);
    expect(refundIncreasesDue.balanceDueInr).toBe(12000);

    // Completed REFUND transactionType (Payment Refunded) adjusts Advance / Net Balance Due too
    const completedRefundType = computeFinanceSummary([
      { transactionType: 'BILL', transactionAmountInr: '16000.00', status: 'PENDING' },
      { transactionType: 'PAYMENT', transactionAmountInr: '20000.00', status: 'COMPLETED' },
      { transactionType: 'REFUND', transactionAmountInr: '1200.00', status: 'COMPLETED' },
    ]);
    expect(completedRefundType.refundedCount).toBe(1);
    expect(completedRefundType.refundedTotalInr).toBe(1200);
    expect(completedRefundType.advanceInr).toBe(2800);
    expect(completedRefundType.balanceDueInr).toBe(0);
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

  it('enforces INR currency, permitted ledger transaction types, and positive amount in finance DTO validation', () => {
    expect(() =>
      createFinanceTransactionSchema.parse({
        patientName: 'Aarav Sen',
        transactionType: 'BILL',
        transactionAmountInr: -100,
        transactionDate: '2026-12-08',
        transactionReason: 'Invalid negative bill',
      }),
    ).toThrow();

    expect(() =>
      createFinanceTransactionSchema.parse({
        patientName: 'Aarav Sen',
        transactionType: 'EXPENSE',
        transactionAmountInr: 500,
        transactionDate: '2026-12-08',
        transactionReason: 'Direct Expense removed from entry UI',
      }),
    ).toThrow();

    const validAdjustment = createFinanceTransactionSchema.parse({
      patientName: 'Aarav Sen',
      transactionType: 'ADJUSTMENT',
      transactionAmountInr: 500,
      transactionDate: '2026-12-08',
      transactionReason: 'Concession / credit adjustment',
    });
    expect(validAdjustment.transactionType).toBe('ADJUSTMENT');

    expect(() =>
      createFinanceTransactionSchema.parse({
        patientName: 'Aarav Sen',
        transactionType: 'UNKNOWN_TYPE',
        transactionAmountInr: 500,
        transactionDate: '2026-12-08',
        transactionReason: 'Invalid enum value',
      }),
    ).toThrow();

    const validRefund = createFinanceTransactionSchema.parse({
      patientName: 'Aarav Sen',
      transactionType: 'REFUND',
      transactionAmountInr: 1500,
      transactionDate: '2026-12-08',
      transactionReason: 'Payment Refunded to Guardian',
      status: 'REFUNDED',
    });
    expect(validRefund.transactionType).toBe('REFUND');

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

  it('builds a valid formatted .xlsx workbook with bold styles, spacing, indentation, and INR values', () => {
    const buffer = buildFinanceWorkbookXlsx({
      patient: {
        patientName: 'Aarav Sen',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: '2026-12-08',
        admissionStatus: 'Admitted',
        assignedRoomBedNo: 'Ward B / Bed 4',
      },
      summary: {
        currency: 'INR',
        totalTransactions: 2,
        completedBilledInr: 0,
        completedPaidInr: 20000,
        completedAdjustmentsInr: 0,
        completedExpensesInr: 0,
        pendingPaymentsInr: 0,
        advanceInr: 4000,
        balanceDueInr: 0,
        pendingCount: 1,
        pendingTotalInr: 16000,
        cancelledCount: 0,
        cancelledTotalInr: 0,
        refundedCount: 0,
        refundedTotalInr: 0,
      },
      transactions: [
        {
          id: 'tx-1',
          patientName: 'Aarav Sen',
          patientId: 'BSF-PAT-2026-0001',
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          currency: 'INR',
          transactionAmountInr: 16000,
          transactionDate: '2026-12-08T00:00:00.000Z',
          transactionReason: '30-Day Recovery Package',
          paymentMethod: null,
          referenceNo: null,
          status: 'PENDING',
          isSettled: false,
          settledAt: null,
          cancelledOrRefundedAt: null,
          statusNote: null,
          createdById: null,
          updatedById: null,
          createdAt: '2026-12-08T00:00:00.000Z',
          updatedAt: '2026-12-08T00:00:00.000Z',
        },
      ],
      statementDate: '2026-12-09',
    });

    expect(buffer.subarray(0, 4).toString('hex')).toBe('504b0304');
    const entries = readZipXmlEntries(buffer);
    expect(entries['xl/workbook.xml']).toContain('Patient Finance Ledger');
    expect(entries['xl/styles.xml']).toContain('<b/>');
    expect(entries['xl/styles.xml']).toContain('#,##0.00');
    expect(entries['xl/styles.xml']).toContain('indent="1"');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('width="4"');
    expect(entries['xl/worksheets/sheet1.xml']).toContain(
      'BOLPUR SHANTI FOUNDATION',
    );
    expect(entries['xl/worksheets/sheet1.xml']).toContain('Total Payments Received');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('Pending Dues');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('Refunded');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('Net Balance Due');
    expect(entries['xl/worksheets/sheet1.xml']).not.toContain('Advance (Credit Balance)');
    expect(entries['xl/worksheets/sheet1.xml']).not.toContain('Completed Bills &amp; Charges');
    expect(entries['xl/worksheets/sheet1.xml']).not.toContain('Adjustments / Discounts');
    expect(entries['xl/worksheets/sheet1.xml']).not.toContain('<is><t xml:space="preserve">Cancelled</t></is>');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('<v>20000</v>');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('30-Day Recovery Package');
    expect(entries['xl/worksheets/sheet1.xml']).toContain('>Episode<');
  });

  it('builds a current-episode .xlsx workbook with carry-over due, advance credit, and settled states', () => {
    const baseTx = {
      id: 'tx-ep2-1',
      patientName: 'Aarav Sen',
      patientId: 'BSF-PAT-2026-0001',
      episodeSequence: 2,
      transactionType: 'BILL' as const,
      category: 'TREATMENT_FEE' as const,
      currency: 'INR' as const,
      transactionAmountInr: 10000,
      transactionDate: '2026-12-08T00:00:00.000Z',
      transactionReason: 'Episode 2 Admission Charge',
      paymentMethod: null,
      referenceNo: null,
      status: 'PENDING' as const,
      isSettled: false,
      settledAt: null,
      cancelledOrRefundedAt: null,
      statusNote: null,
      createdById: null,
      updatedById: null,
      createdAt: '2026-12-08T00:00:00.000Z',
      updatedAt: '2026-12-08T00:00:00.000Z',
    };

    const currentSummary = {
      currency: 'INR' as const,
      totalTransactions: 1,
      completedBilledInr: 0,
      completedPaidInr: 0,
      completedAdjustmentsInr: 0,
      completedExpensesInr: 0,
      pendingPaymentsInr: 0,
      advanceInr: 0,
      balanceDueInr: 10000,
      pendingCount: 1,
      pendingTotalInr: 10000,
      cancelledCount: 0,
      cancelledTotalInr: 0,
      refundedCount: 0,
      refundedTotalInr: 0,
    };

    // Case 1: Carry-over DUE (₹6,000 due from Ep #1 + ₹10,000 Ep #2 = ₹16,000 combined due)
    const dueBuf = buildFinanceWorkbookXlsx({
      patient: {
        patientName: 'Aarav Sen',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: '2026-12-01',
        admissionStatus: 'Admitted',
        assignedRoomBedNo: 'Ward A / Bed 2',
      },
      summary: currentSummary,
      transactions: [baseTx],
      statementDate: '2026-12-10',
      episodeContext: {
        episodeSequence: 2,
        admissionDate: '2026-12-01',
        dischargeDate: null,
        admissionStatus: 'Admitted',
        roomBedNo: 'Ward A / Bed 2',
        priorEpisodeCount: 1,
        priorEpisodeLabel: 'Ep #1',
        priorTotalTransactions: 3,
        priorRawNetDueInr: 6000,
        priorBalanceDueInr: 6000,
        priorAdvanceInr: 0,
        currentSummary,
        combinedSummary: {
          ...currentSummary,
          totalTransactions: 4,
          balanceDueInr: 16000,
          advanceInr: 0,
        },
      },
    });
    const dueEntries = readZipXmlEntries(dueBuf);
    expect(dueEntries['xl/workbook.xml']).toContain('Episode 2 Ledger');
    const dueSheet = dueEntries['xl/worksheets/sheet1.xml'];
    expect(dueSheet).toContain('EPISODE #2 FINANCIAL STATEMENT');
    expect(dueSheet).toContain('Brought Forward (Ep #1) — Due');
    expect(dueSheet).toContain('Combined Net Balance Due');
    expect(dueSheet).toContain('>B/F<');
    expect(dueSheet).toContain('Carry-Over Due');
    expect(dueSheet).toContain('<v>6000</v>');
    expect(dueSheet).toContain('<v>16000</v>');
    expect(dueSheet).toContain('Ep #2');

    // Case 2: Carry-over ADVANCE CREDIT (₹15,000 advance from Ep #1–#2 - ₹10,000 Ep #3 = ₹5,000 combined advance)
    const advBuf = buildFinanceWorkbookXlsx({
      patient: {
        patientName: 'Aarav Sen',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: '2026-12-01',
        admissionStatus: 'Admitted',
        assignedRoomBedNo: 'Ward A / Bed 2',
      },
      summary: currentSummary,
      transactions: [{ ...baseTx, episodeSequence: 3 }],
      statementDate: '2026-12-10',
      episodeContext: {
        episodeSequence: 3,
        admissionDate: '2026-12-01',
        dischargeDate: null,
        admissionStatus: 'Admitted',
        roomBedNo: 'Ward A / Bed 2',
        priorEpisodeCount: 2,
        priorEpisodeLabel: 'Ep #1–#2',
        priorTotalTransactions: 5,
        priorRawNetDueInr: -15000,
        priorBalanceDueInr: 0,
        priorAdvanceInr: 15000,
        currentSummary,
        combinedSummary: {
          ...currentSummary,
          totalTransactions: 6,
          balanceDueInr: 0,
          advanceInr: 5000,
        },
      },
    });
    const advSheet = readZipXmlEntries(advBuf)['xl/worksheets/sheet1.xml'];
    expect(advSheet).toContain('Brought Forward (Ep #1–#2) — Advance Credit');
    expect(advSheet).toContain('Combined Advance Credit');
    expect(advSheet).toContain('Advance Credit');
    expect(advSheet).toContain('<v>15000</v>');
    expect(advSheet).toContain('<v>5000</v>');

    // Case 3: Settled prior episode (₹0 carry-over)
    const settledBuf = buildFinanceWorkbookXlsx({
      patient: {
        patientName: 'Aarav Sen',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: '2026-12-01',
        admissionStatus: 'Discharged',
        assignedRoomBedNo: null,
      },
      summary: currentSummary,
      transactions: [baseTx],
      statementDate: '2026-12-10',
      episodeContext: {
        episodeSequence: 2,
        admissionDate: '2026-12-01',
        dischargeDate: '2026-12-09',
        admissionStatus: 'Discharged',
        roomBedNo: null,
        priorEpisodeCount: 1,
        priorEpisodeLabel: 'Ep #1',
        priorTotalTransactions: 2,
        priorRawNetDueInr: 0,
        priorBalanceDueInr: 0,
        priorAdvanceInr: 0,
        currentSummary,
        combinedSummary: {
          ...currentSummary,
          totalTransactions: 3,
          balanceDueInr: 10000,
          advanceInr: 0,
        },
      },
    });
    const settledSheet = readZipXmlEntries(settledBuf)['xl/worksheets/sheet1.xml'];
    expect(settledSheet).toContain('Brought Forward (Ep #1) — Settled');
    expect(settledSheet).toContain('zero carry-over');
  });

  it('exports current episode workbook via FinanceService with carry-over reconciliation and excludes prior line items', async () => {
    const actor: AuthenticatedUserView = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@bsf.local',
      fullName: 'Admin',
      lastLoginAt: null,
      roles: ['ADMIN'],
      permissions: ['finance:export'],
    };
    const clientInfo = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
    const episodes = [
      {
        id: 'ep-1',
        episodeSequence: 1,
        admissionDate: new Date('2026-01-10T00:00:00.000Z'),
        dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        isCurrentActive: false,
      },
      {
        id: 'ep-2',
        episodeSequence: 2,
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-07-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        isCurrentActive: false, // tests fallback to latest episode for discharged patients
      },
    ];
    const transactions = [
      {
        id: 'tx-1',
        patientName: 'Aarav Sen',
        patientAccountId: 'acct-1',
        episodeId: 'ep-1',
        episode: {
          episodeSequence: 1,
          admissionDate: new Date('2026-01-10T00:00:00.000Z'),
          dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
        },
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        currency: 'INR',
        transactionAmountInr: { toString: () => '6000.00' },
        transactionDate: new Date('2026-01-15T00:00:00.000Z'),
        transactionReason: 'SECRET EPISODE 1 CHARGE',
        paymentMethod: null,
        referenceNo: null,
        status: 'PENDING',
        isSettled: false,
        settledAt: null,
        cancelledOrRefundedAt: null,
        statusNote: null,
        createdById: null,
        updatedById: null,
        createdAt: new Date('2026-01-15T00:00:00.000Z'),
        updatedAt: new Date('2026-01-15T00:00:00.000Z'),
      },
      {
        id: 'tx-2',
        patientName: 'Aarav Sen',
        patientAccountId: 'acct-1',
        episodeId: 'ep-2',
        episode: {
          episodeSequence: 2,
          admissionDate: new Date('2026-06-01T00:00:00.000Z'),
          dischargeDate: new Date('2026-07-01T00:00:00.000Z'),
        },
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        currency: 'INR',
        transactionAmountInr: { toString: () => '10000.00' },
        transactionDate: new Date('2026-06-05T00:00:00.000Z'),
        transactionReason: 'Episode 2 Fee',
        paymentMethod: null,
        referenceNo: null,
        status: 'PENDING',
        isSettled: false,
        settledAt: null,
        cancelledOrRefundedAt: null,
        statusNote: null,
        createdById: null,
        updatedById: null,
        createdAt: new Date('2026-06-05T00:00:00.000Z'),
        updatedAt: new Date('2026-06-05T00:00:00.000Z'),
      },
      {
        id: 'tx-3',
        patientName: 'Aarav Sen',
        patientAccountId: 'acct-1',
        episodeId: 'ep-2',
        episode: {
          episodeSequence: 2,
          admissionDate: new Date('2026-06-01T00:00:00.000Z'),
          dischargeDate: new Date('2026-07-01T00:00:00.000Z'),
        },
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        currency: 'INR',
        transactionAmountInr: { toString: () => '4000.00' },
        transactionDate: new Date('2026-06-10T00:00:00.000Z'),
        transactionReason: 'Episode 2 Partial Payment',
        paymentMethod: 'UPI',
        referenceNo: 'UPI-22',
        status: 'COMPLETED',
        isSettled: true,
        settledAt: new Date('2026-06-10T00:00:00.000Z'),
        cancelledOrRefundedAt: null,
        statusNote: null,
        createdById: null,
        updatedById: null,
        createdAt: new Date('2026-06-10T00:00:00.000Z'),
        updatedAt: new Date('2026-06-10T00:00:00.000Z'),
      },
    ];

    const prismaMock = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-1',
          patientName: 'Aarav Sen',
          patientId: 'BSF-PAT-2026-0001',
          admissionDate: new Date('2026-06-01T00:00:00.000Z'),
          dischargeDate: new Date('2026-07-01T00:00:00.000Z'),
          admissionStatus: 'Discharged',
          assignedRoomBedNo: 'Ward C / Bed 1',
          guardianEmail: null,
          guardianEmailVerified: false,
          statementEmailExcluded: false,
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue(transactions),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue(episodes),
        findUnique: vi.fn().mockResolvedValue({ assignedRoomBedNo: 'Ward C / Bed 1' }),
      },
    } as unknown as PrismaService;

    const auditLogsMock = {
      record: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogsService;

    const service = new FinanceService(prismaMock, auditLogsMock);
    const result = await service.exportPatientFinanceWorkbook(
      'Aarav Sen',
      actor,
      clientInfo,
      { scope: 'current_episode' },
    );

    expect(result.filename).toMatch(/^Aarav_Sen_Episode2_Finance_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const sheetXml = readZipXmlEntries(result.workbookBuffer)['xl/worksheets/sheet1.xml'];
    expect(sheetXml).toContain('EPISODE #2 FINANCIAL STATEMENT');
    expect(sheetXml).toContain('Brought Forward (Ep #1) — Due');
    expect(sheetXml).toContain('Episode 2 Fee');
    expect(sheetXml).toContain('Episode 2 Partial Payment');
    expect(sheetXml).not.toContain('SECRET EPISODE 1 CHARGE');
    expect(sheetXml).toContain('<v>6000</v>');
    expect(sheetXml).toContain('<v>12000</v>');
    expect(auditLogsMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_HISTORY_EXPORTED',
        metadata: expect.objectContaining({
          scope: 'current_episode',
          episodeSequence: 2,
          priorBalanceDueInr: 6000,
          priorAdvanceInr: 0,
        }),
      }),
    );
  });
});

describe('AdmissionsService patient ID uniqueness across archived & historical records', () => {
  const actor: AuthenticatedUserView = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'admin@bsf.local',
    fullName: 'Admin',
    lastLoginAt: null,
    roles: ['ADMIN'],
    permissions: ['admission:write'],
  };
  const clientInfo = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

  function makePrismaMock(overrides?: Partial<{
    activeRows: Array<{ patientName: string; patientId: string }>;
    profileRows: Array<{ patientName: string; patientId: string }>;
    episodeRows: Array<{ patientName: string; patientId: string }>;
    archiveRows: Array<{ patientName: string; patientId: string }>;
    operationRows: Array<{ patientId: string }>;
  }>) {
    const activeRows = overrides?.activeRows ?? [];
    const profileRows = overrides?.profileRows ?? [];
    const episodeRows = overrides?.episodeRows ?? [];
    const archiveRows = overrides?.archiveRows ?? [];
    const operationRows = overrides?.operationRows ?? [];
    const createMock = vi.fn().mockImplementation(async ({ data }) => ({
      ...data,
      fatherName: null,
      age: null,
      gender: null,
      dateOfBirth: null,
      patientMobileNumber: null,
      fullAddress: null,
      occupation: null,
      maritalStatus: null,
      guardianName: null,
      guardianPhoneNumber: null,
      guardianEmail: null,
      guardianEmailVerified: false,
      guardianEmailVerifiedAt: null,
      guardianEmailVerificationNote: null,
      guardianEmailVerifiedById: null,
      statementEmailExcluded: false,
      statementEmailExclusionReason: null,
      lastSettledCutoffAt: null,
      patientPhotoUrl: null,
      patientPhotoKey: null,
      admissionTime: null,
      referredBy: null,
      admissionType: null,
      mainAddiction: null,
      durationOfAddiction: null,
      previousRehabHistory: null,
      reasonForAdmission: null,
      assignedCounsellor: null,
      assignedRoomBedNo: null,
      alcoholConsumptionHistory: null,
      drugConsumptionHistory: null,
      substanceType: null,
      dailyConsumptionQuantity: null,
      consumptionFrequency: null,
      ageAtFirstUse: null,
      lastConsumptionDate: null,
      withdrawalSymptoms: null,
      previousRelapseHistory: null,
      familyAddictionHistory: null,
      previousMedicalIllness: null,
      currentMedicalProblems: null,
      previousSurgery: null,
      currentMedications: null,
      allergies: null,
      psychiatricHistory: null,
      sleepPattern: null,
      appetite: null,
      mentalHealthAssessment: null,
      doctorObservations: null,
      emergencyMedicalNotes: null,
      initialAssessmentDate: null,
      individualCounsellingSessions: null,
      familyCounsellingSessions: null,
      psychiatristConsultation: null,
      generalPhysicianConsultation: null,
      dailyProgressReport: null,
      behaviouralObservations: null,
      treatmentPlan: null,
      medicationRecords: null,
      recoveryProgress: null,
      dischargeDate: data.dischargeDate ?? null,
      totalTreatmentDays: null,
      reasonForDischarge: null,
      counsellorFinalRemarks: null,
      doctorFinalRemarks: null,
      followUpAppointmentDate: null,
      aftercarePlan: null,
      familyHandoverDetails: null,
      previousTreatmentPeriods: null,
      patientAccountId: null,
      currentEpisodeId: null,
      needsDateReview: false,
      dateReviewNote: null,
      createdAt: new Date('2026-12-25T00:00:00.000Z'),
      updatedAt: new Date('2026-12-25T00:00:00.000Z'),
    }));

    const matchIdFilter = (
      actual: string,
      filter: string | { equals: string; mode?: 'insensitive' } | undefined,
    ) => {
      if (!filter) return true;
      if (typeof filter === 'string') return actual === filter;
      return filter.mode === 'insensitive'
        ? actual.toLowerCase() === filter.equals.toLowerCase()
        : actual === filter.equals;
    };

    const findById = <T extends { patientId: string }>(
      rows: T[],
      where?: {
        patientId?: string | { equals: string; mode?: 'insensitive' };
        NOT?: {
          patientId?: string | { equals: string; mode?: 'insensitive' };
        };
        OR?: Array<{
          patientId?: string | { equals: string; mode?: 'insensitive' };
        }>;
      },
    ) =>
      rows.find((r) => {
        if (where?.OR) {
          return where.OR.some((clause) =>
            matchIdFilter(r.patientId, clause.patientId),
          );
        }
        const matchesPositive = matchIdFilter(r.patientId, where?.patientId);
        const excluded = where?.NOT?.patientId
          ? matchIdFilter(r.patientId, where.NOT.patientId)
          : false;
        return matchesPositive && !excluded;
      }) ?? null;

    return {
      createMock,
      prisma: {
        patientAdmission: {
          findMany: vi.fn().mockResolvedValue(activeRows),
          findFirst: vi.fn(async ({ where }) => findById(activeRows, where)),
          findUnique: vi.fn().mockResolvedValue(activeRows[0] ?? null),
          create: createMock,
        },
        patientFinanceProfile: {
          findMany: vi.fn().mockResolvedValue(profileRows),
          findFirst: vi.fn(async ({ where }) => findById(profileRows, where)),
        },
        admissionEpisode: {
          findMany: vi.fn().mockResolvedValue(episodeRows),
          findFirst: vi.fn(async ({ where }) => findById(episodeRows, where)),
        },
        patientArchiveIndex: {
          findMany: vi.fn().mockResolvedValue(archiveRows),
          findFirst: vi.fn(async ({ where }) => findById(archiveRows, where)),
        },
        admissionArchiveOperation: {
          findMany: vi.fn().mockResolvedValue(operationRows),
        },
      } as unknown as PrismaService,
    };
  }

  it('auto-generates the lowest unused patientId sequence without jumping past high manual or archived outliers', async () => {
    const { prisma, createMock } = makePrismaMock({
      activeRows: [{ patientName: 'Sequential One', patientId: 'BSF-PAT-2025-0001' }],
      profileRows: [{ patientName: 'Archived A', patientId: 'BSF-PAT-2025-0002' }],
      episodeRows: [{ patientName: 'Archived B', patientId: 'BSF-PAT-2025-0003' }],
      archiveRows: [{ patientName: 'Archived C', patientId: 'BSF-PAT-2025-9901' }],
      operationRows: [{ patientId: 'BSF-PAT-2025-10000' }],
    });
    const service = new AdmissionsService(
      prisma,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    const created = await service.createAdmission(
      {
        patientName: 'New Released Patient',
        admissionDate: '2025-06-01',
        dischargeDate: '2025-07-01',
        admissionStatus: 'Discharged',
      },
      actor,
      clientInfo,
    );

    expect(created.patientId).toBe('BSF-PAT-2025-0004');
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          patientId: 'BSF-PAT-2025-0004',
          patientName: 'New Released Patient',
        }),
      }),
    );
  });

  it('rejects manually supplied patientId that already belongs to an archived patient profile', async () => {
    const { prisma, createMock } = makePrismaMock({
      activeRows: [],
      profileRows: [{ patientName: 'Archived A', patientId: 'BSF-PAT-2025-0001' }],
    });
    const service = new AdmissionsService(
      prisma,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    await expect(
      service.createAdmission(
        {
          patientName: 'Different Person',
          patientId: 'BSF-PAT-2025-0001',
          admissionDate: '2025-06-01',
          dischargeDate: '2025-07-01',
          admissionStatus: 'Discharged',
        },
        actor,
        clientInfo,
      ),
    ).rejects.toThrow(/already belongs to existing patient profile/i);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('rejects updating patientId regardless of target availability (Patient ID is permanent)', async () => {
    const { prisma } = makePrismaMock({
      activeRows: [
        {
          patientName: 'Active Person',
          patientId: 'BSF-PAT-2026-0002',
          admissionDate: new Date('2026-01-01T00:00:00.000Z'),
          dischargeDate: null,
          admissionStatus: 'Admitted',
          patientAccountId: null,
        } as unknown as { patientName: string; patientId: string },
      ],
      archiveRows: [{ patientName: 'Archived Person', patientId: 'BSF-PAT-2025-0001' }],
    });
    const service = new AdmissionsService(
      prisma,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    await expect(
      service.updateAdmissionByName(
        'Active Person',
        { patientId: 'BSF-PAT-2025-0001' },
        actor,
        clientInfo,
      ),
    ).rejects.toThrow(/Patient ID is permanent once assigned/i);
  });

  it('propagates patient rename, rewrites patientPhotoUrl, and runs discharge dues check inside $transaction (HIGH-A8)', async () => {
    const existingRow = {
      ...SAMPLE_ADMISSION,
      patientName: 'Old Spelling',
      patientId: 'BSF-PAT-2026-0099',
      patientAccountId: 'acct-99',
      currentEpisodeId: 'ep-99',
      patientPhotoKey: 'patient-photos/2026/12/photo.webp',
      patientPhotoUrl:
        '/api/v1/admin/admissions/Old%20Spelling/photo?v=1700000000000',
      admissionDate: new Date('2026-12-08T00:00:00.000Z'),
      dateOfBirth: null,
      followUpAppointmentDate: null,
      lastConsumptionDate: null,
      initialAssessmentDate: null,
      lastSettledCutoffAt: null,
      guardianEmailVerifiedAt: null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      dischargeDate: null,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    };
    const episodeUpdateMany = vi.fn().mockResolvedValue({ count: 2 });
    const archiveIndexUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const archiveOpUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const admissionUpdate = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      ...existingRow,
      ...data,
    }));
    const txFinanceFindMany = vi.fn().mockResolvedValue([
      { transactionType: 'BILL', transactionAmountInr: '500.00', status: 'PENDING' },
    ]);

    const tx = {
      patientAdmission: {
        update: admissionUpdate,
        findUnique: vi.fn().mockResolvedValue({
          patientAccountId: 'acct-99',
          currentEpisodeId: 'ep-99',
          previousTreatmentPeriods: null,
        }),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
        updateMany: episodeUpdateMany,
      },
      patientArchiveIndex: { updateMany: archiveIndexUpdateMany },
      admissionArchiveOperation: { updateMany: archiveOpUpdateMany },
      patientFinancialTransaction: {
        findMany: txFinanceFindMany,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      emailDeliveryJob: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    };

    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(existingRow),
        findMany: vi.fn().mockResolvedValue([existingRow]),
      },
      patientArchiveIndex: { findMany: vi.fn().mockResolvedValue([]) },
      patientFinanceProfile: { findMany: vi.fn().mockResolvedValue([]) },
      admissionEpisode: { findMany: vi.fn().mockResolvedValue([]) },
      patientFinancialTransaction: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;

    const service = new AdmissionsService(
      prisma,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    const renamed = await service.updateAdmissionByName(
      'Old Spelling',
      { patientName: 'New Spelling' },
      actor,
      clientInfo,
    );

    expect(renamed.patientPhotoUrl).toBe(
      '/api/v1/admin/admissions/New%20Spelling/photo?v=1700000000000',
    );
    expect(admissionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          patientName: 'New Spelling',
          patientPhotoUrl:
            '/api/v1/admin/admissions/New%20Spelling/photo?v=1700000000000',
        }),
      }),
    );
    expect(episodeUpdateMany).toHaveBeenCalledWith({
      where: { patientAccountId: 'acct-99' },
      data: { patientName: 'New Spelling' },
    });
    // POST-H11: patient_archive_index preserves its archived snapshot name so
    // validateArchivePairConsistency and pre-rename finance-ledger lookups remain valid.
    expect(archiveIndexUpdateMany).not.toHaveBeenCalled();
    expect(archiveOpUpdateMany).toHaveBeenCalledWith({
      where: { patientId: 'BSF-PAT-2026-0099' },
      data: { patientName: 'New Spelling' },
    });

    await expect(
      service.updateAdmissionByName(
        'Old Spelling',
        { admissionStatus: 'Discharged', dischargeDate: '2026-12-20' },
        actor,
        clientInfo,
      ),
    ).rejects.toThrow(/pending outstanding dues/i);
    expect(txFinanceFindMany).toHaveBeenCalled();
  });
});
