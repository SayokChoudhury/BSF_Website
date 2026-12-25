import {
  ARCHIVE_ENCRYPTION_KEY_ID,
  ARCHIVE_FORMAT_VERSION,
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  decryptAndDecompressAdmissionSql,
  decryptArchiveBuffer,
  decryptArchiveSidecar,
  encryptArchiveBuffer,
  encryptArchiveSidecar,
  parseAdmissionArchiveEncryptionKey,
  validateArchivePairConsistency,
  type ArchiveSidecarPayload,
} from '../infrastructure/backup/admission-archive-crypto.util.js';
import {
  assertPrivateArchiveBucket,
  hasProductionBucketToken,
} from '../infrastructure/backup/admission-archive-storage.service.js';
import {
  decodeArchiveLockApplicationName,
  encodeArchiveLockApplicationName,
} from '../modules/admissions/admission-archive-lock.service.js';
import {
  isFinanceArchiveKeyForPatient,
  mergeArchivedAndLiveFinanceTransactions,
} from '../modules/admissions/finance-restore-merge.util.js';
import {
  FinanceTransactionStatus,
  FinanceTransactionType,
} from '../generated/prisma/client.js';

export interface ArchiveRecoveryDrillResult {
  passed: boolean;
  checks: Record<string, boolean>;
  failures: string[];
  executedAtIso: string;
}

/**
 * Self-contained synthetic application-level archive recovery drill.
 * Uses ONLY synthetic non-PII fixtures and in-memory verification — never
 * accesses, modifies, or deletes Production or Pre-Production storage/data.
 */
