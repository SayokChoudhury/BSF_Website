import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  ArchiveOperationType,
  EmailCampaignStatus,
  EmailDeliveryStatus,
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
  JobQueueStatus,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
  StatementPeriodType,
  TriggerSource,
} from '../../src/generated/prisma/client.js';
import { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import { hashPatientId } from '../../src/modules/admissions/patient-id.util.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Complete Permanent Patient Record Deletion (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const archiveBucket = 'bsf-patient-admission-archive-preprod';
  const invoiceBucket = 'bsf-preprod-invoices';
  const encKeyBuf = Buffer.alloc(32, 0xab);

  const inMemoryB2 = new Map<string, Buffer>();
  const inMemoryInvoices = new Map<string, Buffer>();
  const inMemoryLegacyMedia = new Map<string, Buffer>();

  const users = {
    SUPER_ADMIN: 'e2e-del-super@bsf.local',
    ADMIN: 'e2e-del-admin@bsf.local',
    CONTENT_MANAGER: 'e2e-del-cm@bsf.local',
    ENQUIRY_MANAGER: 'e2e-del-em@bsf.local',
  };
  const password = 'DeleteE2ePassword@123';
  const sessions = {} as Record<
    keyof typeof users,
    { cookies: string[]; csrf: string }
  >;

  const activeName = 'E2E DEL Active Full';
  const activeId = 'BSF-PAT-2026-9801';
  const siblingName = 'E2E DEL Active Full';
  const siblingId = 'BSF-PAT-2026-98010';
  const siblingActualName = 'E2E DEL Sibling Keep';

  const archivedName = 'E2E DEL Archived Full';
  const archivedId = 'BSF-PAT-2025-9802';

  const allIds = [activeId, siblingId, archivedId];
  const allNames = [activeName, siblingActualName, archivedName];
  const webhookMsgIds = [
    'e2e-del-msg-sole-1',
    'e2e-del-msg-shared-1',
    'e2e-del-msg-sibling-1',
  ];

  const createdBatchIds: string[] = [];
  const createdCampaignIds: string[] = [];

  async function cleanupSynthetic() {
    await prisma.webhookEvent.deleteMany({
      where: { providerMessageId: { in: webhookMsgIds } },
    });
    await prisma.emailDeliveryJob.deleteMany({
      where: { patientName: { in: allNames } },
    });
    await prisma.invoiceJob.deleteMany({
      where: { statement: { patientName: { in: allNames } } },
    });
    await prisma.patientStatementVersion.deleteMany({
      where: { statement: { patientName: { in: allNames } } },
    });
    await prisma.patientStatement.deleteMany({
      where: { patientName: { in: allNames } },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: { in: allNames } },
    });
    await prisma.admissionArchiveOperation.deleteMany({
      where: { patientId: { in: allIds } },
    });
    await prisma.patientArchiveIndex.deleteMany({
      where: { patientId: { in: allIds } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientId: { in: allIds } },
    });
    await prisma.admissionEpisode.deleteMany({
      where: { patientId: { in: allIds } },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientId: { in: allIds } },
    });
    await prisma.retiredPatientId.deleteMany({
      where: { patientIdHash: { in: allIds.map((id) => hashPatientId(id)) } },
    });
    if (createdCampaignIds.length > 0) {
      await prisma.emailCampaign.deleteMany({
        where: { id: { in: createdCampaignIds } },
      });
    }
    if (createdBatchIds.length > 0) {
      await prisma.invoiceBatch.deleteMany({
        where: { id: { in: createdBatchIds } },
      });
    }
    await prisma.adminUser.deleteMany({
      where: { email: { in: Object.values(users) } },
    });
  }

  beforeAll(async () => {
    process.env.ADMISSION_ARCHIVE_S3_BUCKET = archiveBucket;
    process.env.ADMISSION_ARCHIVE_ENCRYPTION_KEY = encKeyBuf.toString('hex');

    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const mockArchiveStorage = {
      loadConfig: () => ({
        environment: 'preprod' as const,
        bucket: archiveBucket,
        endpoint: 'https://s3.us-east-005.backblazeb2.com',
        region: 'us-east-005',
        accessKeyId: 'mock-key',
        secretAccessKey: 'mock-secret',
        encryptionKey: encKeyBuf,
      }),
      listArchiveKeysByPrefix: async (_cfg: unknown, prefix: string) =>
        [...inMemoryB2.keys()].filter((k) => k.startsWith(prefix)),
      deleteAndVerifyExactKeys: async (_cfg: unknown, keys: string[]) => {
        const deletedKeys: string[] = [];
        for (const rawKey of keys) {
          const normalized = rawKey.replace(/^\/+/, '');
          inMemoryB2.delete(normalized);
          deletedKeys.push(normalized);
        }
        return {
          deletedKeys,
          deletedVersionsCount: deletedKeys.length,
          failedKeys: [],
        };
      },
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AdmissionArchiveStorageService)
      .useValue(mockArchiveStorage)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();

    prisma = app.get(PrismaService);
    const storage = app.get(ObjectStorageService);

    vi.spyOn(storage, 'getInvoiceBucket').mockReturnValue(invoiceBucket);
    vi.spyOn(storage, 'listPrivateInvoiceObjects').mockImplementation(
      async (prefix: string) =>
        [...inMemoryInvoices.keys()]
          .filter((k) => k.startsWith(prefix))
          .map((key) => ({
            key,
            size: inMemoryInvoices.get(key)?.length ?? 0,
            lastModified: new Date(),
          })),
    );
    vi.spyOn(storage, 'deleteAndVerifyPrivateInvoiceObject').mockImplementation(
      async (key: string) => {
        inMemoryInvoices.delete(key.replace(/^\/+/, ''));
      },
    );
    vi.spyOn(storage, 'deleteAndVerifyMediaObject').mockImplementation(
      async (key: string) => {
        inMemoryLegacyMedia.delete(key.replace(/^\/+/, ''));
      },
    );

    await cleanupSynthetic();

    const passwordHash = await argon2.hash(password);
    for (const [roleCode, email] of Object.entries(users) as Array<
      [keyof typeof users, string]
    >) {
      const role = await prisma.role.findUniqueOrThrow({
        where: { name: roleCode },
      });
      const user = await prisma.adminUser.create({
        data: {
          email,
          fullName: `E2E Delete ${roleCode}`,
          passwordHash,
          isActive: true,
        },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId: role.id },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Origin', trustedOrigin)
        .send({ email, password })
        .expect(200);
      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      sessions[roleCode] = { cookies, csrf: extractCsrfValue(cookies) };
    }
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanupSynthetic();
    await app.close();
  });

  it('enforces SUPER_ADMIN-only admission:delete RBAC and confirmation checks', async () => {
    const targetPdf = `invoices/preprod/2026/05/E2E_DEL_Active_Full_${activeId}/BSF-DEL-001.pdf`;
    const siblingPdf = `invoices/preprod/2026/05/E2E_DEL_Sibling_Keep_${siblingId}/BSF-DEL-SIB.pdf`;
    const activePhoto = 'patient-photos/2026/e2e-del-active.webp';
    const siblingPhoto = 'patient-photos/2026/e2e-del-sibling.webp';

    inMemoryInvoices.set(targetPdf, Buffer.from('pdf-target'));
    inMemoryInvoices.set(siblingPdf, Buffer.from('pdf-sibling'));
    inMemoryInvoices.set(activePhoto, Buffer.from('photo-target'));
    inMemoryInvoices.set(siblingPhoto, Buffer.from('photo-sibling'));

    const activeProfile = await prisma.patientFinanceProfile.create({
      data: {
        patientId: activeId,
        patientName: activeName,
        admissionStatus: 'Admitted',
        admissionDate: new Date('2026-04-01'),
        patientPhotoKey: activePhoto,
      },
    });
    const activeAdm = await prisma.patientAdmission.create({
      data: {
        patientId: activeId,
        patientName: activeName,
        patientAccountId: activeProfile.id,
        admissionDate: new Date('2026-04-01'),
        admissionStatus: 'Admitted',
        patientPhotoKey: activePhoto,
      },
    });
    // DB trigger auto-creates Episode #1 from patient_admissions; add a second historical episode.
    await prisma.admissionEpisode.create({
      data: {
        patientAccountId: activeProfile.id,
        patientId: activeId,
        patientName: activeName,
        admissionDate: new Date('2025-10-01'),
        dischargeDate: new Date('2025-11-01'),
        admissionStatus: 'Discharged',
        episodeSequence: 2,
        isCurrentActive: false,
        isHistorical: true,
        source: 'MANUAL_HISTORY',
      },
    });
    const activeEpisode = await prisma.admissionEpisode.findFirstOrThrow({
      where: {
        patientAccountId: activeProfile.id,
        admissionDate: new Date('2026-04-01'),
      },
    });
    await prisma.patientFinancialTransaction.create({
      data: {
        patientName: activeName,
        patientAccountId: activeProfile.id,
        episodeId: activeEpisode.id,
        transactionType: FinanceTransactionType.BILL,
        category: FinanceCategory.TREATMENT_FEE,
        transactionAmountInr: 15000,
        transactionDate: new Date('2026-04-10T10:00:00Z'),
        transactionReason: 'E2E delete test bill',
        paymentMethod: FinancePaymentMethod.N_A,
        status: FinanceTransactionStatus.COMPLETED,
      },
    });

    const siblingProfile = await prisma.patientFinanceProfile.create({
      data: {
        patientId: siblingId,
        patientName: siblingActualName,
        admissionStatus: 'Admitted',
        admissionDate: new Date('2026-04-02'),
        patientPhotoKey: siblingPhoto,
      },
    });
    await prisma.patientAdmission.create({
      data: {
        patientId: siblingId,
        patientName: siblingActualName,
        patientAccountId: siblingProfile.id,
        admissionDate: new Date('2026-04-02'),
        admissionStatus: 'Admitted',
        patientPhotoKey: siblingPhoto,
      },
    });

    // Sole batch + shared batch
    const soleBatch = await prisma.invoiceBatch.create({
      data: {
        idempotencyKey: `E2E-DEL-SOLE-BATCH-${Date.now()}`,
        batchType: StatementBatchType.INDIVIDUAL_MANUAL,
        billingYearMonth: '2026-04',
        periodStart: new Date('2026-04-01T00:00:00Z'),
        periodEnd: new Date('2026-04-30T23:59:59Z'),
        triggerSource: TriggerSource.MANUAL,
        status: StatementBatchStatus.COMPLETED,
        totalPatients: 1,
        completedCount: 1,
      },
    });
    createdBatchIds.push(soleBatch.id);

    const sharedBatch = await prisma.invoiceBatch.create({
      data: {
        idempotencyKey: `E2E-DEL-SHARED-BATCH-${Date.now()}`,
        batchType: StatementBatchType.MONTHLY_MANUAL,
        billingYearMonth: '2026-04',
        periodStart: new Date('2026-04-01T00:00:00Z'),
        periodEnd: new Date('2026-04-30T23:59:59Z'),
        triggerSource: TriggerSource.MANUAL,
        status: StatementBatchStatus.COMPLETED,
        totalPatients: 2,
        completedCount: 2,
      },
    });
    createdBatchIds.push(sharedBatch.id);

    const activeStmt = await prisma.patientStatement.create({
      data: {
        statementNumber: `BSF-E2E-DEL-A-${Date.now()}`,
        patientName: activeName,
        patientAccountId: activeProfile.id,
        periodType: StatementPeriodType.MONTHLY,
        billingYearMonth: '2026-04',
        periodStart: new Date('2026-04-01T00:00:00Z'),
        periodEnd: new Date('2026-04-30T23:59:59Z'),
        idempotencyKey: `STMT-E2E-DEL-A-${Date.now()}`,
      },
    });
    const activeVer = await prisma.patientStatementVersion.create({
      data: {
        statementId: activeStmt.id,
        versionNumber: 1,
        artifactStatus: StatementArtifactStatus.READY,
        triggerSource: TriggerSource.MANUAL,
        openingBalanceInr: 0,
        previousOutstandingInr: 0,
        paymentsReceivedInr: 0,
        billsChargesInr: 15000,
        expensesInr: 0,
        advancesInr: 0,
        adjustmentsInr: 0,
        refundsInr: 0,
        totalChargesInr: 15000,
        totalPaymentsInr: 0,
        closingBalanceInr: 15000,
        pendingAmountInr: 0,
        outstandingAmountInr: 15000,
        snapshotPayloadJson: { test: true },
        storageBucket: invoiceBucket,
        storageKey: targetPdf,
      },
    });
    await prisma.invoiceJob.create({
      data: {
        jobType: 'GENERATE_STATEMENT',
        batchId: soleBatch.id,
        statementId: activeStmt.id,
        statementVersionId: activeVer.id,
        idempotencyKey: `IJ-E2E-DEL-SOLE-${Date.now()}`,
        status: JobQueueStatus.COMPLETED,
      },
    });
    await prisma.invoiceJob.create({
      data: {
        jobType: 'GENERATE_STATEMENT',
        batchId: sharedBatch.id,
        statementId: activeStmt.id,
        statementVersionId: activeVer.id,
        idempotencyKey: `IJ-E2E-DEL-SHARED-A-${Date.now()}`,
        status: JobQueueStatus.COMPLETED,
      },
    });

    const siblingStmt = await prisma.patientStatement.create({
      data: {
        statementNumber: `BSF-E2E-DEL-S-${Date.now()}`,
        patientName: siblingActualName,
        patientAccountId: siblingProfile.id,
        periodType: StatementPeriodType.MONTHLY,
        billingYearMonth: '2026-04',
        periodStart: new Date('2026-04-01T00:00:00Z'),
        periodEnd: new Date('2026-04-30T23:59:59Z'),
        idempotencyKey: `STMT-E2E-DEL-S-${Date.now()}`,
      },
    });
    const siblingVer = await prisma.patientStatementVersion.create({
      data: {
        statementId: siblingStmt.id,
        versionNumber: 1,
        artifactStatus: StatementArtifactStatus.READY,
        triggerSource: TriggerSource.MANUAL,
        openingBalanceInr: 0,
        previousOutstandingInr: 0,
        paymentsReceivedInr: 0,
        billsChargesInr: 1000,
        expensesInr: 0,
        advancesInr: 0,
        adjustmentsInr: 0,
        refundsInr: 0,
        totalChargesInr: 1000,
        totalPaymentsInr: 0,
        closingBalanceInr: 1000,
        pendingAmountInr: 0,
        outstandingAmountInr: 1000,
        snapshotPayloadJson: { test: true },
        storageBucket: invoiceBucket,
        storageKey: siblingPdf,
      },
    });
    await prisma.invoiceJob.create({
      data: {
        jobType: 'GENERATE_STATEMENT',
        batchId: sharedBatch.id,
        statementId: siblingStmt.id,
        statementVersionId: siblingVer.id,
        idempotencyKey: `IJ-E2E-DEL-SHARED-S-${Date.now()}`,
        status: JobQueueStatus.COMPLETED,
      },
    });

    const soleCampaign = await prisma.emailCampaign.create({
      data: {
        idempotencyKey: `CAMP-E2E-DEL-SOLE-${Date.now()}`,
        batchId: soleBatch.id,
        billingYearMonth: '2026-04',
        triggerSource: TriggerSource.MANUAL,
        status: EmailCampaignStatus.COMPLETED,
        totalRecipients: 1,
        verifiedRecipients: 1,
        deliveredCount: 1,
      },
    });
    createdCampaignIds.push(soleCampaign.id);

    const sharedCampaign = await prisma.emailCampaign.create({
      data: {
        idempotencyKey: `CAMP-E2E-DEL-SHARED-${Date.now()}`,
        batchId: sharedBatch.id,
        billingYearMonth: '2026-04',
        triggerSource: TriggerSource.MANUAL,
        status: EmailCampaignStatus.COMPLETED,
        totalRecipients: 2,
        verifiedRecipients: 2,
        deliveredCount: 2,
      },
    });
    createdCampaignIds.push(sharedCampaign.id);

    await prisma.emailDeliveryJob.create({
      data: {
        campaignId: soleCampaign.id,
        statementId: activeStmt.id,
        statementVersionId: activeVer.id,
        patientName: activeName,
        patientAccountId: activeProfile.id,
        recipientNameSnapshot: 'Guardian',
        recipientEmailSnapshot: 'guardian-active@example.com',
        guardianVerifiedAtSnapshot: new Date(),
        idempotencyKey: `EDJ-E2E-DEL-SOLE-${Date.now()}`,
        queueStatus: JobQueueStatus.COMPLETED,
        deliveryStatus: EmailDeliveryStatus.DELIVERED,
        providerMessageId: 'e2e-del-msg-sole-1',
        triggerSource: TriggerSource.MANUAL,
      },
    });
    await prisma.emailDeliveryJob.create({
      data: {
        campaignId: sharedCampaign.id,
        statementId: activeStmt.id,
        statementVersionId: activeVer.id,
        patientName: activeName,
        patientAccountId: activeProfile.id,
        recipientNameSnapshot: 'Guardian',
        recipientEmailSnapshot: 'guardian-active@example.com',
        guardianVerifiedAtSnapshot: new Date(),
        idempotencyKey: `EDJ-E2E-DEL-SHARED-A-${Date.now()}`,
        isResend: true,
        resendSequence: 1,
        queueStatus: JobQueueStatus.COMPLETED,
        deliveryStatus: EmailDeliveryStatus.DELIVERED,
        providerMessageId: 'e2e-del-msg-shared-1',
        triggerSource: TriggerSource.MANUAL,
      },
    });
    await prisma.emailDeliveryJob.create({
      data: {
        campaignId: sharedCampaign.id,
        statementId: siblingStmt.id,
        statementVersionId: siblingVer.id,
        patientName: siblingActualName,
        patientAccountId: siblingProfile.id,
        recipientNameSnapshot: 'Sibling Guardian',
        recipientEmailSnapshot: 'guardian-sibling@example.com',
        guardianVerifiedAtSnapshot: new Date(),
        idempotencyKey: `EDJ-E2E-DEL-SHARED-S-${Date.now()}`,
        queueStatus: JobQueueStatus.COMPLETED,
        deliveryStatus: EmailDeliveryStatus.DELIVERED,
        providerMessageId: 'e2e-del-msg-sibling-1',
        triggerSource: TriggerSource.MANUAL,
      },
    });

    await prisma.webhookEvent.createMany({
      data: [
        {
          provider: 'resend',
          eventId: `evt-sole-${Date.now()}`,
          eventType: 'email.delivered',
          providerMessageId: 'e2e-del-msg-sole-1',
        },
        {
          provider: 'resend',
          eventId: `evt-shared-${Date.now()}`,
          eventType: 'email.delivered',
          providerMessageId: 'e2e-del-msg-shared-1',
        },
        {
          provider: 'resend',
          eventId: `evt-sibling-${Date.now()}`,
          eventType: 'email.delivered',
          providerMessageId: 'e2e-del-msg-sibling-1',
        },
      ],
    });

    const url = `/api/v1/admin/admissions/patients/${encodeURIComponent(activeAdm.patientId)}/permanent-delete`;

    // RBAC: ENQUIRY_MANAGER, CONTENT_MANAGER, and ADMIN are all denied (403)
    for (const role of ['ENQUIRY_MANAGER', 'CONTENT_MANAGER', 'ADMIN'] as const) {
      await request(app.getHttpServer())
        .post(url)
        .set('Origin', trustedOrigin)
        .set('Cookie', sessions[role].cookies)
        .set('X-CSRF-Token', sessions[role].csrf)
        .send({ confirmPatientName: activeName, acknowledged: true })
        .expect(403);
    }

    // Missing acknowledgment -> 422
    await request(app.getHttpServer())
      .post(url)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .set('X-CSRF-Token', sessions.SUPER_ADMIN.csrf)
      .send({ confirmPatientName: activeName, acknowledged: false })
      .expect(422);

    // Wrong casing -> 400
    await request(app.getHttpServer())
      .post(url)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .set('X-CSRF-Token', sessions.SUPER_ADMIN.csrf)
      .send({ confirmPatientName: activeName.toLowerCase(), acknowledged: true })
      .expect(400);

    // SUPER_ADMIN happy path -> 200 verified
    const delRes = await request(app.getHttpServer())
      .post(url)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .set('X-CSRF-Token', sessions.SUPER_ADMIN.csrf)
      .send({ confirmPatientName: activeName, acknowledged: true })
      .expect(200);

    expect(delRes.body.data).toMatchObject({
      deleted: true,
      verified: true,
      storageVerified: true,
      databaseVerified: true,
      batchesDeleted: 1,
      batchesUpdated: 1,
      campaignsDeleted: 1,
      campaignsUpdated: 1,
    });

    // Zero traces for target patient across DB & storage
    expect(
      await prisma.patientAdmission.count({ where: { patientId: activeId } }),
    ).toBe(0);
    expect(
      await prisma.patientFinanceProfile.count({
        where: { patientId: activeId },
      }),
    ).toBe(0);
    expect(
      await prisma.admissionEpisode.count({ where: { patientId: activeId } }),
    ).toBe(0);
    expect(
      await prisma.patientFinancialTransaction.count({
        where: { patientName: activeName },
      }),
    ).toBe(0);
    expect(
      await prisma.patientStatement.count({
        where: { patientName: activeName },
      }),
    ).toBe(0);
    expect(
      await prisma.emailDeliveryJob.count({
        where: { patientName: activeName },
      }),
    ).toBe(0);
    expect(
      await prisma.webhookEvent.count({
        where: {
          providerMessageId: {
            in: ['e2e-del-msg-sole-1', 'e2e-del-msg-shared-1'],
          },
        },
      }),
    ).toBe(0);
    expect(inMemoryInvoices.has(targetPdf)).toBe(false);
    expect(inMemoryInvoices.has(activePhoto)).toBe(false);

    // Empty batch & campaign deleted; shared recalculated
    expect(
      await prisma.invoiceBatch.findUnique({ where: { id: soleBatch.id } }),
    ).toBeNull();
    const updatedBatch = await prisma.invoiceBatch.findUniqueOrThrow({
      where: { id: sharedBatch.id },
    });
    expect(updatedBatch.totalPatients).toBe(1);
    expect(updatedBatch.completedCount).toBe(1);

    expect(
      await prisma.emailCampaign.findUnique({ where: { id: soleCampaign.id } }),
    ).toBeNull();
    const updatedCampaign = await prisma.emailCampaign.findUniqueOrThrow({
      where: { id: sharedCampaign.id },
    });
    expect(updatedCampaign.totalRecipients).toBe(1);
    expect(updatedCampaign.deliveredCount).toBe(1);

    // Sibling patient completely untouched
    expect(
      await prisma.patientAdmission.count({ where: { patientId: siblingId } }),
    ).toBe(1);
    expect(
      await prisma.webhookEvent.count({
        where: { providerMessageId: 'e2e-del-msg-sibling-1' },
      }),
    ).toBe(1);
    expect(inMemoryInvoices.has(siblingPdf)).toBe(true);
    expect(inMemoryInvoices.has(siblingPhoto)).toBe(true);

    // Zero-PII audit log written
    const audit = await prisma.auditLog.findFirst({
      where: {
        actorEmail: users.SUPER_ADMIN,
        action: 'PATIENT_RECORD_PERMANENTLY_DELETED',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).not.toBeNull();
    const serializedAudit = JSON.stringify(audit?.metadataJson ?? {});
    expect(serializedAudit).not.toContain(activeName);
    expect(serializedAudit).not.toContain(activeId);
    expect(serializedAudit).toContain('"databaseVerified":true');
    expect(serializedAudit).toContain('"storageVerified":true');

    // Keep linter happy about siblingName
    expect(siblingName).toBe(activeName);
  });

  it('permanently deletes an archived patient including B2 archive pair, orphanedB2Keys, finance archive, and residual live finance records', async () => {
    const b2Archive = `archives/preprod/2025/06/E2E_DEL_Archived_Full_${archivedId}/admission_ep1.sql.zst.enc`;
    const b2Sidecar = `archives/preprod/2025/06/E2E_DEL_Archived_Full_${archivedId}/metadata_ep1.json.enc`;
    const b2Orphan = `archives/preprod/2025/06/E2E_DEL_Archived_Full_${archivedId}/admission_ep1_r1.sql.zst.enc`;
    const b2Finance = `finance-archives/preprod/2025/06/E2E_DEL_Archived_Full_${archivedId}/finance-ledger.json.enc`;
    const residualPdf = `invoices/preprod/2025/06/E2E_DEL_Archived_Full_${archivedId}/final.pdf`;

    inMemoryB2.set(b2Archive, Buffer.from('enc-sql'));
    inMemoryB2.set(b2Sidecar, Buffer.from('enc-sidecar'));
    inMemoryB2.set(b2Orphan, Buffer.from('enc-orphan'));
    inMemoryB2.set(b2Finance, Buffer.from('enc-finance'));
    inMemoryInvoices.set(residualPdf, Buffer.from('pdf-residual'));

    const profile = await prisma.patientFinanceProfile.create({
      data: {
        patientId: archivedId,
        patientName: archivedName,
        admissionStatus: 'Discharged',
        admissionDate: new Date('2025-05-01'),
        dischargeDate: new Date('2025-06-01'),
      },
    });
    const episode = await prisma.admissionEpisode.create({
      data: {
        patientAccountId: profile.id,
        patientId: archivedId,
        patientName: archivedName,
        admissionDate: new Date('2025-05-01'),
        dischargeDate: new Date('2025-06-01'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
        isHistorical: true,
        source: 'B2_ARCHIVE',
      },
    });
    const archiveIndex = await prisma.patientArchiveIndex.create({
      data: {
        patientAccountId: profile.id,
        episodeId: episode.id,
        patientId: archivedId,
        patientName: archivedName,
        admissionDate: new Date('2025-05-01'),
        dischargeDate: new Date('2025-06-01'),
        archiveBucket,
        archiveKey: b2Archive,
        sidecarKey: b2Sidecar,
        archiveStatus: AdmissionArchiveStatus.ARCHIVED,
      },
    });
    await prisma.admissionArchiveOperation.create({
      data: {
        archiveId: archiveIndex.id,
        patientAccountId: profile.id,
        episodeId: episode.id,
        patientId: archivedId,
        patientName: archivedName,
        operationType: ArchiveOperationType.ARCHIVE,
        status: ArchiveOperationStatus.ARCHIVED,
        orphanedB2Keys: [b2Orphan],
      },
    });
    await prisma.patientFinancialTransaction.create({
      data: {
        patientName: archivedName,
        patientAccountId: profile.id,
        episodeId: episode.id,
        transactionType: FinanceTransactionType.PAYMENT,
        category: FinanceCategory.TREATMENT_FEE,
        transactionAmountInr: 5000,
        transactionDate: new Date('2025-05-15T10:00:00Z'),
        transactionReason: 'Residual archived payment',
        paymentMethod: FinancePaymentMethod.UPI,
        status: FinanceTransactionStatus.COMPLETED,
      },
    });

    const delRes = await request(app.getHttpServer())
      .post(
        `/api/v1/admin/admissions/patients/${encodeURIComponent(archivedId)}/permanent-delete`,
      )
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .set('X-CSRF-Token', sessions.SUPER_ADMIN.csrf)
      .send({ confirmPatientName: archivedName, acknowledged: true })
      .expect(200);

    expect(delRes.body.data).toMatchObject({
      deleted: true,
      verified: true,
      storageVerified: true,
      databaseVerified: true,
    });
    expect(delRes.body.data.storageDeletedCounts.b2ArchiveObjects).toBe(4);
    expect(delRes.body.data.storageDeletedCounts.invoicePdfObjects).toBe(1);

    expect(inMemoryB2.size).toBe(0);
    expect(inMemoryInvoices.has(residualPdf)).toBe(false);
    expect(
      await prisma.patientArchiveIndex.count({ where: { patientId: archivedId } }),
    ).toBe(0);
    expect(
      await prisma.admissionArchiveOperation.count({
        where: { patientId: archivedId },
      }),
    ).toBe(0);
    expect(
      await prisma.admissionEpisode.count({ where: { patientId: archivedId } }),
    ).toBe(0);
    expect(
      await prisma.patientFinancialTransaction.count({
        where: { patientName: archivedName },
      }),
    ).toBe(0);
    expect(
      await prisma.patientFinanceProfile.count({
        where: { patientId: archivedId },
      }),
    ).toBe(0);
  });
});
