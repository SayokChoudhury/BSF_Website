import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { fileTypeFromBuffer } from 'file-type';

export const MIN_INVOICE_PRESIGN_TTL_SECONDS = 60;
export const MAX_INVOICE_PRESIGN_TTL_SECONDS = 300;
export const DEFAULT_INVOICE_PRESIGN_TTL_SECONDS = 180;
export const MAX_STATEMENT_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_PATIENT_PHOTO_FETCH_BYTES = 2 * 1024 * 1024;
export const PRIVATE_PATIENT_PHOTO_PREFIX = 'patient-photos/';

export function isPrivatePatientPhotoKey(
  key: string | null | undefined,
): boolean {
  if (!key || !key.trim()) return false;
  return key.trim().replace(/^\/+/, '').startsWith(PRIVATE_PATIENT_PHOTO_PREFIX);
}

const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_ICON_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

export interface HeadStatementObjectResult {
  exists: boolean;
  sizeBytes?: number;
  sha256Checksum?: string | null;
  contentType?: string | null;
}

export function clampInvoicePresignTtl(expiresInSeconds?: number): number {
  if (
    expiresInSeconds === undefined ||
    !Number.isFinite(expiresInSeconds)
  ) {
    return DEFAULT_INVOICE_PRESIGN_TTL_SECONDS;
  }
  const rounded = Math.floor(expiresInSeconds);
  return Math.max(
    MIN_INVOICE_PRESIGN_TTL_SECONDS,
    Math.min(MAX_INVOICE_PRESIGN_TTL_SECONDS, rounded),
  );
}

/**
 * Prevents financial statement PDFs from ever targeting a public media bucket.
 */
export function assertPrivateInvoiceBucket(
  invoiceBucket: string,
  mediaBucket?: string,
): string {
  const normalized = invoiceBucket.trim();
  if (!normalized) {
    throw new Error('[Invoice Storage Blocked] Target invoice bucket is empty.');
  }
  if (
    (mediaBucket && normalized === mediaBucket.trim()) ||
    normalized.endsWith('-media')
  ) {
    throw new Error(
      `[Invoice Storage Blocked] Bucket "${normalized}" cannot store private financial PDFs; configure a dedicated private invoice bucket (e.g. bsf-preprod-invoices or bsf-prod-invoices).`,
    );
  }
  return normalized;
}

export function normalizeObjectKey(key: string): string {
  return key.replace(/^\/+/, '');
}

export function sanitizeDownloadFilename(filename: string): string {
  const leaf = filename.split(/[/\\]/).pop() ?? filename;
  const cleaned = leaf
    .replace(/\.{2,}/g, '.')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 120);
  if (!cleaned) return 'statement.pdf';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function resolveIstYearMonthParts(input: {
  billingYearMonth: string | null;
  periodEnd?: Date | string | null;
}): { year: string; month: string } {
  const ymParts = input.billingYearMonth?.split('-') ?? [];
  if (ymParts[0] && ymParts[1]) {
    return {
      year: ymParts[0].replace(/[^0-9]/g, '').slice(0, 4) || String(new Date().getUTCFullYear()),
      month: ymParts[1].replace(/[^0-9]/g, '').padStart(2, '0').slice(0, 2),
    };
  }
  const baseDate =
    input.periodEnd instanceof Date
      ? input.periodEnd
      : input.periodEnd
        ? new Date(input.periodEnd)
        : new Date();
  const istMs =
    (Number.isNaN(baseDate.getTime()) ? Date.now() : baseDate.getTime()) +
    330 * 60 * 1000;
  const istDate = new Date(istMs);
  return {
    year: String(istDate.getUTCFullYear()),
    month: String(istDate.getUTCMonth() + 1).padStart(2, '0'),
  };
}