export function runSyntheticArchiveRecoveryDrill(): ArchiveRecoveryDrillResult {
  const checks: Record<string, boolean> = {};
  const failures: string[] = [];

  const runCheck = (name: string, fn: () => void) => {
    try {
      fn();
      checks[name] = true;
    } catch (err) {
      checks[name] = false;
      failures.push(
        `${name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const keyHex = '12'.repeat(32);
  const encKey = parseAdmissionArchiveEncryptionKey(keyHex);
  const admissionDate = new Date('2025-01-10T00:00:00.000Z');
  const dischargeDate = new Date('2025-03-15T00:00:00.000Z');
  const syntheticPatient: Record<string, unknown> = {
    patientName: 'SYNTHETIC DRILL PATIENT',
    patientId: 'BSF-DRILL-0001',
    patientAccountId: '00000000-0000-4000-8000-000000000001',
    admissionDate,
    dischargeDate,
    admissionStatus: 'Discharged',
    totalTreatmentDays: 65,
    currentEpisodeId: '00000000-0000-4000-8000-000000000002',
  };

  let sqlEncrypted: ReturnType<typeof compressAndEncryptAdmissionSql> | null =
    null;
  let sidecarEncrypted: ReturnType<typeof encryptArchiveSidecar> | null = null;

  runCheck('admission_archive_roundtrip_and_checksum', () => {
    const sqlText = buildDeterministicAdmissionSql(syntheticPatient);
    sqlEncrypted = compressAndEncryptAdmissionSql(sqlText, encKey);
    const sidecar: ArchiveSidecarPayload = {
      archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
      encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
      archivedAtIso: new Date().toISOString(),
      patient: syntheticPatient,
      episode: {
        id: '00000000-0000-4000-8000-000000000002',
        episodeSequence: 1,
        admissionDate: '2025-01-10',
        dischargeDate: '2025-03-15',
      },
    };
    sidecarEncrypted = encryptArchiveSidecar(sidecar, encKey);

    const decodedSql = decryptAndDecompressAdmissionSql(
      sqlEncrypted.encryptedBuffer,
      encKey,
      sqlEncrypted.encryptedSha256,
    );
    const decodedSidecar = decryptArchiveSidecar(
      sidecarEncrypted.encryptedBuffer,
      encKey,
      sidecarEncrypted.encryptedSha256,
    );
    const consistency = validateArchivePairConsistency(
      decodedSql,
      decodedSidecar,
      {
        patientId: 'BSF-DRILL-0001',
        patientName: 'SYNTHETIC DRILL PATIENT',
        admissionDate,
        dischargeDate,
        episodeId: '00000000-0000-4000-8000-000000000002',
      },
    );
    if (!consistency.valid) {
      throw new Error(consistency.reason);
    }
  });

  runCheck('tampered_ciphertext_rejected', () => {
    if (!sqlEncrypted) {
      throw new Error('Prerequisite SQL payload missing.');
    }
    const tampered = Buffer.from(sqlEncrypted.encryptedBuffer);
    tampered[tampered.byteLength - 1] ^= 0xff;
    let threw = false;
    try {
      decryptAndDecompressAdmissionSql(
        tampered,
        encKey,
        sqlEncrypted.encryptedSha256,
      );
    } catch {
      threw = true;
    }
    if (!threw) {
      throw new Error('Tampered archive ciphertext was not rejected.');
    }
  });

  runCheck('wrong_encryption_key_rejected', () => {
    if (!sidecarEncrypted) {
      throw new Error('Prerequisite sidecar payload missing.');
    }
    const wrongKey = parseAdmissionArchiveEncryptionKey('34'.repeat(32));
    let threw = false;
    try {
      decryptArchiveSidecar(
        sidecarEncrypted.encryptedBuffer,
        wrongKey,
        sidecarEncrypted.encryptedSha256,
      );
    } catch {
      threw = true;
    }
    if (!threw) {
      throw new Error('Wrong encryption key did not fail decryption.');
    }
  });

  runCheck('decompression_bomb_limit_enforced', () => {
    const bigSql = 'SELECT 1;'.repeat(500);
    const enc = compressAndEncryptAdmissionSql(bigSql, encKey);
    let threw = false;
    try {
      decryptAndDecompressAdmissionSql(
        enc.encryptedBuffer,
        encKey,
        enc.encryptedSha256,
        64,
      );
    } catch {
      threw = true;
    }
    if (!threw) {
      throw new Error('Decompression cap did not abort oversized payload.');
    }
  });

  runCheck('finance_archive_recovery_and_merge', () => {
    const txId = '00000000-0000-4000-8000-000000000099';
    const rawPayload = Buffer.from(
      JSON.stringify({
        environment: 'preprod',
        profile: {
          id: '00000000-0000-4000-8000-000000000001',
          patientId: 'BSF-DRILL-0001',
          patientName: 'SYNTHETIC DRILL PATIENT',
        },
        transactions: [
          {
            id: txId,
            transactionType: FinanceTransactionType.BILL,
            category: 'TREATMENT_FEE',
            currency: 'INR',
            transactionAmountInr: '5000.00',
            transactionDate: '2025-02-01T00:00:00.000Z',
            transactionReason: 'Synthetic drill bill',
            status: FinanceTransactionStatus.COMPLETED,
          },
        ],
      }),
      'utf8',
    );
    const encrypted = encryptArchiveBuffer(rawPayload, encKey);
    const decrypted = JSON.parse(
      decryptArchiveBuffer(encrypted, encKey).toString('utf8'),
    ) as { transactions: Array<Record<string, unknown>> };

    const merged = mergeArchivedAndLiveFinanceTransactions({
      archivedRawList: decrypted.transactions,
      liveRows: [],
      targetPatientName: 'SYNTHETIC DRILL PATIENT',
      targetPatientAccountId: '00000000-0000-4000-8000-000000000001',
    });
    if (merged.toInsert.length !== 1 || merged.toInsert[0]?.id !== txId) {
      throw new Error('Finance archive merge did not recover expected tx.');
    }
    if (
      !isFinanceArchiveKeyForPatient(
        'finance-archives/preprod/2025/03/00000000-0000-4000-8000-000000000001/finance-ledger.json.enc',
        'preprod',
        'BSF-RENAMED-ID',
        '00000000-0000-4000-8000-000000000001',
      )
    ) {
      throw new Error('Immutable account ID lookup failed.');
    }
  });

  runCheck('bucket_isolation_and_lock_codec', () => {
    let rejected = false;
    try {
      assertPrivateArchiveBucket(
        'bsf-db-backups-prod',
        'bsf-prod-media',
        'bsf-prod-invoices',
        'bsf-db-backups-prod',
        'production',
      );
    } catch {
      rejected = true;
    }
    if (!rejected) {
      throw new Error('Backup bucket was not rejected by assertPrivateArchiveBucket.');
    }
    if (hasProductionBucketToken('bsf-archive-producer')) {
      throw new Error('Token matcher produced false positive on -producer.');
    }
    const now = new Date('2026-12-25T08:00:00.000Z');
    const encoded = encodeArchiveLockApplicationName(
      'RESTORE',
      'DOWNLOADING_ARCHIVE',
      now,
      'abcd1234-0000-4000-8000-000000000001',
    );
    const decoded = decodeArchiveLockApplicationName(encoded, now);
    if (!decoded || decoded.type !== 'RESTORE' || decoded.stage !== 'DOWNLOADING_ARCHIVE') {
      throw new Error('Lock application_name round-trip mismatch.');
    }
  });

  return {
    passed: failures.length === 0,
    checks,
    failures,
    executedAtIso: new Date().toISOString(),
  };
}
