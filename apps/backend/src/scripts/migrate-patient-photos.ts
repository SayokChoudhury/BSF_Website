import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { PrismaPg } from '@prisma/adapter-pg';
import { fileTypeFromBuffer } from 'file-type';
import { loadAndValidateEnv } from '../config/env.schema.js';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  assertPrivateInvoiceBucket,
  isPrivatePatientPhotoKey,
  MAX_PATIENT_PHOTO_FETCH_BYTES,
  normalizeObjectKey,
  PRIVATE_PATIENT_PHOTO_PREFIX,
  readS3StreamToBuffer,
  resolveMediaKeyFromUrlOrKey,
} from '../infrastructure/storage/invoice-s3.util.js';

function parseCliArgs(argv: string[]): {
  dryRun: boolean;
  deleteLegacy: boolean;
  limit: number;
} {
  const dryRun =
    argv.includes('--dry-run') ||
    (!argv.includes('--execute') &&
      (process.env.DRY_RUN ?? 'true').toLowerCase() !== 'false');
  const deleteLegacy = argv.includes('--delete-legacy');
  const limitArg = argv.find((arg) => arg.startsWith('--limit='));
  const limit = limitArg
    ? Math.max(1, Number.parseInt(limitArg.split('=')[1] ?? '500', 10) || 500)
    : 500;
  return { dryRun, deleteLegacy, limit };
}

/**
 * Idempotently migrates legacy patient photos from the public CMS bucket (`admissions/patients/*`)
 * into the private `STORAGE_INVOICE_BUCKET` (`patient-photos/<year>/<uuid>.webp`), updating DB keys
 * and protected API URLs without exposing public S3 URLs (#5).
 */
async function main() {
  const { dryRun, deleteLegacy, limit } = parseCliArgs(process.argv.slice(2));
  const env = loadAndValidateEnv();
  const publicBucket = env.STORAGE_BUCKET;
  const privateBucket = assertPrivateInvoiceBucket(
    env.STORAGE_INVOICE_BUCKET,
    publicBucket,
  );

  const client = new S3Client({
    region: env.STORAGE_REGION,
    endpoint: env.STORAGE_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.STORAGE_ACCESS_KEY,
      secretAccessKey: env.STORAGE_SECRET_KEY,
    },
  });

  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 10000,
    max: 3,
  });
  const prisma = new PrismaClient({ adapter });
  try {
    const candidates = await prisma.patientAdmission.findMany({
      where: {
        OR: [
          { patientPhotoKey: { not: null } },
          { patientPhotoUrl: { not: null } },
        ],
      },
      select: {
        patientName: true,
        patientId: true,
        admissionDate: true,
        patientPhotoKey: true,
        patientPhotoUrl: true,
      },
      take: limit,
    });

    const pending = candidates.filter((row) => {
      const key = resolveMediaKeyFromUrlOrKey(
        row.patientPhotoKey,
        row.patientPhotoUrl,
        publicBucket,
      );
      return Boolean(key && !isPrivatePatientPhotoKey(key));
    });

    const summary = {
      dryRun,
      deleteLegacy,
      scanned: candidates.length,
      migrated: 0,
      skipped: candidates.length - pending.length,
      failed: 0,
    };

    for (const row of pending) {
      const sourceKey = resolveMediaKeyFromUrlOrKey(
        row.patientPhotoKey,
        row.patientPhotoUrl,
        publicBucket,
      );
      if (!sourceKey) continue;

      const year = String(row.admissionDate.getUTCFullYear());
      const destKey = `${PRIVATE_PATIENT_PHOTO_PREFIX}${year}/${randomUUID()}.webp`;
      const protectedUrl = `/api/v1/admin/admissions/${encodeURIComponent(row.patientName)}/photo?v=${String(Date.now())}`;

      if (dryRun) {
        console.log(
          JSON.stringify({
            action: 'DRY_RUN_WOULD_MIGRATE',
            patientId: row.patientId,
            sourceBucket: publicBucket,
            destBucket: privateBucket,
          }),
        );
        summary.migrated += 1;
        continue;
      }

      try {
        const getResp = await client.send(
          new GetObjectCommand({
            Bucket: publicBucket,
            Key: normalizeObjectKey(sourceKey),
          }),
        );
        const body = await readS3StreamToBuffer(
          getResp.Body,
          MAX_PATIENT_PHOTO_FETCH_BYTES,
        );
        const detected = await fileTypeFromBuffer(body);
        const contentType = detected?.mime ?? 'image/webp';

        await client.send(
          new PutObjectCommand({
            Bucket: privateBucket,
            Key: destKey,
            Body: body,
            ContentType: contentType,
            CacheControl: 'private, max-age=3600',
          }),
        );

        const head = await client.send(
          new HeadObjectCommand({
            Bucket: privateBucket,
            Key: destKey,
          }),
        );
        if (!head.ContentLength || head.ContentLength !== body.byteLength) {
          throw new Error(
            `HeadObject verification mismatch for patientId=${row.patientId}`,
          );
        }

        await prisma.patientAdmission.update({
          where: { patientName: row.patientName },
          data: {
            patientPhotoKey: destKey,
            patientPhotoUrl: protectedUrl,
          },
        });

        if (deleteLegacy) {
          await client.send(
            new DeleteObjectCommand({
              Bucket: publicBucket,
              Key: normalizeObjectKey(sourceKey),
            }),
          );
        }

        summary.migrated += 1;
      } catch (error) {
        summary.failed += 1;
        console.error(
          JSON.stringify({
            action: 'MIGRATION_ERROR',
            patientId: row.patientId,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }

    console.log(JSON.stringify({ status: 'completed', ...summary }));
    if (summary.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main();