export function sanitizeKeySegment(
  raw: string,
  fallback: string,
  maxLen = 60,
): string {
  const cleaned = raw
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function buildInvoiceStatementPdfFilename(input: {
  patientName?: string | null;
  patientId?: string | null;
  episodeSequence?: number | null;
  billingYearMonth: string | null;
  periodEnd?: Date | string | null;
  periodType?: string | null;
  isFinalSettlement?: boolean;
  versionNumber: number;
}): string {
  const { year, month } = resolveIstYearMonthParts(input);
  const safeName = sanitizeKeySegment(input.patientName ?? '', 'Patient', 60);
  const safeId = sanitizeKeySegment(input.patientId ?? '', 'ID', 40);
  const epPart =
    typeof input.episodeSequence === 'number' && input.episodeSequence > 0
      ? `_ep${String(input.episodeSequence)}`
      : '';
  const kindPart = input.isFinalSettlement
    ? '_discharge'
    : input.periodType === 'CUSTOM'
      ? '_custom'
      : input.periodType === 'OVERALL'
        ? '_overall'
        : '';
  const raw = `${safeName}_${safeId}${epPart}_${year}-${month}${kindPart}_v${String(input.versionNumber)}.pdf`;
  return sanitizeDownloadFilename(raw);
}

export interface BuildInvoiceStatementObjectKeyInput {
  environment: string;
  billingYearMonth: string | null;
  periodStart?: Date | string | null;
  periodEnd?: Date | string | null;
  periodType?: string | null;
  statementId: string;
  patientName?: string | null;
  patientId?: string | null;
  episodeSequence?: number | null;
  versionNumber: number;
  isFinalSettlement?: boolean;
}

export function buildInvoiceStatementObjectKey(
  input: BuildInvoiceStatementObjectKeyInput,
): string {
  const { year, month } = resolveIstYearMonthParts(input);
  const envSegment = input.environment.replace(/[^a-zA-Z0-9_-]/g, '') || 'preprod';
  const versionNum = Math.max(1, Math.trunc(input.versionNumber));

  if (input.patientName && input.patientId) {
    const safeName = sanitizeKeySegment(input.patientName, 'Patient', 60);
    const safeId = sanitizeKeySegment(input.patientId, 'ID', 40);
    const epSegment =
      typeof input.episodeSequence === 'number' && input.episodeSequence > 0
        ? `/ep${String(input.episodeSequence)}`
        : '';
    let leaf: string;
    if (input.isFinalSettlement) {
      leaf = `discharge-settlement_v${String(versionNum)}.pdf`;
    } else if (
      (input.periodType === 'CUSTOM' || input.periodType === 'OVERALL') &&
      input.periodStart &&
      input.periodEnd
    ) {
      const startIso = (
        input.periodStart instanceof Date
          ? new Date(input.periodStart.getTime() + 330 * 60 * 1000)
          : new Date(new Date(input.periodStart).getTime() + 330 * 60 * 1000)
      )
        .toISOString()
        .slice(0, 10);
      const endIso = (
        input.periodEnd instanceof Date
          ? new Date(input.periodEnd.getTime() + 330 * 60 * 1000)
          : new Date(new Date(input.periodEnd).getTime() + 330 * 60 * 1000)
      )
        .toISOString()
        .slice(0, 10);
      const rangePrefix = input.periodType === 'OVERALL' ? 'overall' : 'custom';
      leaf = `${rangePrefix}-${startIso}_${endIso}_v${String(versionNum)}.pdf`;
    } else {
      leaf = `monthly-statement_v${String(versionNum)}.pdf`;
    }
    return `invoices/${envSegment}/${year}/${month}/${safeName}_${safeId}${epSegment}/${leaf}`;
  }

  const stmtSegment = input.statementId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `invoices/${envSegment}/${year}/${month}/${stmtSegment}/version-${String(versionNum)}.pdf`;
}

export interface ListedS3Object {
  key: string;
  lastModified?: Date;
  sizeBytes?: number;
}

export async function listPrivateObjects(
  client: S3Client,
  bucket: string,
  prefix: string,
  options?: { abortSignal?: AbortSignal },
): Promise<ListedS3Object[]> {
  const results: ListedS3Object[] = [];
  let continuationToken: string | undefined;

  do {
    const resp = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: normalizeObjectKey(prefix),
        ContinuationToken: continuationToken,
      }),
      options?.abortSignal ? { abortSignal: options.abortSignal } : undefined,
    );
    for (const item of resp.Contents ?? []) {
      if (item.Key) {
        results.push({
          key: item.Key,
          lastModified: item.LastModified,
          sizeBytes: item.Size,
        });
      }
    }
    continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
  } while (continuationToken);

  return results;
}

