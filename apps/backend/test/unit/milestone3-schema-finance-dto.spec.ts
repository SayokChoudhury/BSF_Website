import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import {
  sanitizeAuditMetadata,
  type AuditLogsService,
} from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import {
  createFinanceTransactionSchema,
  LEDGER_TRANSACTION_TYPES,
} from '../../src/modules/finance/dto/finance.dto.js';

describe('Step 64 Milestone 3 — Finance DTO Types, Guardian Verification Reset & PII Redaction', () => {
  it('permits 5 active DEC-07 FinanceTransactionType values and rejects EXPENSE and unsupported types', () => {
    expect([...LEDGER_TRANSACTION_TYPES]).toEqual([
      'BILL',
      'PAYMENT',
      'ADVANCE',
      'ADJUSTMENT',
      'REFUND',
    ]);

    for (const txType of LEDGER_TRANSACTION_TYPES) {
      const parsed = createFinanceTransactionSchema.parse({
        patientName: 'Synthetic Patient',
        transactionType: txType,
        transactionAmountInr: 2500.5,
        transactionDate: '2026-12-15',
        transactionReason: `Test entry for ${txType}`,
      });
      expect(parsed.transactionType).toBe(txType);
      expect(parsed.currency).toBe('INR');
    }

    expect(() =>
      createFinanceTransactionSchema.parse({
        patientName: 'Synthetic Patient',
        transactionType: 'EXPENSE',
        transactionAmountInr: 100,
        transactionDate: '2026-12-15',
        transactionReason: 'Deprecated Direct Expense',
      }),
    ).toThrow();

    expect(() =>
      createFinanceTransactionSchema.parse({
        patientName: 'Synthetic Patient',
        transactionType: 'CRYPTO',
        transactionAmountInr: 100,
        transactionDate: '2026-12-15',
        transactionReason: 'Invalid type',
      }),
    ).toThrow();
  });

  it('atomically resets guardianEmailVerified when guardianEmail changes and preserves verification otherwise', async () => {
    const existingRow = {
      patientName: 'Synthetic Patient',
      patientId: 'BSF-PAT-2026-0001',
      fatherName: null,
      age: 30,
      gender: 'Male',
      dateOfBirth: null,
      patientMobileNumber: null,
      fullAddress: null,
      occupation: null,
      maritalStatus: null,
      guardianName: 'Guardian Name',
      guardianPhoneNumber: null,
      guardianEmail: 'old.guardian@example.com',
      guardianEmailVerified: true,
      guardianEmailVerifiedAt: new Date('2026-12-10T10:00:00.000Z'),
      guardianEmailVerificationNote: 'Signed form #12',
      guardianEmailVerifiedById: '11111111-1111-4111-8111-111111111111',
      statementEmailExcluded: false,
      statementEmailExclusionReason: null,
      lastSettledCutoffAt: null,
      patientPhotoUrl: null,
      patientPhotoKey: null,
      admissionDate: new Date('2026-12-01T00:00:00.000Z'),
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
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      updatedAt: new Date('2026-12-10T10:00:00.000Z'),
    };

    const updateMock = vi.fn(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...existingRow,
        ...data,
      }),
    );

    const emailCancelMock = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(existingRow),
        update: updateMock,
      },
      emailDeliveryJob: {
        updateMany: emailCancelMock,
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          patientAdmission: { update: updateMock },
          emailDeliveryJob: { updateMany: emailCancelMock },
        }),
      ),
    } as unknown as PrismaService;

    const service = new AdmissionsService(
      prisma,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    const actor: AuthenticatedUserView = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@bsf.local',
      fullName: 'Admin',
      lastLoginAt: null,
      roles: ['ADMIN'],
      permissions: ['admission:write'],
    };

    // Updating unrelated field preserves existing verification
    const sameEmailRes = await service.updateAdmissionByName(
      'Synthetic Patient',
      { assignedRoomBedNo: 'Room-09' },
      actor,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(sameEmailRes.guardianEmailVerified).toBe(true);

    // Changing guardianEmail must reset verification fields atomically
    const changedEmailRes = await service.updateAdmissionByName(
      'Synthetic Patient',
      { guardianEmail: 'new.guardian@example.com' },
      actor,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(changedEmailRes.guardianEmail).toBe('new.guardian@example.com');
    expect(changedEmailRes.guardianEmailVerified).toBe(false);
    expect(changedEmailRes.guardianEmailVerifiedAt).toBeNull();
    expect(changedEmailRes.guardianEmailVerificationNote).toBeNull();
  });

  it('redacts sensitive statement, email, and presigned URL keys in audit metadata', () => {
    const clean = sanitizeAuditMetadata({
      statementNumber: 'BSF-STMT-202611-0001',
      guardianEmail: 'secret.guardian@example.com',
      recipientEmail: 'secret.recipient@example.com',
      presignedUrl: 'https://s3.example/signed?X-Amz-Signature=abc',
      signedUrl: 'https://s3.example/signed2',
      snapshotPayloadJson: { sensitive: true },
      statementHtml: '<html>secret</html>',
    });

    expect(clean).toEqual({
      statementNumber: 'BSF-STMT-202611-0001',
      guardianEmail: '[REDACTED]',
      recipientEmail: '[REDACTED]',
      presignedUrl: '[REDACTED]',
      signedUrl: '[REDACTED]',
      snapshotPayloadJson: '[REDACTED]',
      statementHtml: '[REDACTED]',
    });
  });
});
