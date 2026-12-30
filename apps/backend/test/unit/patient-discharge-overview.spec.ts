import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { MailerService } from '../../src/infrastructure/mailer/mailer.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';
import { FinanceService } from '../../src/modules/finance/finance.service.js';
import type { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';
import { createSinglePatientStatementJobInDb } from '../../src/modules/finance/statement-queue.util.js';

const actor: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Test Admin',
  roles: ['SUPER_ADMIN'],
  permissions: ['admission:read', 'admission:write', 'finance:read'],
  lastLoginAt: null,
};

function makeBaseAdmissionRow(overrides: Record<string, unknown> = {}) {
  return {
    patientName: 'Rohan Das',
    patientId: 'BSF-PAT-2026-0001',
    fatherName: 'Suresh Das',
    age: 32,
    gender: 'Male',
    dateOfBirth: null,
    patientMobileNumber: '+91 9800000001',
    fullAddress: null,
    occupation: null,
    maritalStatus: null,
    guardianName: 'Suresh Das',
    guardianPhoneNumber: '+91 9800000099',
    guardianEmail: 'guardian@example.com',
    guardianEmailVerified: true,
    guardianEmailVerifiedAt: new Date('2026-12-05T00:00:00.000Z'),
    guardianEmailVerificationNote: 'Verified',
    guardianEmailVerifiedById: actor.id,
    statementEmailExcluded: false,
    statementEmailExclusionReason: null,
    lastSettledCutoffAt: null,
    patientPhotoUrl: null,
    patientPhotoKey: null,
    admissionDate: new Date('2026-12-01T00:00:00.000Z'),
    admissionTime: null,
    referredBy: null,
    admissionType: 'Voluntary',
    admissionStatus: 'Active',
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
    createdById: actor.id,
    updatedById: actor.id,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('Admissions Census, Discharge Pending-Due Guard, Batch Date Guard & Super Admin Finance Overview', () => {
  it('computes Current (with Admitted, Active & Follow-Up breakdown), Discharged (active + unique archived), and Total admission stats', async () => {
    const countMock = vi
      .fn()
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    const activeDischargedFindMany = vi
      .fn()
      .mockResolvedValueOnce([
        { patientId: 'BSF-PAT-2026-0001' },
        { patientId: 'BSF-PAT-2026-0002' },
      ]);
    const archivedDischargedFindMany = vi
      .fn()
      .mockResolvedValueOnce([
        { patientId: 'BSF-PAT-2026-0002' }, // duplicate ID already active -> must not double-count
        { patientId: 'BSF-PAT-2026-0003' },
        { patientId: 'BSF-PAT-2026-0004' },
      ]);
    const service = new AdmissionsService(
      {
        patientAdmission: {
          count: countMock,
          findMany: activeDischargedFindMany,
        },
        patientArchiveIndex: {
          findMany: archivedDischargedFindMany,
        },
      } as unknown as PrismaService,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const stats = await service.getAdmissionStats();
    expect(stats).toEqual({
      current: 6,
      admitted: 3,
      active: 2,
      followUp: 1,
      discharged: 4,
      dischargedActive: 2,
      dischargedArchived: 2,
      total: 10,
    });
    expect(countMock).toHaveBeenCalledTimes(3);
    expect(activeDischargedFindMany).toHaveBeenCalledTimes(1);
    expect(archivedDischargedFindMany).toHaveBeenCalledTimes(1);
  });

  it('blocks duplicate patient names case-insensitively across active, archived, and finance profile records', async () => {
    const actor = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@bsf.local',
      fullName: 'Admin User',
      lastLoginAt: null,
      roles: ['ADMIN'],
      permissions: ['admission:write', 'admission:read'],
    };
    const client = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

    // 1. Collides with active record (different casing + extra whitespace)
    const svcActive = new AdmissionsService(
      {
        patientAdmission: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              { patientName: 'Rohan Das', patientId: 'BSF-PAT-2026-0001' },
            ]),
        },
        patientArchiveIndex: { findMany: vi.fn().mockResolvedValue([]) },
        patientFinanceProfile: { findMany: vi.fn().mockResolvedValue([]) },
        admissionEpisode: { findMany: vi.fn().mockResolvedValue([]) },
      } as unknown as PrismaService,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );
    await expect(
      svcActive.createAdmission(
        { patientName: '  rohan   das ', admissionDate: '2026-12-22', admissionStatus: 'Admitted' },
        actor,
        client,
      ),
    ).rejects.toThrow(/already exists.*ignoring case and extra spaces/i);

    // 2. Collides with archived patient -> directs staff to Admission Archive or qualifier
    const svcArchived = new AdmissionsService(
      {
        patientAdmission: { findMany: vi.fn().mockResolvedValue([]) },
        patientArchiveIndex: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              { patientName: 'Rohan Das', patientId: 'BSF-PAT-2026-0001' },
            ]),
        },
        patientFinanceProfile: { findMany: vi.fn().mockResolvedValue([]) },
        admissionEpisode: { findMany: vi.fn().mockResolvedValue([]) },
      } as unknown as PrismaService,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );
    await expect(
      svcArchived.createAdmission(
        { patientName: 'Rohan Das', admissionDate: '2026-12-22', admissionStatus: 'Admitted' },
        actor,
        client,
      ),
    ).rejects.toThrow(/\/admin\/admissions\/archives/);

    // 3. Collides with existing finance profile (even without active/archived row)
    const svcProfile = new AdmissionsService(
      {
        patientAdmission: { findMany: vi.fn().mockResolvedValue([]) },
        patientArchiveIndex: { findMany: vi.fn().mockResolvedValue([]) },
        patientFinanceProfile: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              { patientName: 'Rohan Das', patientId: 'BSF-PAT-2026-0001' },
            ]),
        },
        admissionEpisode: { findMany: vi.fn().mockResolvedValue([]) },
      } as unknown as PrismaService,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );
    await expect(
      svcProfile.createAdmission(
        { patientName: 'Rohan Das', admissionDate: '2026-12-22', admissionStatus: 'Admitted' },
        actor,
        client,
      ),
    ).rejects.toThrow(/Patient Finance/);

    // 4. Collides with historical admission episode
    const svcEpisode = new AdmissionsService(
      {
        patientAdmission: { findMany: vi.fn().mockResolvedValue([]) },
        patientArchiveIndex: { findMany: vi.fn().mockResolvedValue([]) },
        patientFinanceProfile: { findMany: vi.fn().mockResolvedValue([]) },
        admissionEpisode: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              { patientName: 'Rohan Das', patientId: 'BSF-PAT-2026-0001' },
            ]),
        },
      } as unknown as PrismaService,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );
    await expect(
      svcEpisode.createAdmission(
        { patientName: '  rohan   das  ', admissionDate: '2026-12-22', admissionStatus: 'Admitted' },
        actor,
        client,
      ),
    ).rejects.toThrow(/historical admission episode/i);
  });

  it('lists archived patients in suggestions only when includeArchived=true and tags isArchived accurately', async () => {
    const admissionFindMany = vi.fn().mockImplementation(
      ({ where }: { where?: { patientId?: { in?: string[] } } }) => {
        if (where?.patientId?.in) {
          return Promise.resolve([{ patientId: 'BSF-PAT-2026-0001' }]);
        }
        return Promise.resolve([
          {
            patientName: 'Active Patient',
            patientId: 'BSF-PAT-2026-0001',
            admissionDate: new Date('2026-12-01T00:00:00.000Z'),
            admissionStatus: 'Active',
            guardianEmail: 'a@example.com',
            guardianEmailVerified: true,
            statementEmailExcluded: false,
          },
        ]);
      },
    );
    const profileFindMany = vi.fn().mockResolvedValue([
      {
        patientName: 'Active Patient',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: new Date('2026-12-01T00:00:00.000Z'),
        admissionStatus: 'Active',
        guardianEmail: 'a@example.com',
        guardianEmailVerified: true,
        statementEmailExcluded: false,
      },
      {
        patientName: 'Archived Patient',
        patientId: 'BSF-PAT-2026-0002',
        admissionDate: new Date('2026-09-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        guardianEmail: 'b@example.com',
        guardianEmailVerified: true,
        statementEmailExcluded: false,
      },
    ]);

    const service = new AdmissionsService(
      {
        patientAdmission: { findMany: admissionFindMany },
        patientFinanceProfile: { findMany: profileFindMany },
      } as unknown as PrismaService,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const activeOnly = await service.listSuggestions({
      q: 'Patient',
      limit: 15,
      includeArchived: false,
    });
    expect(activeOnly).toHaveLength(1);
    expect(activeOnly[0]?.patientId).toBe('BSF-PAT-2026-0001');
    expect(activeOnly[0]?.isArchived).toBe(false);

    const withArchived = await service.listSuggestions({
      q: 'Patient',
      limit: 15,
      includeArchived: true,
    });
    expect(withArchived).toHaveLength(2);
    expect(withArchived[0]?.isArchived).toBe(false);
    expect(withArchived[1]?.patientId).toBe('BSF-PAT-2026-0002');
    expect(withArchived[1]?.isArchived).toBe(true);
  });

  it('blocks marking a patient Discharged when pending dues exist, while permitting Advance balances', async () => {
    let row = makeBaseAdmissionRow({ admissionStatus: 'Active' });
    let txRows: Array<{
      transactionType: string;
      transactionAmountInr: string;
      status: string;
    }> = [
      {
        transactionType: 'BILL',
        transactionAmountInr: '5000.00',
        status: 'PENDING',
      },
      {
        transactionType: 'PAYMENT',
        transactionAmountInr: '2000.00',
        status: 'COMPLETED',
      },
    ];

    const prismaMock = {
      patientAdmission: {
        findUnique: vi.fn().mockImplementation(async () => row),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockImplementation(async () => txRows),
      },
      $transaction: vi.fn().mockImplementation(async (fn) =>
        fn({
          patientFinancialTransaction: {
            findMany: vi.fn().mockImplementation(async () => txRows),
          },
          patientAdmission: {
            update: vi.fn().mockImplementation(async ({ data }) => {
              row = { ...row, ...data };
              return row;
            }),
          },
          emailDeliveryJob: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
        }),
      ),
    } as unknown as PrismaService;

    const service = new AdmissionsService(
      prismaMock,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn(null)) } as never,
    );

    // 1. Pending due = 3000 -> MUST throw BadRequestException
    await expect(
      service.updateAdmissionByName(
        'Rohan Das',
        { admissionStatus: 'Discharged' },
        actor,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(BadRequestException);

    // 2. Discharged without dischargeDate MUST reject (#7)
    txRows = [
      {
        transactionType: 'ADVANCE',
        transactionAmountInr: '1500.00',
        status: 'COMPLETED',
      },
    ];
    await expect(
      service.updateAdmissionByName(
        'Rohan Das',
        { admissionStatus: 'Discharged' },
        actor,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/Discharge Date is required/);

    // 3. Discharged with dischargeDate < admissionDate MUST reject (#7)
    await expect(
      service.updateAdmissionByName(
        'Rohan Das',
        { admissionStatus: 'Discharged', dischargeDate: '2026-11-15' },
        actor,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/Discharge Date cannot be earlier/);

    // 4. Advance = 1500 (no due) + valid dischargeDate -> MUST succeed
    const updated = await service.updateAdmissionByName(
      'Rohan Das',
      { admissionStatus: 'Discharged', dischargeDate: '2026-12-20' },
      actor,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(updated.admissionStatus).toBe('Discharged');
    expect(updated.dischargeDate).toBe('2026-12-20');
  });

  it('rejects single-patient batch queuing if admissionDate is after the selected statement month/period end with no transactions in that period', async () => {
    const prismaMock = {
      patientAdmission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          patientName: 'December Patient',
          patientId: 'BSF-PAT-2026-0099',
          admissionDate: new Date('2026-12-05T00:00:00.000Z'),
          admissionStatus: 'Admitted',
          assignedRoomBedNo: null,
          dischargeDate: null,
          lastSettledCutoffAt: null,
        }),
      },
      patientFinancialTransaction: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    await expect(
      createSinglePatientStatementJobInDb(prismaMock as never, {
        patientName: 'December Patient',
        preset: 'previous_month',
        now: new Date('2026-12-18T10:00:00.000Z'),
      }),
    ).rejects.toThrow(/admitted on 2026-12-05/i);
  });

  it('allows single-patient PDF queueing for re-admitted patients when at least 1 transaction exists in the selected prior month', async () => {
    const readmittedPatient = {
      patientName: 'Readmitted Patient',
      patientId: 'BSF-PAT-2026-0100',
      admissionDate: new Date('2026-12-05T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      assignedRoomBedNo: 'A1',
      dischargeDate: null,
      lastSettledCutoffAt: null,
      guardianEmail: 'g@example.com',
      guardianEmailVerified: true,
    };

    const countTxMock = vi.fn().mockResolvedValue(1);
    const prismaMock = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(readmittedPatient),
        findUniqueOrThrow: vi.fn().mockResolvedValue(readmittedPatient),
      },
      patientFinancialTransaction: {
        count: countTxMock,
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-nov-1',
            patientName: 'Readmitted Patient',
            transactionType: 'BILL',
            category: 'TREATMENT_FEE',
            currency: 'INR',
            transactionAmountInr: '5000.00',
            transactionDate: new Date('2026-11-15T00:00:00.000Z'),
            transactionReason: 'Prior treatment balance',
            paymentMethod: null,
            referenceNo: null,
            status: 'COMPLETED',
            isSettled: true,
            settledAt: new Date('2026-11-15T00:00:00.000Z'),
            cancelledOrRefundedAt: null,
            statusNote: null,
            createdAt: new Date('2026-11-15T00:00:00.000Z'),
          },
        ]),
      },
      invoiceJob: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'job-readmit-1' }),
      },
      invoiceBatch: {
        create: vi.fn().mockResolvedValue({ id: 'batch-readmit-1' }),
      },
      patientStatement: {
        create: vi.fn().mockResolvedValue({
          id: 'stmt-readmit-1',
          statementNumber: 'STMT-202611-BSF-PAT-2026-0100',
        }),
      },
      patientStatementVersion: {
        create: vi.fn().mockResolvedValue({ id: 'ver-readmit-1' }),
      },
      $transaction: vi
        .fn()
        .mockImplementation(async (fn) => fn(prismaMock)),
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prismaMock,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { dispatchStatementWorker: vi.fn() } as unknown as GithubActionsDispatchService,
    );

    // 1. Direct queue helper allows prior month when >= 1 tx exists
    const directRes = await createSinglePatientStatementJobInDb(
      prismaMock as never,
      {
        patientName: 'Readmitted Patient',
        preset: 'previous_month',
        now: new Date('2026-12-18T10:00:00.000Z'),
      },
    );
    expect(directRes.created).toBe(true);
    expect(directRes.batchId).toBe('batch-readmit-1');
    expect(directRes.jobId).toBe('job-readmit-1');

    // 2. Service layer generateSingleStatement also allows prior month when >= 1 tx exists
    const serviceRes = await service.generateSingleStatement(
      {
        patientName: 'Readmitted Patient',
        preset: 'custom',
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        dispatchWorker: false,
      },
      actor,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(serviceRes.created).toBe(true);
    expect(serviceRes.statementId).toBe('stmt-readmit-1');
    expect(prismaMock.patientFinancialTransaction.findMany).toHaveBeenCalled();
  });

  it('aggregates active balances and discharged outstanding settlements and emails SUPER_ADMIN tabular report', async () => {
    const patients = [
      {
        patientName: 'Patient Due',
        patientId: 'BSF-PAT-2026-0001',
        admissionStatus: 'Active',
        admissionDate: new Date('2026-11-01T00:00:00.000Z'),
        dischargeDate: null,
        fatherName: 'Father A',
        guardianName: 'Guardian One',
        guardianPhoneNumber: '+91 9000000001',
        guardianEmail: 'g1@example.com',
        guardianEmailVerified: true,
        transactions: [
          {
            transactionType: 'BILL',
            transactionAmountInr: '4000.00',
            status: 'PENDING',
          },
        ],
      },
      {
        patientName: 'Patient Advance',
        patientId: 'BSF-PAT-2026-0002',
        admissionStatus: 'Admitted',
        admissionDate: new Date('2026-11-05T00:00:00.000Z'),
        dischargeDate: null,
        fatherName: 'Father B',
        guardianName: 'Guardian Two',
        guardianPhoneNumber: '+91 9000000002',
        guardianEmail: null,
        guardianEmailVerified: false,
        transactions: [
          {
            transactionType: 'ADVANCE',
            transactionAmountInr: '2500.00',
            status: 'COMPLETED',
          },
        ],
      },
      {
        patientName: 'Patient Discharged Unsettled',
        patientId: 'BSF-PAT-2026-0003',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-10-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-12-01T00:00:00.000Z'),
        fatherName: 'Father C',
        guardianName: 'Guardian Three',
        guardianPhoneNumber: '+91 9000000003',
        guardianEmail: 'g3@example.com',
        guardianEmailVerified: true,
        transactions: [
          {
            transactionType: 'BILL',
            transactionAmountInr: '1800.00',
            status: 'PENDING',
          },
        ],
      },
      {
        patientName: 'Patient Discharged Clean',
        patientId: 'BSF-PAT-2026-0004',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-09-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-10-15T00:00:00.000Z'),
        fatherName: 'Father D',
        guardianName: 'Guardian Four',
        guardianPhoneNumber: '+91 9000000004',
        guardianEmail: null,
        guardianEmailVerified: false,
        transactions: [],
      },
      {
        patientName: 'Patient Discharged Advance',
        patientId: 'BSF-PAT-2026-0005',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-09-10T00:00:00.000Z'),
        dischargeDate: new Date('2026-11-05T00:00:00.000Z'),
        fatherName: 'Father E',
        guardianName: 'Guardian Five',
        guardianPhoneNumber: '+91 9000000005',
        guardianEmail: 'g5@example.com',
        guardianEmailVerified: true,
        transactions: [
          {
            transactionType: 'ADVANCE',
            transactionAmountInr: '5000.00',
            status: 'COMPLETED',
          },
          {
            transactionType: 'BILL',
            transactionAmountInr: '3500.00',
            status: 'PENDING',
          },
        ],
      },
    ];

    const mailerSendMock = vi.fn().mockResolvedValue({
      recipients: ['owner@bsf.local'],
      provider: 'resend',
      messageIds: ['msg_123'],
    });
    const auditMock = { record: vi.fn() } as unknown as AuditLogsService;

    const prismaMock = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue(patients),
      },
      adminUser: {
        findMany: vi.fn().mockResolvedValue([{ email: 'owner@bsf.local' }]),
      },
      auditLog: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const service = new FinanceService(prismaMock, auditMock, {
      sendSuperAdminFinanceOverviewEmail: mailerSendMock,
    } as unknown as MailerService);

    const overview = await service.getPatientsFinanceOverview();
    expect(overview.summary.activeCount).toBe(2);
    expect(overview.summary.activeDueCount).toBe(1);
    expect(overview.summary.activeDueTotalInr).toBe(4000);
    expect(overview.summary.activeAdvanceCount).toBe(1);
    expect(overview.summary.activeAdvanceTotalInr).toBe(2500);
    expect(overview.summary.dischargedOutstandingCount).toBe(1);
    expect(overview.summary.dischargedOutstandingTotalInr).toBe(1800);
    expect(overview.summary.dischargedAdvanceCount).toBe(1);
    expect(overview.summary.dischargedAdvanceTotalInr).toBe(1500);
    expect(overview.summary.totalOutstandingCount).toBe(2);
    expect(overview.summary.totalOutstandingInr).toBe(5800);
    expect(overview.outstandingPatients).toHaveLength(2);
    expect(overview.dischargedOutstandingPatients[0]?.patientName).toBe(
      'Patient Discharged Unsettled',
    );
    expect(overview.dischargedAdvancePatients).toHaveLength(1);
    expect(overview.dischargedAdvancePatients[0]?.patientName).toBe(
      'Patient Discharged Advance',
    );
    expect(overview.dischargedAdvancePatients[0]?.advanceInr).toBe(1500);
    expect(
      overview.dischargedAdvancePatients.some(
        (r) => r.patientName === 'Patient Discharged Clean',
      ),
    ).toBe(false);
    expect(overview.activePatients[1]?.guardianPhoneNumber).toBe(
      '+91 9000000002',
    );

    const emailRes = await service.emailSuperAdminFinanceOverview(actor, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(emailRes.sent).toBe(true);
    expect(emailRes.recipients).toEqual(['owner@bsf.local']);
    expect(mailerSendMock).toHaveBeenCalledTimes(1);
    const emailedPayload = mailerSendMock.mock.calls[0]?.[0];
    expect(emailedPayload.rows).toHaveLength(4);
    expect(
      emailedPayload.rows.some(
        (r: { patientName: string }) =>
          r.patientName === 'Patient Discharged Advance',
      ),
    ).toBe(true);
    expect(
      emailedPayload.rows.some(
        (r: { patientName: string }) =>
          r.patientName === 'Patient Discharged Clean',
      ),
    ).toBe(false);
    expect(emailedPayload.summary).toMatchObject({
      dischargedAdvanceCount: 1,
      dischargedAdvanceTotalInr: 1500,
    });

    const duesOnlyRes = await service.emailSuperAdminFinanceOverview(
      actor,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      { duesOnly: true },
    );
    expect(duesOnlyRes.duesOnly).toBe(true);
    expect(duesOnlyRes.totalPatientsReported).toBe(2);
    expect(mailerSendMock.mock.calls[1]?.[0].rows).toHaveLength(2);

    // Duplicate-send cooldown guard
    (
      prismaMock.auditLog.findFirst as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ createdAt: new Date() });
    await expect(
      service.emailSuperAdminFinanceOverview(actor, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(/already emailed recently/i);
  });

  it('permits single-patient archived statement queueing even when guardian email is unverified', async () => {
    const unverifiedPatient = {
      patientName: 'Unverified Guardian Patient',
      patientId: 'BSF-PAT-2026-0077',
      admissionDate: new Date('2026-10-01T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      assignedRoomBedNo: null,
      dischargeDate: null,
      lastSettledCutoffAt: null,
      guardianEmail: null,
      guardianEmailVerified: false,
    };

    const prismaMock = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(unverifiedPatient),
        findUniqueOrThrow: vi.fn().mockResolvedValue(unverifiedPatient),
      },
      invoiceJob: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'job-unv-1' }),
      },
      patientFinancialTransaction: {
        count: vi.fn().mockResolvedValue(1),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-unv-1',
            patientName: 'Unverified Guardian Patient',
            transactionType: 'BILL',
            category: 'TREATMENT_FEE',
            currency: 'INR',
            transactionAmountInr: '2000.00',
            transactionDate: new Date('2026-10-15T00:00:00.000Z'),
            transactionReason: 'Monthly fee',
            paymentMethod: null,
            referenceNo: null,
            status: 'COMPLETED',
            isSettled: true,
            settledAt: new Date('2026-10-15T00:00:00.000Z'),
            cancelledOrRefundedAt: null,
            statusNote: null,
            createdAt: new Date('2026-10-15T00:00:00.000Z'),
          },
        ]),
      },
      invoiceBatch: {
        create: vi.fn().mockResolvedValue({ id: 'batch-unv-1' }),
      },
      patientStatement: {
        create: vi.fn().mockResolvedValue({
          id: 'stmt-unv-1',
          statementNumber: 'BSF-STMT-202611-0077-AAAAAA',
        }),
      },
      patientStatementVersion: {
        create: vi.fn().mockResolvedValue({ id: 'ver-unv-1' }),
      },
      $transaction: vi
        .fn()
        .mockImplementation(async (fn) => fn(prismaMock)),
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prismaMock,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { dispatchStatementWorker: vi.fn() } as unknown as GithubActionsDispatchService,
    );

    const queued = await service.generateSingleStatement(
      {
        patientName: 'Unverified Guardian Patient',
        preset: 'overall',
        dispatchWorker: false,
      },
      actor,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(queued.created).toBe(true);
    expect(queued.batchId).toBe('batch-unv-1');
    expect(queued.statementId).toBe('stmt-unv-1');
  });

  it('rejects Queue PDF for any patient with zero transactions in the selected period (even when admitted before the period)', async () => {
    const activePatient = {
      patientName: 'No Tx Patient',
      patientId: 'BSF-PAT-2026-0088',
      admissionDate: new Date('2026-09-01T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      assignedRoomBedNo: null,
      dischargeDate: null,
      lastSettledCutoffAt: null,
      guardianEmail: 'g@example.com',
      guardianEmailVerified: true,
    };

    const prismaMock = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(activePatient),
        findUniqueOrThrow: vi.fn().mockResolvedValue(activePatient),
      },
      patientFinancialTransaction: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prismaMock,
      {} as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { dispatchStatementWorker: vi.fn() } as unknown as GithubActionsDispatchService,
    );

    await expect(
      service.generateSingleStatement(
        {
          patientName: 'No Tx Patient',
          preset: 'custom',
          fromDate: '2026-11-01',
          toDate: '2026-11-30',
          dispatchWorker: false,
        },
        actor,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/No financial transactions exist.*2026-11-01 to 2026-11-30/i);

    await expect(
      createSinglePatientStatementJobInDb(prismaMock as never, {
        patientName: 'No Tx Patient',
        preset: 'previous_month',
        now: new Date('2026-12-18T10:00:00.000Z'),
      }),
    ).rejects.toThrow(/No financial transactions exist.*2026-11-01 to 2026-11-30/i);
  });
});