export async function deletePrivateObject(
  client: S3Client,
  bucket: string,
  key: string,
): Promise<void> {
  await client.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: normalizeObjectKey(key),
    }),
  );
}

export function isS3NotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as {
    name?: unknown;
    Code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  const statusCode = errObj.$metadata?.httpStatusCode;
  if (statusCode === 404) return true;
  return (
    errObj.name === 'NotFound' ||
    errObj.name === 'NoSuchKey' ||
    errObj.Code === 'NotFound' ||
    errObj.Code === 'NoSuchKey'
  );
}

/**
 * Ensures the target invoice bucket exists. Never attaches any public-read policy.
 */
export async function ensurePrivateBucketExists(
  client: S3Client,
  bucket: string,
  allowCreateBucket: boolean,
): Promise<void> {
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (error) {
    if (!allowCreateBucket) {
      throw error;
    }
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  }
}

export async function headPrivateStatementObject(
  client: S3Client,
  bucket: string,
  key: string,
): Promise<HeadStatementObjectResult> {
  const normalizedKey = normalizeObjectKey(key);
  try {
    const head = await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: normalizedKey,
      }),
    );

    const metadataSha =
      head.Metadata?.['sha256'] ?? head.Metadata?.['x-amz-meta-sha256'] ?? null;

    return {
      exists: true,
      sizeBytes: head.ContentLength,
      sha256Checksum: metadataSha ? metadataSha.toLowerCase() : null,
      contentType: head.ContentType ?? null,
    };
  } catch (error) {
    if (isS3NotFoundError(error)) {
      return { exists: false };
    }
    throw error;
  }
}

export async function uploadPrivateStatementPdfFile(
  client: S3Client,
  input: {
    bucket: string;
    key: string;
    filePath: string;
    sha256Checksum: string;
    contentType?: 'application/pdf';
  },
): Promise<{ sizeBytes: number; sha256Checksum: string }> {
  const normalizedSha = input.sha256Checksum.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedSha)) {
    throw new Error('[Invoice Storage Blocked] Invalid SHA-256 checksum.');
  }

  const fileInfo = await stat(input.filePath);
  if (!fileInfo.isFile() || fileInfo.size <= 0) {
    throw new Error(
      '[Invoice Storage Blocked] Temporary PDF file is empty or missing.',
    );
  }
  if (fileInfo.size > MAX_STATEMENT_PDF_BYTES) {
    throw new Error(
      '[Invoice Storage Blocked] Statement PDF exceeds 15 MB safety bound.',
    );
  }

  const normalizedKey = normalizeObjectKey(input.key);
  const stream = createReadStream(input.filePath);

  await client.send(
    new PutObjectCommand({
      Bucket: input.bucket,
      Key: normalizedKey,
      Body: stream,
      ContentLength: fileInfo.size,
      ContentType: input.contentType ?? 'application/pdf',
      CacheControl: 'private, no-store',
      Metadata: {
        sha256: normalizedSha,
      },
    }),
  );

  // Read-after-write integrity check: ensure S3 persisted exact size & sha256 metadata.
  const verified = await headPrivateStatementObject(
    client,
    input.bucket,
    normalizedKey,
  );
  if (!verified.exists) {
    throw new Error(
      '[Invoice Storage Verify Failed] Uploaded PDF could not be verified via HeadObject.',
    );
  }
  if (
    verified.sizeBytes !== undefined &&
    verified.sizeBytes !== fileInfo.size
  ) {
    throw new Error(
      `[Invoice Storage Verify Failed] Size mismatch expected=${String(fileInfo.size)} actual=${String(verified.sizeBytes)}.`,
    );
  }
  if (verified.sha256Checksum && verified.sha256Checksum !== normalizedSha) {
    throw new Error(
      '[Invoice Storage Verify Failed] Uploaded SHA-256 metadata mismatch.',
    );
  }

  return {
    sizeBytes: fileInfo.size,
    sha256Checksum: normalizedSha,
  };
}

