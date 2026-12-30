import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ArchiveOperationBusyException } from '../../src/modules/admissions/admission-archive-lock.service.js';
import { permanentDeletePatientSchema } from '../../src/modules/admissions/dto/patient-deletion.dto.js';
import { PatientDeletionService } from '../../src/modules/admissions/patient-deletion.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';

const SUPER_ADMIN_ACTOR: AuthenticatedUserView = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'superadmin@bsf.local',
  fullName: 'Super Admin',
  roles: ['SUPER_ADMIN'],
  permissions: ['admission:delete'],
  isActive: true,
  lastLoginAt: null,
};

const CLIENT_INFO = {
  ipAddress: '127.0.0.1',
  userAgent: 'vitest',
};

function createBaseMocks(overrides?: {
  b2Files?: string[];
  invoiceFiles?: string[];
  legacyFiles?: string[];
  loadConfigError?: Error;
}) {
  const b2Set = new Set(overrides?.b2Files ?? []);
  const invoiceSet = new Set(overrides?.invoiceFiles ?? []);
  const legacySet = new Set(overrides?.legacyFiles ?? []);

  const prisma = {
    patientFinanceProfile: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
    patientAdmission: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
    admissionEpisode: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
    patientArchiveIndex: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    admissionArchiveOperation: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    patientStatement: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    patientStatementVersion: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    patientFinancialTransaction: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    emailDeliveryJob: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    invoiceJob: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    webhookEvent: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    invoiceBatch: {
      delete: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    emailCampaign: {
      delete: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(prisma),
    ),
  };

  const storage = {
    getInvoiceBucket: vi.fn().mockReturnValue('bsf-invoices-private'),
    listPrivateInvoiceObjects: vi.fn(async (prefix: string) =>
      Array.from(invoiceSet)
        .filter((k) => k.startsWith(prefix))
        .map((key) => ({ key, size: 123, lastModified: new Date() })),
    ),
    deleteAndVerifyPrivateInvoiceObject: vi.fn(async (key: string) => {
      invoiceSet.delete(key);
    }),
    deleteAndVerifyMediaObject: vi.fn(async (key: string) => {
      legacySet.delete(key);
    }),
  };

  const archiveStorage = {
    loadConfig: vi.fn(() => {
      if (overrides?.loadConfigError) throw overrides.loadConfigError;
      return {
        environment: 'preprod' as const,
        bucket: 'bsf-archive-preprod',
        endpoint: 'https://s3.us-east-005.backblazeb2.com',
        region: 'us-east-005',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        encryptionKey: Buffer.alloc(32, 1),
      };
    }),
    listArchiveKeysByPrefix: vi.fn(async (_cfg: unknown, prefix: string) =>
      Array.from(b2Set).filter((k) => k.startsWith(prefix)),
    ),
    deleteAndVerifyExactKeys: vi.fn(async (_cfg: unknown, keys: string[]) => {
      const deletedKeys: string[] = [];
      for (const k of keys) {
        if (b2Set.delete(k)) {
          deletedKeys.push(k);
        } else {
          deletedKeys.push(k);
        }
      }
      return {
        deletedKeys,
        deletedVersionsCount: deletedKeys.length,
        failedKeys: [],
      };
    }),
  };

  const auditLogs = {
    record: vi.fn().mockResolvedValue(undefined),
  };

  const archiveLock = {
    withLockOrThrow: vi.fn(
      async (
        _type: string,
        fn: (handle: {
          setStage: ReturnType<typeof vi.fn>;
          assertOwned: ReturnType<typeof vi.fn>;
          abortSignal: AbortSignal;
        }) => Promise<unknown>,
      ) =>
        fn({
          setStage: vi.fn().mockResolvedValue(undefined),
          assertOwned: vi.fn(),
          abortSignal: new AbortController().signal,
        }),
    ),
  };

  const service = new PatientDeletionService(
    prisma as never,
    storage as never,
    archiveStorage as never,
    auditLogs as never,
    archiveLock as never,
  );

  return {
    service,
    prisma,
    storage,
    archiveStorage,
    auditLogs,
    archiveLock,
    b2Set,
    invoiceSet,
    legacySet,
  };
}

describe('permanentDeletePatientSchema', () => {
  it('accepts exact name + acknowledged true and rejects missing ack or extra keys', () => {
    const valid = permanentDeletePatientSchema.safeParse({
      confirmPatientName: 'Rohan Sen',
      acknowledged: true,
    });
    expect(valid.success).toBe(true);

    const noAck = permanentDeletePatientSchema.safeParse({
      confirmPatientName: 'Rohan Sen',
      acknowledged: false,
    });
    expect(noAck.success).toBe(false);

    const emptyName = permanentDeletePatientSchema.safeParse({
      confirmPatientName: '   ',
      acknowledged: true,
    });
    expect(emptyName.success).toBe(false);

    const extraKey = permanentDeletePatientSchema.safeParse({
      confirmPatientName: 'Rohan Sen',
      acknowledged: true,
      force: true,
    });
    expect(extraKey.success).toBe(false);
  });
});

describe('PatientDeletionService', () => {
  it('throws NotFoundException when no patient record exists across any table', async () => {
    const { service, storage, archiveStorage } = createBaseMocks();

    await expect(
      service.permanentlyDeletePatient(
        'BSF-PAT-2026-9999',
        { confirmPatientName: 'Ghost Patient', acknowledged: true },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(storage.deleteAndVerifyPrivateInvoiceObject).not.toHaveBeenCalled();
    expect(archiveStorage.deleteAndVerifyExactKeys).not.toHaveBeenCalled();
  });

  it('rejects case-mismatched confirmPatientName with BadRequestException before any deletes', async () => {
    const { service, prisma, storage, archiveStorage } = createBaseMocks();
    prisma.patientAdmission.findMany.mockResolvedValue([
      {
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2025-0001',
        patientAccountId: 'acc-1',
        patientPhotoKey: 'patient-photos/rohan.webp',
        patientPhotoUrl: null,
      },
    ]);

    await expect(
      service.permanentlyDeletePatient(
        'BSF-PAT-2025-0001',
        { confirmPatientName: 'rohan sen', acknowledged: true },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(storage.deleteAndVerifyPrivateInvoiceObject).not.toHaveBeenCalled();
    expect(archiveStorage.deleteAndVerifyExactKeys).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('aborts cleanly on 409 ARCHIVE_OPERATION_BUSY without touching storage or DB', async () => {
    const { service, prisma, storage, archiveLock } = createBaseMocks();
    archiveLock.withLockOrThrow.mockRejectedValue(
      new ArchiveOperationBusyException(30, {
        type: 'ARCHIVE',
        startedAt: new Date().toISOString(),
        elapsedSeconds: 5,
        stage: 'UPLOADING_ARCHIVE',
        operationRef: 'op-1',
      }),
    );

    await expect(
      service.permanentlyDeletePatient(
        'BSF-PAT-2025-0001',
        { confirmPatientName: 'Rohan Sen', acknowledged: true },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ArchiveOperationBusyException);

    expect(prisma.patientAdmission.findMany).not.toHaveBeenCalled();
    expect(storage.deleteAndVerifyPrivateInvoiceObject).not.toHaveBeenCalled();
  });

  it('halts with BadGatewayException BEFORE any DB deletes when storage verification fails', async () => {
    const targetB2Key =
      'archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/admission_ep1.sql.zst.enc';
    const { service, prisma, archiveStorage, auditLogs } = createBaseMocks({
      b2Files: [targetB2Key],
    });
    prisma.patientArchiveIndex.findMany.mockResolvedValue([
      {
        id: 'arch-1',
        patientAccountId: 'acc-1',
        patientName: 'Rohan Sen',
        archiveBucket: 'bsf-archive-preprod',
        archiveKey: targetB2Key,
        sidecarKey: null,
      },
    ]);
    archiveStorage.deleteAndVerifyExactKeys.mockResolvedValue({
      deletedKeys: [],
      deletedVersionsCount: 0,
      failedKeys: [{ key: targetB2Key, error: 'AccessDenied' }],
    });

    await expect(
      service.permanentlyDeletePatient(
        'BSF-PAT-2025-0001',
        { confirmPatientName: 'Rohan Sen', acknowledged: true },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadGatewayException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(auditLogs.record).not.toHaveBeenCalled();
  });

  it('uses exact folder boundary matching so 0001 never deletes 00010 objects', async () => {
    const targetPdf =
      'invoices/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/stmt-1.pdf';
    const siblingPdf =
      'invoices/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-00010/stmt-1.pdf';
    const targetB2 =
      'archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/admission_ep1.sql.zst.enc';
    const siblingB2 =
      'archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-00010/admission_ep1.sql.zst.enc';
    const targetFinB2 =
      'finance-archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/finance-ledger.json.enc';

    const { service, prisma, b2Set, invoiceSet } = createBaseMocks({
      b2Files: [targetB2, siblingB2, targetFinB2],
      invoiceFiles: [targetPdf, siblingPdf],
    });
    prisma.patientAdmission.findMany.mockResolvedValue([
      {
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2025-0001',
        patientAccountId: 'acc-1',
        patientPhotoKey: null,
        patientPhotoUrl: null,
      },
    ]);

    const res = await service.permanentlyDeletePatient(
      'BSF-PAT-2025-0001',
      { confirmPatientName: 'Rohan Sen', acknowledged: true },
      SUPER_ADMIN_ACTOR,
      CLIENT_INFO,
    );

    expect(res.deleted).toBe(true);
    expect(res.verified).toBe(true);
    expect(b2Set.has(targetB2)).toBe(false);
    expect(b2Set.has(targetFinB2)).toBe(false);
    expect(b2Set.has(siblingB2)).toBe(true);
    expect(invoiceSet.has(targetPdf)).toBe(false);
    expect(invoiceSet.has(siblingPdf)).toBe(true);
  });

  it('deletes all storage + 11 DB tables in FK-safe order, updates/prunes batches & campaigns, and writes zero-PII audit log', async () => {
    const b2Archive =
      'archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/admission_ep1.sql.zst.enc';
    const b2Sidecar =
      'archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/metadata_ep1.json.enc';
    const b2Orphan =
      'archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/admission_ep1_rold.sql.zst.enc';
    const b2Finance =
      'finance-archives/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/finance-ledger.json.enc';
    const pdfKey =
      'invoices/preprod/2025/05/Rohan_Sen_BSF-PAT-2025-0001/BSF-INV-001.pdf';
    const privatePhotoKey = 'patient-photos/2025/rohan.webp';
    const legacyPhotoKey = 'admissions/patients/rohan-legacy.webp';

    const { service, prisma, auditLogs, b2Set, invoiceSet, legacySet } =
      createBaseMocks({
        b2Files: [b2Archive, b2Sidecar, b2Orphan, b2Finance],
        invoiceFiles: [pdfKey, privatePhotoKey],
        legacyFiles: [legacyPhotoKey],
      });

    const callOrder: string[] = [];
    prisma.webhookEvent.deleteMany.mockImplementation(async () => {
      callOrder.push('webhookEvent');
      return { count: 2 };
    });
    prisma.emailDeliveryJob.deleteMany.mockImplementation(async () => {
      callOrder.push('emailDeliveryJob');
      return { count: 2 };
    });
    prisma.invoiceJob.deleteMany.mockImplementation(async () => {
      callOrder.push('invoiceJob');
      return { count: 2 };
    });
    prisma.patientStatementVersion.deleteMany.mockImplementation(async () => {
      callOrder.push('patientStatementVersion');
      return { count: 1 };
    });
    prisma.patientStatement.deleteMany.mockImplementation(async () => {
      callOrder.push('patientStatement');
      return { count: 1 };
    });
    prisma.patientFinancialTransaction.deleteMany.mockImplementation(
      async () => {
        callOrder.push('patientFinancialTransaction');
        return { count: 3 };
      },
    );
    prisma.admissionArchiveOperation.deleteMany.mockImplementation(async () => {
      callOrder.push('admissionArchiveOperation');
      return { count: 1 };
    });
    prisma.patientArchiveIndex.deleteMany.mockImplementation(async () => {
      callOrder.push('patientArchiveIndex');
      return { count: 1 };
    });
    prisma.patientAdmission.deleteMany.mockImplementation(async () => {
      callOrder.push('patientAdmission');
      return { count: 1 };
    });
    prisma.admissionEpisode.deleteMany.mockImplementation(async () => {
      callOrder.push('admissionEpisode');
      return { count: 2 };
    });
    prisma.patientFinanceProfile.deleteMany.mockImplementation(async () => {
      callOrder.push('patientFinanceProfile');
      return { count: 1 };
    });

    prisma.patientFinanceProfile.findMany.mockResolvedValue([
      {
        id: 'acc-1',
        patientId: 'BSF-PAT-2025-0001',
        patientName: 'Rohan Sen',
        patientPhotoKey: privatePhotoKey,
        patientPhotoUrl: null,
      },
    ]);
    prisma.patientAdmission.findMany.mockResolvedValue([
      {
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2025-0001',
        patientAccountId: 'acc-1',
        patientPhotoKey: legacyPhotoKey,
        patientPhotoUrl: null,
      },
    ]);
    prisma.patientArchiveIndex.findMany.mockResolvedValue([
      {
        id: 'arch-1',
        patientAccountId: 'acc-1',
        patientName: 'Rohan Sen',
        archiveBucket: 'bsf-archive-preprod',
        archiveKey: b2Archive,
        sidecarKey: b2Sidecar,
      },
    ]);
    prisma.admissionArchiveOperation.findMany.mockResolvedValue([
      {
        id: 'op-1',
        patientAccountId: 'acc-1',
        patientName: 'Rohan Sen',
        archiveId: 'arch-1',
        orphanedB2Keys: [b2Orphan],
      },
    ]);
    prisma.patientStatement.findMany.mockResolvedValue([
      {
        id: 'stmt-1',
        versions: [
          {
            id: 'ver-1',
            storageBucket: 'bsf-invoices-private',
            storageKey: pdfKey,
          },
        ],
      },
    ]);
    prisma.emailDeliveryJob.findMany.mockResolvedValue([
      { id: 'del-1', campaignId: 'camp-empty', providerMessageId: 'msg-1' },
      { id: 'del-2', campaignId: 'camp-shared', providerMessageId: 'msg-2' },
    ]);
    prisma.invoiceJob.findMany.mockImplementation(
      async (args: { where?: { batchId?: string } }) => {
        if (!args.where?.batchId) {
          return [{ batchId: 'batch-empty' }, { batchId: 'batch-shared' }];
        }
        if (args.where.batchId === 'batch-empty') return [];
        return [{ status: 'COMPLETED' }];
      },
    );
    prisma.emailDeliveryJob.findMany.mockImplementation(
      async (args: { where?: { campaignId?: string } }) => {
        if (!args.where?.campaignId) {
          return [
            {
              id: 'del-1',
              campaignId: 'camp-empty',
              providerMessageId: 'msg-1',
            },
            {
              id: 'del-2',
              campaignId: 'camp-shared',
              providerMessageId: 'msg-2',
            },
          ];
        }
        if (args.where.campaignId === 'camp-empty') return [];
        return [{ deliveryStatus: 'DELIVERED' }];
      },
    );

    const res = await service.permanentlyDeletePatient(
      'BSF-PAT-2025-0001',
      { confirmPatientName: 'Rohan Sen', acknowledged: true },
      SUPER_ADMIN_ACTOR,
      CLIENT_INFO,
    );

    expect(res.deleted).toBe(true);
    expect(res.verified).toBe(true);
    expect(res.storageVerified).toBe(true);
    expect(res.databaseVerified).toBe(true);
    expect(res.batchesDeleted).toBe(1);
    expect(res.batchesUpdated).toBe(1);
    expect(res.campaignsDeleted).toBe(1);
    expect(res.campaignsUpdated).toBe(1);
    expect(res.storageDeletedCounts).toEqual({
      b2ArchiveObjects: 4,
      b2ArchiveVersions: 4,
      invoicePdfObjects: 1,
      photoObjects: 2,
    });
    expect(b2Set.size).toBe(0);
    expect(invoiceSet.size).toBe(0);
    expect(legacySet.size).toBe(0);

    // FK-safe deletion order
    expect(callOrder.indexOf('webhookEvent')).toBeLessThan(
      callOrder.indexOf('emailDeliveryJob'),
    );
    expect(callOrder.indexOf('emailDeliveryJob')).toBeLessThan(
      callOrder.indexOf('patientStatement'),
    );
    expect(callOrder.indexOf('patientFinancialTransaction')).toBeLessThan(
      callOrder.indexOf('patientFinanceProfile'),
    );

    // Zero-PII audit log verification
    expect(auditLogs.record).toHaveBeenCalledTimes(1);
    const auditPayload = JSON.stringify(auditLogs.record.mock.calls[0][0]);
    expect(auditPayload).toContain('PATIENT_RECORD_PERMANENTLY_DELETED');
    expect(auditPayload).not.toContain('Rohan Sen');
    expect(auditPayload).not.toContain('BSF-PAT-2025-0001');
  });

  it('throws InternalServerErrorException if post-commit DB count check detects remaining rows', async () => {
    const { service, prisma, auditLogs } = createBaseMocks();
    prisma.patientAdmission.findMany.mockResolvedValue([
      {
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2025-0001',
        patientAccountId: 'acc-1',
        patientPhotoKey: null,
        patientPhotoUrl: null,
      },
    ]);
    prisma.patientFinancialTransaction.count.mockResolvedValue(1);

    await expect(
      service.permanentlyDeletePatient(
        'BSF-PAT-2025-0001',
        { confirmPatientName: 'Rohan Sen', acknowledged: true },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(InternalServerErrorException);

    expect(auditLogs.record).not.toHaveBeenCalled();
  });

  it('allows deleting an unarchived patient when B2 is unconfigured, but fails closed if B2 rows exist', async () => {
    const unarchived = createBaseMocks({
      loadConfigError: new Error('B2 not configured'),
    });
    unarchived.prisma.patientAdmission.findMany.mockResolvedValue([
      {
        patientName: 'Active Local Patient',
        patientId: 'BSF-PAT-2026-0100',
        patientAccountId: 'acc-local',
        patientPhotoKey: null,
        patientPhotoUrl: null,
      },
    ]);
    const okRes = await unarchived.service.permanentlyDeletePatient(
      'BSF-PAT-2026-0100',
      { confirmPatientName: 'Active Local Patient', acknowledged: true },
      SUPER_ADMIN_ACTOR,
      CLIENT_INFO,
    );
    expect(okRes.verified).toBe(true);

    const archived = createBaseMocks({
      loadConfigError: new Error('B2 not configured'),
    });
    archived.prisma.patientArchiveIndex.findMany.mockResolvedValue([
      {
        id: 'arch-1',
        patientAccountId: 'acc-arch',
        patientName: 'Archived Patient',
        archiveBucket: 'bsf-archive-preprod',
        archiveKey: 'archives/preprod/2025/05/x/a.sql.zst.enc',
        sidecarKey: null,
      },
    ]);
    await expect(
      archived.service.permanentlyDeletePatient(
        'BSF-PAT-2025-0101',
        { confirmPatientName: 'Archived Patient', acknowledged: true },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadGatewayException);
    expect(archived.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects permanent deletion with 409 ConflictException while patient_archive_index has ARCHIVING or RESTORE_PENDING', async () => {
    for (const status of ['ARCHIVING', 'RESTORE_PENDING'] as const) {
      const ctx = createBaseMocks({});
      ctx.prisma.patientArchiveIndex.findMany.mockResolvedValue([
        {
          id: 'arch-inflight',
          patientId: 'BSF-PAT-2025-0200',
          patientAccountId: 'acc-inflight',
          patientName: 'Inflight Patient',
          archiveStatus: status,
          archiveBucket: 'bsf-archive-preprod',
          archiveKey: 'archives/preprod/2025/05/x/a.sql.zst.enc',
          sidecarKey: null,
        },
      ]);

      await expect(
        ctx.service.permanentlyDeletePatient(
          'BSF-PAT-2025-0200',
          { confirmPatientName: 'Inflight Patient', acknowledged: true },
          SUPER_ADMIN_ACTOR,
          CLIENT_INFO,
        ),
      ).rejects.toThrow(ConflictException);

      expect(ctx.archiveStorage.deleteAndVerifyExactKeys).not.toHaveBeenCalled();
      expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
      expect(ctx.auditLogs.record).not.toHaveBeenCalled();
    }
  });

  it('HIGH-A5: fails closed in production when B2 config is missing even without archive index rows', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevTargetEnv = process.env.BSF_ACTIVE_TARGET_ENVIRONMENT;
    process.env.NODE_ENV = 'production';
    delete process.env.BSF_ACTIVE_TARGET_ENVIRONMENT;
    try {
      const ctx = createBaseMocks({
        loadConfigError: new Error('B2 not configured'),
      });
      ctx.prisma.patientAdmission.findMany.mockResolvedValue([
        {
          patientName: 'Prod Patient',
          patientId: 'BSF-PAT-2026-0701',
          patientAccountId: 'acc-prod-1',
          patientPhotoKey: null,
          patientPhotoUrl: null,
        },
      ]);

      await expect(
        ctx.service.permanentlyDeletePatient(
          'BSF-PAT-2026-0701',
          { confirmPatientName: 'Prod Patient', acknowledged: true },
          SUPER_ADMIN_ACTOR,
          CLIENT_INFO,
        ),
      ).rejects.toThrow(BadGatewayException);
      expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevTargetEnv === undefined)
        delete process.env.BSF_ACTIVE_TARGET_ENVIRONMENT;
      else process.env.BSF_ACTIVE_TARGET_ENVIRONMENT = prevTargetEnv;
    }
  });

  it('HIGH-A5: resolves and deletes URL-only legacy photos using configured custom media bucket', async () => {
    const legacyKey = 'admissions/patients/legacy-custom-bucket.webp';
    const ctx = createBaseMocks({ legacyFiles: [legacyKey] });
    ctx.storage.getMediaBucket = vi.fn().mockReturnValue('custom-bsf-media');
    ctx.prisma.patientAdmission.findMany.mockResolvedValue([
      {
        patientName: 'Legacy Photo Patient',
        patientId: 'BSF-PAT-2025-0702',
        patientAccountId: 'acc-legacy-1',
        patientPhotoKey: null,
        patientPhotoUrl: `https://cdn.example.com/storage/v1/object/public/custom-bsf-media/${legacyKey}`,
      },
    ]);

    await ctx.service.permanentlyDeletePatient(
      'BSF-PAT-2025-0702',
      { confirmPatientName: 'Legacy Photo Patient', acknowledged: true },
      SUPER_ADMIN_ACTOR,
      CLIENT_INFO,
    );

    expect(ctx.storage.deleteAndVerifyMediaObject).toHaveBeenCalledWith(legacyKey);
    expect(ctx.legacySet.has(legacyKey)).toBe(false);
  });

  it('HIGH-A5: ObjectStorageService deletes all versions and delete markers on versioned buckets and falls back on NotImplemented', async () => {
    const { ObjectStorageService } = await import(
      '../../src/infrastructure/storage/object-storage.service.js'
    );
    const fakeService = Object.create(ObjectStorageService.prototype) as {
      bucket: string;
      invoiceBucket: string;
      client: { send: ReturnType<typeof vi.fn> };
      permanentlyDeleteAllObjectVersions: (
        bucket: string,
        key: string,
      ) => Promise<void>;
    };
    fakeService.bucket = 'public-media';
    fakeService.invoiceBucket = 'private-invoices';

    const sent: Array<{ constructor: { name: string }; input: Record<string, unknown> }> = [];
    const sendMock = vi.fn(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push(cmd);
      if (cmd.constructor.name === 'ListObjectVersionsCommand') {
        return {
          Versions: [
            { Key: 'invoices/prod/a.pdf', VersionId: 'v1' },
            { Key: 'invoices/prod/a.pdf', VersionId: 'v2' },
            { Key: 'invoices/prod/a.pdf.bak', VersionId: 'v-other' },
          ],
          DeleteMarkers: [
            { Key: 'invoices/prod/a.pdf', VersionId: 'dm1' },
          ],
          IsTruncated: false,
        };
      }
      return {};
    });
    fakeService.client = { send: sendMock };

    await fakeService.permanentlyDeleteAllObjectVersions(
      'private-invoices',
      'invoices/prod/a.pdf',
    );
    const deletedVersionIds = sent
      .filter((c) => c.constructor.name === 'DeleteObjectCommand')
      .map((c) => c.input.VersionId);
    expect(deletedVersionIds).toEqual(['v1', 'v2', 'dm1']);

    // NotImplemented falls back to unversioned DeleteObjectCommand
    sent.length = 0;
    sendMock.mockImplementation(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push(cmd);
      if (cmd.constructor.name === 'ListObjectVersionsCommand') {
        const err = new Error('Not implemented') as Error & { name: string };
        err.name = 'NotImplemented';
        throw err;
      }
      return {};
    });
    await fakeService.permanentlyDeleteAllObjectVersions(
      'private-invoices',
      'invoices/prod/b.pdf',
    );
    expect(sent.map((c) => c.constructor.name)).toEqual([
      'ListObjectVersionsCommand',
      'DeleteObjectCommand',
    ]);

    // POST-M18: NotSupported (Supabase) falls back to unversioned DeleteObjectCommand
    sent.length = 0;
    sendMock.mockImplementation(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push(cmd);
      if (cmd.constructor.name === 'ListObjectVersionsCommand') {
        const err = new Error('Versioning not supported') as Error & { name: string };
        err.name = 'NotSupported';
        throw err;
      }
      return {};
    });
    await fakeService.permanentlyDeleteAllObjectVersions(
      'private-invoices',
      'invoices/prod/c.pdf',
    );
    expect(sent.map((c) => c.constructor.name)).toEqual([
      'ListObjectVersionsCommand',
      'DeleteObjectCommand',
    ]);

    // POST-M18: IsTruncated=true without NextKeyMarker fails closed instead of silently breaking
    sendMock.mockImplementation(async () => ({
      IsTruncated: true,
      Versions: [],
      DeleteMarkers: [],
    }));
    await expect(
      fakeService.permanentlyDeleteAllObjectVersions(
        'private-invoices',
        'invoices/prod/d.pdf',
      ),
    ).rejects.toThrow(/IsTruncated=true without NextKeyMarker/);
  });

  it('POST-H11: permanentlyDeletePatient deletes old-name finance-archives and invoice PDFs matched by _<patientId> suffix after patient rename', async () => {
    const oldFinanceKey =
      'finance-archives/preprod/2025/05/Old_Typo_Name_BSF-PAT-2025-0777/finance-ledger.json.enc';
    const oldInvoiceKey =
      'invoices/preprod/2025/05/Old_Typo_Name_BSF-PAT-2025-0777/monthly-statement_v1.pdf';
    const unrelatedKey =
      'invoices/preprod/2025/05/Other_BSF-PAT-2025-07770/monthly-statement_v1.pdf';

    const { service, prisma, archiveStorage, storage } = createBaseMocks();
    prisma.patientAdmission.findMany.mockResolvedValue([
      {
        patientName: 'Corrected Name',
        patientId: 'BSF-PAT-2025-0777',
        patientAccountId: 'acc-ren',
        patientPhotoKey: null,
        patientPhotoUrl: null,
      },
    ]);

    const b2Remaining = new Set([oldFinanceKey]);
    archiveStorage.listArchiveKeysByPrefix.mockImplementation(
      async (_cfg: unknown, prefix: string) =>
        prefix.startsWith('finance-archives/')
          ? Array.from(b2Remaining)
          : [],
    );
    archiveStorage.deleteAndVerifyExactKeys.mockImplementation(
      async (_cfg: unknown, keys: string[]) => {
        for (const k of keys) b2Remaining.delete(k);
        return { deletedKeys: keys, deletedVersionsCount: keys.length, failedKeys: [] };
      },
    );

    const invRemaining = new Set([oldInvoiceKey, unrelatedKey]);
    storage.listPrivateInvoiceObjects.mockImplementation(async () =>
      Array.from(invRemaining).map((key) => ({ key })),
    );
    storage.deleteAndVerifyPrivateInvoiceObject.mockImplementation(
      async (key: string) => {
        invRemaining.delete(key);
      },
    );

    const res = await service.permanentlyDeletePatient(
      'BSF-PAT-2025-0777',
      { confirmPatientName: 'Corrected Name', acknowledged: true },
      SUPER_ADMIN_ACTOR,
      CLIENT_INFO,
    );
    expect(res.verified).toBe(true);
    expect(b2Remaining.size).toBe(0);
    expect(invRemaining.has(oldInvoiceKey)).toBe(false);
    expect(invRemaining.has(unrelatedKey)).toBe(true);
  });
});
