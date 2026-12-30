import { createHash } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertPrivateInvoiceBucket,
  buildInvoiceStatementObjectKey,
  buildInvoiceStatementPdfFilename,
  clampInvoicePresignTtl,
  createPrivateInvoicePresignedUrl,
  headPrivateStatementObject,
  sanitizeDownloadFilename,
  uploadPrivateStatementPdfFile,
} from '../../src/infrastructure/storage/invoice-s3.util.js';
import { DeferredStatementArtifactStorage } from '../../src/workers/statement-artifact-storage.interface.js';
import { SupabaseStatementArtifactStorage } from '../../src/workers/supabase-statement-storage.adapter.js';

describe('Step 64 Milestone 6 — Private Invoice S3 Helper, Presigned URL Bounds & Worker S3 Adapter', () => {
  beforeEach(() => {
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://bsf:test@127.0.0.1:5432/bsf_test_db',
    );
    vi.stubEnv('NODE_ENV', 'test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('clamps presigned download URL expiries strictly within [60, 300] seconds', () => {
    expect(clampInvoicePresignTtl(undefined)).toBe(180);
    expect(clampInvoicePresignTtl(Number.NaN)).toBe(180);
    expect(clampInvoicePresignTtl(15)).toBe(60);
    expect(clampInvoicePresignTtl(60)).toBe(60);
    expect(clampInvoicePresignTtl(120)).toBe(120);
    expect(clampInvoicePresignTtl(999)).toBe(300);
  });

  it('blocks uploading private statement PDFs to public media buckets and sanitizes filenames/keys', () => {
    expect(() =>
      assertPrivateInvoiceBucket('bsf-media', 'bsf-media'),
    ).toThrow(/Invoice Storage Blocked/);
    expect(() => assertPrivateInvoiceBucket('bsf-preprod-media')).toThrow(
      /Invoice Storage Blocked/,
    );
    expect(() => assertPrivateInvoiceBucket('')).toThrow(
      /Invoice Storage Blocked/,
    );
    expect(
      assertPrivateInvoiceBucket('bsf-preprod-invoices', 'bsf-preprod-media'),
    ).toBe('bsf-preprod-invoices');

    expect(
      buildInvoiceStatementObjectKey({
        environment: 'preprod',
        billingYearMonth: '2027-01',
        statementId: 'stmt-abc-123',
        versionNumber: 2,
      }),
    ).toBe('invoices/preprod/2027/01/stmt-abc-123/version-2.pdf');

    expect(
      buildInvoiceStatementPdfFilename({
        patientName: 'Rohan Chatterjee',
        patientId: 'BSF-PAT-2026-0412',
        billingYearMonth: '2026-12',
        versionNumber: 3,
      }),
    ).toBe('Rohan_Chatterjee_BSF-PAT-2026-0412_2026-12_v3.pdf');

    expect(
      buildInvoiceStatementObjectKey({
        environment: 'preprod',
        billingYearMonth: '2026-12',
        statementId: 'stmt-abc-123',
        patientName: 'Rohan Chatterjee',
        patientId: 'BSF-PAT-2026-0412',
        versionNumber: 3,
      }),
    ).toBe(
      'invoices/preprod/2026/12/Rohan_Chatterjee_BSF-PAT-2026-0412/monthly-statement_v3.pdf',
    );

    expect(
      buildInvoiceStatementObjectKey({
        environment: 'production',
        billingYearMonth: '2026-12',
        statementId: 'stmt-abc-123',
        patientName: 'Rohan Chatterjee',
        patientId: 'BSF-PAT-2026-0412',
        versionNumber: 1,
        isFinalSettlement: true,
      }),
    ).toBe(
      'invoices/production/2026/12/Rohan_Chatterjee_BSF-PAT-2026-0412/discharge-settlement_v1.pdf',
    );

    expect(sanitizeDownloadFilename('../../weird\r\nname')).toBe(
      'weird__name.pdf',
    );
  });

  it('verifies PUT + HeadObject SHA-256 integrity and rejects checksum mismatches', async () => {
    const tmpPdf = join(tmpdir(), `bsf-m6-unit-${String(Date.now())}.pdf`);
    const bytes = Buffer.from('%PDF-1.4\n%BSF-M6\n%%EOF\n');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(tmpPdf, bytes);

    try {
      const sendMock = vi
        .fn()
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({
          ContentLength: bytes.length,
          ContentType: 'application/pdf',
          Metadata: { sha256 },
        });

      const fakeClient = { send: sendMock } as unknown as S3Client;

      const uploaded = await uploadPrivateStatementPdfFile(fakeClient, {
        bucket: 'bsf-preprod-invoices',
        key: 'invoices/preprod/2027/01/s1/version-1.pdf',
        filePath: tmpPdf,
        sha256Checksum: sha256,
      });

      expect(uploaded).toEqual({
        sizeBytes: bytes.length,
        sha256Checksum: sha256,
      });
      expect(sendMock).toHaveBeenCalledTimes(2);

      // Mismatch SHA from S3 metadata must fail fast
      const badSendMock = vi
        .fn()
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({
          ContentLength: bytes.length,
          Metadata: { sha256: '0'.repeat(64) },
        });
      await expect(
        uploadPrivateStatementPdfFile(
          { send: badSendMock } as unknown as S3Client,
          {
            bucket: 'bsf-preprod-invoices',
            key: 'invoices/preprod/2027/01/s1/version-1.pdf',
            filePath: tmpPdf,
            sha256Checksum: sha256,
          },
        ),
      ).rejects.toThrow(/Invoice Storage Verify Failed/);
    } finally {
      await rm(tmpPdf, { force: true });
    }
  });

  it('maps 404/NoSuchKey to exists=false in headPrivateStatementObject and rethrows access errors', async () => {
    const notFoundErr = Object.assign(new Error('Not Found'), {
      name: 'NotFound',
      $metadata: { httpStatusCode: 404 },
    });
    const missing = await headPrivateStatementObject(
      {
        send: vi.fn().mockRejectedValue(notFoundErr),
      } as unknown as S3Client,
      'bsf-preprod-invoices',
      'invoices/missing.pdf',
    );
    expect(missing).toEqual({ exists: false });

    const accessDeniedErr = Object.assign(new Error('Forbidden'), {
      name: 'AccessDenied',
      $metadata: { httpStatusCode: 403 },
    });
    await expect(
      headPrivateStatementObject(
        {
          send: vi.fn().mockRejectedValue(accessDeniedErr),
        } as unknown as S3Client,
        'bsf-preprod-invoices',
        'invoices/forbidden.pdf',
      ),
    ).rejects.toThrow(/Forbidden/);
  });

  it('validates env.schema STORAGE_INVOICE_BUCKET derivation & conflict rejection', async () => {
    vi.resetModules();
    vi.stubEnv('PORT', '4000');
    vi.stubEnv('APP_URL', 'http://localhost:4000');
    vi.stubEnv('FRONTEND_ORIGIN', 'http://localhost:3000');
    vi.stubEnv('SESSION_SECRET', 'a'.repeat(32));
    vi.stubEnv('PREVIEW_SECRET', 'b'.repeat(32));
    vi.stubEnv('REVALIDATE_WEBHOOK_URL', 'http://localhost:3000/api/revalidate');
    vi.stubEnv('REVALIDATE_SECRET', 'c'.repeat(32));
    vi.stubEnv('STORAGE_ENDPOINT', 'https://example.supabase.co/storage/v1/s3');
    vi.stubEnv('STORAGE_REGION', 'ap-northeast-1');
    vi.stubEnv('STORAGE_BUCKET', 'bsf-preprod-media');
    vi.stubEnv('STORAGE_INVOICE_BUCKET', '');
    vi.stubEnv('STORAGE_ACCESS_KEY', 'key');
    vi.stubEnv('STORAGE_SECRET_KEY', 'secret');
    vi.stubEnv(
      'STORAGE_PUBLIC_BASE_URL',
      'https://example.supabase.co/storage/v1/object/public/bsf-preprod-media',
    );
    vi.stubEnv('SMTP_HOST', 'localhost');
    vi.stubEnv('SMTP_PORT', '1025');
    vi.stubEnv('MAIL_FROM', 'no-reply@bsf.local');
    vi.stubEnv('ADMIN_NOTIFICATION_EMAIL', 'admin@bsf.local');
    vi.stubEnv('INITIAL_SUPER_ADMIN_EMAIL', 'super@bsf.local');
    vi.stubEnv('INITIAL_SUPER_ADMIN_PASSWORD', 'StrongPassword123!');

    const { loadAndValidateEnv } = await import(
      '../../src/config/env.schema.js'
    );
    const derived = loadAndValidateEnv();
    expect(derived.STORAGE_INVOICE_BUCKET).toBe('bsf-preprod-invoices');
    expect(derived.STORAGE_INVOICE_PRESIGN_TTL_SECONDS).toBe(180);

    vi.resetModules();
    vi.stubEnv('STORAGE_INVOICE_BUCKET', 'bsf-preprod-media');
    const { loadAndValidateEnv: reloadEnv } = await import(
      '../../src/config/env.schema.js'
    );
    expect(() => reloadEnv()).toThrow(/STORAGE_INVOICE_BUCKET/);
  });

  it('mints real HMAC-signed presigned URLs clamped within [60, 300]s', async () => {
    const { S3Client: RealS3Client } = await import('@aws-sdk/client-s3');
    const client = new RealS3Client({
      region: 'ap-northeast-1',
      endpoint: 'https://example.supabase.co/storage/v1/s3',
      forcePathStyle: true,
      credentials: {
        accessKeyId: 'test_access',
        secretAccessKey: 'test_secret',
      },
    });

    const signed = await createPrivateInvoicePresignedUrl(client, {
      bucket: 'bsf-preprod-invoices',
      key: 'invoices/preprod/2027/01/stmt-1/version-1.pdf',
      filename: 'BSF Statement #1.pdf',
      expiresInSeconds: 600,
    });

    expect(signed.expiresInSeconds).toBe(300);
    expect(signed.url).toContain('X-Amz-Expires=300');
    expect(signed.url).toContain('X-Amz-Signature=');
    expect(signed.url).toContain('/bsf-preprod-invoices/');
  });

  it('hydrates SupabaseStatementArtifactStorage config and converts verified PNG photos into base64 data URIs', async () => {
    const adapter = new SupabaseStatementArtifactStorage();

    vi.stubEnv('BSF_SUPABASE_S3_ENDPOINT', '');
    vi.stubEnv('STORAGE_ENDPOINT', '');
    await expect(
      adapter.headStatementObject('bsf-preprod-invoices', 'a/b.pdf'),
    ).rejects.toThrow(/Worker Storage Config Blocked/);

    vi.stubEnv(
      'BSF_SUPABASE_S3_ENDPOINT',
      'https://example.supabase.co/storage/v1/s3',
    );
    vi.stubEnv('BSF_SUPABASE_S3_REGION', 'ap-northeast-1');
    vi.stubEnv('BSF_SUPABASE_S3_ACCESS_KEY_ID', 'key_id');
    vi.stubEnv('BSF_SUPABASE_S3_SECRET_ACCESS_KEY', 'secret_key');
    vi.stubEnv('BSF_SUPABASE_MEDIA_BUCKET', 'bsf-preprod-media');
    vi.stubEnv('BSF_SUPABASE_INVOICE_BUCKET', 'bsf-preprod-invoices');

    expect(adapter.defaultInvoiceBucket).toBe('bsf-preprod-invoices');

    const pngBytes = await sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: { r: 20, g: 80, b: 140 },
      },
    })
      .png()
      .toBuffer();

    const s3Mod = await import('@aws-sdk/client-s3');
    vi.spyOn(s3Mod.S3Client.prototype, 'send').mockResolvedValueOnce({
      Body: {
        transformToByteArray: async () => new Uint8Array(pngBytes),
      },
    } as never);

    const uri = await adapter.fetchPatientPhotoDataUri(
      'admissions/patient-1.png',
      null,
    );
    expect(uri).toMatch(/^data:image\/png;base64,/);

    // Private patient-photos/ keys must resolve against private invoiceBucket
    const sendSpy = vi.spyOn(s3Mod.S3Client.prototype, 'send').mockResolvedValueOnce({
      Body: {
        transformToByteArray: async () => new Uint8Array(pngBytes),
      },
    } as never);
    const privateUri = await adapter.fetchPatientPhotoDataUri(
      'patient-photos/2026/private-photo.webp',
      '/api/v1/admin/admissions/Test/photo?v=123',
    );
    expect(privateUri).toMatch(/^data:image\/png;base64,/);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          Bucket: 'bsf-preprod-invoices',
          Key: 'patient-photos/2026/private-photo.webp',
        }),
      }),
    );
  });

  it('produces distinct immutable _v{n} object keys for v1 vs v2 across storage adapters (HIGH-F1)', () => {
    const deferred = new DeferredStatementArtifactStorage();
    const base = {
      environment: 'production',
      billingYearMonth: '2026-12',
      statementId: 'stmt-imm-1',
      patientName: 'Asha Devi',
      patientId: 'BSF-PAT-2026-0100',
      episodeSequence: 1,
    };

    const monthlyV1 = buildInvoiceStatementObjectKey({ ...base, versionNumber: 1 });
    const monthlyV2 = buildInvoiceStatementObjectKey({ ...base, versionNumber: 2 });
    expect(monthlyV1).toBe(
      'invoices/production/2026/12/Asha_Devi_BSF-PAT-2026-0100/ep1/monthly-statement_v1.pdf',
    );
    expect(monthlyV2).toBe(
      'invoices/production/2026/12/Asha_Devi_BSF-PAT-2026-0100/ep1/monthly-statement_v2.pdf',
    );
    expect(monthlyV1).not.toBe(monthlyV2);

    expect(deferred.buildStatementObjectKey({ ...base, versionNumber: 1 })).toBe(
      monthlyV1,
    );
    expect(deferred.buildStatementObjectKey({ ...base, versionNumber: 2 })).toBe(
      monthlyV2,
    );

    const customInput = {
      ...base,
      periodType: 'CUSTOM',
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2026-12-10T00:00:00Z'),
    };
    expect(buildInvoiceStatementObjectKey({ ...customInput, versionNumber: 2 })).toBe(
      'invoices/production/2026/12/Asha_Devi_BSF-PAT-2026-0100/ep1/custom-2026-12-01_2026-12-10_v2.pdf',
    );
    expect(deferred.buildStatementObjectKey({ ...customInput, versionNumber: 2 })).toBe(
      'invoices/production/2026/12/Asha_Devi_BSF-PAT-2026-0100/ep1/custom-2026-12-01_2026-12-10_v2.pdf',
    );

    const dischargeV1 = buildInvoiceStatementObjectKey({
      ...base,
      isFinalSettlement: true,
      versionNumber: 1,
    });
    const dischargeV2 = buildInvoiceStatementObjectKey({
      ...base,
      isFinalSettlement: true,
      versionNumber: 2,
    });
    expect(dischargeV1).not.toBe(dischargeV2);
    expect(deferred.buildStatementObjectKey({ ...base, isFinalSettlement: true, versionNumber: 2 })).toBe(
      dischargeV2,
    );

    // Invalid/zero versions clamp cleanly to _v1
    expect(buildInvoiceStatementObjectKey({ ...base, versionNumber: 0 })).toBe(
      monthlyV1,
    );
  });
});