export async function readS3StreamToBuffer(
  body: unknown,
  maxBytes: number,
): Promise<Buffer> {
  if (!body || typeof body !== 'object') {
    throw new Error('[Invoice Storage] Empty object response body.');
  }

  const sdkBody = body as {
    transformToByteArray?: () => Promise<Uint8Array>;
    [Symbol.asyncIterator]?: () => AsyncIterator<Uint8Array | Buffer | string>;
  };

  // Prefer incremental streaming when available so oversized objects abort
  // before buffering the full payload in memory.
  if (typeof sdkBody[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of sdkBody as AsyncIterable<
      Uint8Array | Buffer | string
    >) {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === 'string'
          ? Buffer.from(chunk)
          : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      total += buf.byteLength;
      if (total > maxBytes) {
        throw new Error(
          `[Invoice Storage] Stream exceeded maximum allowed size (${String(maxBytes)} bytes).`,
        );
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }

  if (typeof sdkBody.transformToByteArray === 'function') {
    const bytes = await sdkBody.transformToByteArray();
    if (bytes.byteLength > maxBytes) {
      throw new Error(
        `[Invoice Storage] Object exceeds maximum allowed size (${String(maxBytes)} bytes).`,
      );
    }
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  throw new Error('[Invoice Storage] Unsupported S3 body stream type.');
}

export async function downloadPrivateObjectBuffer(
  client: S3Client,
  bucket: string,
  key: string,
  maxBytes = MAX_STATEMENT_PDF_BYTES,
): Promise<Buffer> {
  const response = await client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: normalizeObjectKey(key),
    }),
  );
  return readS3StreamToBuffer(response.Body, maxBytes);
}

export async function createPrivateInvoicePresignedUrl(
  client: S3Client,
  input: {
    bucket: string;
    key: string;
    filename: string;
    expiresInSeconds?: number;
  },
): Promise<{ url: string; expiresInSeconds: number }> {
  const expiresIn = clampInvoicePresignTtl(input.expiresInSeconds);
  const safeFilename = sanitizeDownloadFilename(input.filename);

  const command = new GetObjectCommand({
    Bucket: input.bucket,
    Key: normalizeObjectKey(input.key),
    ResponseContentType: 'application/pdf',
    ResponseContentDisposition: `attachment; filename="${safeFilename}"`,
  });

  const url = await getSignedUrl(client, command, { expiresIn });
  return { url, expiresInSeconds: expiresIn };
}

export function resolveMediaKeyFromUrlOrKey(
  key: string | null | undefined,
  url: string | null | undefined,
  mediaBucket?: string,
): string | null {
  if (key && key.trim()) {
    return normalizeObjectKey(key.trim());
  }
  if (!url || !url.trim()) {
    return null;
  }
  try {
    const parsed = new URL(url.trim());
    const bucketNames = [mediaBucket, 'bsf-media', 'bsf-preprod-media', 'bsf-prod-media'].filter(
      (b): b is string => Boolean(b && b.trim()),
    );
    for (const bucket of bucketNames) {
      const marker = `/${bucket}/`;
      const idx = parsed.pathname.indexOf(marker);
      if (idx >= 0) {
        const extracted = parsed.pathname.slice(idx + marker.length);
        if (extracted) return normalizeObjectKey(decodeURIComponent(extracted));
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function fetchMediaObjectAsDataUri(
  client: S3Client,
  mediaBucket: string,
  key: string | null,
  options?: { allowIcon?: boolean },
): Promise<string | null> {
  if (!key || !key.trim()) {
    return null;
  }

  const normalizedKey = normalizeObjectKey(key.trim());
  const response = await client.send(
    new GetObjectCommand({
      Bucket: mediaBucket,
      Key: normalizedKey,
    }),
  );

  const buf = await readS3StreamToBuffer(
    response.Body,
    MAX_PATIENT_PHOTO_FETCH_BYTES,
  );
  const allowedSet = options?.allowIcon ? ALLOWED_ICON_MIMES : ALLOWED_PHOTO_MIMES;
  const detected = await fileTypeFromBuffer(buf);
  if (detected && allowedSet.has(detected.mime)) {
    return `data:${detected.mime};base64,${buf.toString('base64')}`;
  }

  // Fallback check for Windows ICO header (00 00 01 00) when allowIcon is enabled
  if (
    options?.allowIcon &&
    buf.byteLength >= 4 &&
    buf[0] === 0 &&
    buf[1] === 0 &&
    buf[2] === 1 &&
    buf[3] === 0
  ) {
    return `data:image/x-icon;base64,${buf.toString('base64')}`;
  }

  return null;
}
