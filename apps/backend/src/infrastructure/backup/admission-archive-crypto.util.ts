import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { promisify } from 'node:util';
import {
  constants as zlibConstants,
  zstdCompress,
  zstdCompressSync,
  zstdDecompress,
  zstdDecompressSync,
} from 'node:zlib';

const zstdCompressAsync = promisify(zstdCompress);
const zstdDecompressAsync = promisify(zstdDecompress);

export const ARCHIVE_MAGIC_HEADER = Buffer.from('BSFARC01', 'ascii');
export const ARCHIVE_ENCRYPTION_KEY_ID = 'BSFARC01';
export const ARCHIVE_FORMAT_VERSION = 'v1';
export const ARCHIVE_IV_BYTES = 12;
export const ARCHIVE_AUTH_TAG_BYTES = 16;
export const MAX_DECOMPRESSED_ADMISSION_SQL_BYTES = 128 * 1024 * 1024;

export function parseAdmissionArchiveEncryptionKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  if (Buffer.byteLength(trimmed, 'utf8') < 32) {
    throw new Error(
      'ADMISSION_ARCHIVE_ENCRYPTION_KEY must be a 64-character hex string or at least 32 UTF-8 bytes.',
    );
  }
  return createHash('sha256').update(trimmed, 'utf8').digest();
}

function assertAes256Key(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error(
      'Admission archive AES-256-GCM key must be exactly 32 bytes.',
    );
  }
}

export function computeSha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export type AdmissionArchiveKeyring = ReadonlyMap<
  string,
  Buffer | readonly Buffer[]
>;

function appendUniqueKey(
  ring: Map<string, Buffer[]>,
  keyId: string,
  key: Buffer,
): void {
  const existing = ring.get(keyId);
  if (!existing) {
    ring.set(keyId, [key]);
    return;
  }
  if (!existing.some((candidate) => candidate.equals(key))) {
    existing.push(key);
  }
}

export function parseAdmissionArchiveKeyring(
  activeKeyRaw: string,
  previousKeysRaw?: string | null,
  activeKeyId = ARCHIVE_ENCRYPTION_KEY_ID,
): Map<string, Buffer[]> {
  const ring = new Map<string, Buffer[]>();
  appendUniqueKey(
    ring,
    activeKeyId,
    parseAdmissionArchiveEncryptionKey(activeKeyRaw),
  );
  const extra = previousKeysRaw?.trim();
  if (!extra) {
    return ring;
  }
  if (extra.startsWith('{')) {
    const parsed = JSON.parse(extra) as Record<string, string | string[]>;
    for (const [id, raw] of Object.entries(parsed)) {
      if (id.length !== ARCHIVE_MAGIC_HEADER.length) {
        throw new Error(
          `Archive key ID "${id}" must be exactly ${ARCHIVE_MAGIC_HEADER.length} ASCII characters.`,
        );
      }
      const values = Array.isArray(raw) ? raw : [raw];
      for (const value of values) {
        if (typeof value === 'string' && value.trim().length > 0) {
          appendUniqueKey(ring, id, parseAdmissionArchiveEncryptionKey(value));
        }
      }
    }
    return ring;
  }
  for (const entry of extra.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const sep = trimmed.indexOf(':');
    if (sep < 0) {
      // Allow bare comma-separated rotated keys defaulting to legacy BSFARC01 header.
      appendUniqueKey(
        ring,
        ARCHIVE_ENCRYPTION_KEY_ID,
        parseAdmissionArchiveEncryptionKey(trimmed),
      );
      continue;
    }
    if (sep === 0) {
      throw new Error(
        'ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS entries must use "KEY_ID:key", bare key, or JSON object format.',
      );
    }
    const id = trimmed.slice(0, sep).trim();
    const raw = trimmed.slice(sep + 1).trim();
    if (id.length !== ARCHIVE_MAGIC_HEADER.length) {
      throw new Error(
        `Archive key ID "${id}" must be exactly ${ARCHIVE_MAGIC_HEADER.length} ASCII characters.`,
      );
    }
    appendUniqueKey(ring, id, parseAdmissionArchiveEncryptionKey(raw));
  }
  return ring;
}

export function encryptArchiveBuffer(
  plaintext: Buffer,
  key: Buffer,
  keyId = ARCHIVE_ENCRYPTION_KEY_ID,
): Buffer {
  assertAes256Key(key);
  const magic =
    keyId === ARCHIVE_ENCRYPTION_KEY_ID
      ? ARCHIVE_MAGIC_HEADER
      : Buffer.from(keyId, 'ascii');
  if (magic.length !== ARCHIVE_MAGIC_HEADER.length) {
    throw new Error(
      `Admission archive key ID must be exactly ${ARCHIVE_MAGIC_HEADER.length} ASCII bytes.`,
    );
  }
  const iv = randomBytes(ARCHIVE_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([magic, iv, encrypted, authTag]);
}

export function decryptArchiveBuffer(
  payload: Buffer,
  keyOrKeyring: Buffer | AdmissionArchiveKeyring,
  expectedEncryptedSha256?: string | null,
): Buffer {
  if (
    expectedEncryptedSha256 &&
    computeSha256Hex(payload) !== expectedEncryptedSha256
  ) {
    throw new Error(
      'Admission archive checksum verification failed (ciphertext tampered or incomplete).',
    );
  }
  const minBytes =
    ARCHIVE_MAGIC_HEADER.length + ARCHIVE_IV_BYTES + ARCHIVE_AUTH_TAG_BYTES;
  if (payload.byteLength < minBytes) {
    throw new Error('Encrypted admission archive payload is truncated.');
  }
  const header = payload.subarray(0, ARCHIVE_MAGIC_HEADER.length);
  const headerKeyId = header.toString('ascii');
  let candidateKeys: readonly Buffer[];
  if (Buffer.isBuffer(keyOrKeyring)) {
    if (!header.equals(ARCHIVE_MAGIC_HEADER)) {
      throw new Error(
        'Invalid admission archive header (expected BSFARC01 AES-GCM format).',
      );
    }
    candidateKeys = [keyOrKeyring];
  } else {
    const entry = keyOrKeyring.get(headerKeyId);
    if (!entry) {
      throw new Error(
        `Unknown admission archive key ID "${headerKeyId}" (not present in keyring).`,
      );
    }
    candidateKeys = Buffer.isBuffer(entry) ? [entry] : entry;
    if (candidateKeys.length === 0) {
      throw new Error(
        `No candidate keys configured for admission archive key ID "${headerKeyId}".`,
      );
    }
  }
  const ivStart = ARCHIVE_MAGIC_HEADER.length;
  const ciphertextStart = ivStart + ARCHIVE_IV_BYTES;
  const tagStart = payload.byteLength - ARCHIVE_AUTH_TAG_BYTES;

  const iv = payload.subarray(ivStart, ciphertextStart);
  const ciphertext = payload.subarray(ciphertextStart, tagStart);
  const authTag = payload.subarray(tagStart);

  let lastError: unknown;
  for (const key of candidateKeys) {
    assertAes256Key(key);
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Failed to decrypt admission archive payload.');
}

function formatSqlValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'NULL';
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'NULL';
  }
  if (value instanceof Date) {
    return `'${value.toISOString()}'`;
  }
  if (typeof value === 'object') {
    const json = JSON.stringify(value);
    return `'${json.replaceAll("'", "''")}'::jsonb`;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'string') {
    return `'${value.replaceAll("'", "''")}'`;
  }
  return 'NULL';
}

export interface ArchiveSidecarPayload {
  archiveFormatVersion: string;
  encryptionKeyId: string;
  archivedAtIso: string;
  patient: Record<string, unknown>;
  episode: {
    id: string;
    episodeSequence: number;
    admissionDate: string;
    dischargeDate: string;
  } | null;
  episodes?: Array<Record<string, unknown>>;
}

const ADMISSION_SQL_COLUMNS: ReadonlyArray<{
  prop: string;
  col: string;
}> = [
  { prop: 'patientName', col: 'patient_name' },
  { prop: 'patientId', col: 'patient_id' },
  { prop: 'fatherName', col: 'father_name' },
  { prop: 'age', col: 'age' },
  { prop: 'gender', col: 'gender' },
  { prop: 'dateOfBirth', col: 'date_of_birth' },
  { prop: 'patientMobileNumber', col: 'patient_mobile_number' },
  { prop: 'fullAddress', col: 'full_address' },
  { prop: 'occupation', col: 'occupation' },
  { prop: 'maritalStatus', col: 'marital_status' },
  { prop: 'guardianName', col: 'guardian_name' },
  { prop: 'guardianPhoneNumber', col: 'guardian_phone_number' },
  { prop: 'guardianEmail', col: 'guardian_email' },
  { prop: 'guardianEmailVerified', col: 'guardian_email_verified' },
  { prop: 'guardianEmailVerifiedAt', col: 'guardian_email_verified_at' },
  {
    prop: 'guardianEmailVerificationNote',
    col: 'guardian_email_verification_note',
  },
  { prop: 'guardianEmailVerifiedById', col: 'guardian_email_verified_by' },
  { prop: 'statementEmailExcluded', col: 'statement_email_excluded' },
  {
    prop: 'statementEmailExclusionReason',
    col: 'statement_email_exclusion_reason',
  },
  { prop: 'lastSettledCutoffAt', col: 'last_settled_cutoff_at' },
  { prop: 'patientPhotoUrl', col: 'patient_photo_url' },
  { prop: 'patientPhotoKey', col: 'patient_photo_key' },
  { prop: 'admissionDate', col: 'admission_date' },
  { prop: 'admissionTime', col: 'admission_time' },
  { prop: 'referredBy', col: 'referred_by' },
  { prop: 'admissionType', col: 'admission_type' },
  { prop: 'admissionStatus', col: 'admission_status' },
  { prop: 'mainAddiction', col: 'main_addiction' },
  { prop: 'durationOfAddiction', col: 'duration_of_addiction' },
  { prop: 'previousRehabHistory', col: 'previous_rehab_history' },
  { prop: 'reasonForAdmission', col: 'reason_for_admission' },
  { prop: 'assignedCounsellor', col: 'assigned_counsellor' },
  { prop: 'assignedRoomBedNo', col: 'assigned_room_bed_no' },
  { prop: 'alcoholConsumptionHistory', col: 'alcohol_consumption_history' },
  { prop: 'drugConsumptionHistory', col: 'drug_consumption_history' },
  { prop: 'substanceType', col: 'substance_type' },
  { prop: 'dailyConsumptionQuantity', col: 'daily_consumption_quantity' },
  { prop: 'consumptionFrequency', col: 'consumption_frequency' },
  { prop: 'ageAtFirstUse', col: 'age_at_first_use' },
  { prop: 'lastConsumptionDate', col: 'last_consumption_date' },
  { prop: 'withdrawalSymptoms', col: 'withdrawal_symptoms' },
  { prop: 'previousRelapseHistory', col: 'previous_relapse_history' },
  { prop: 'familyAddictionHistory', col: 'family_addiction_history' },
  { prop: 'previousMedicalIllness', col: 'previous_medical_illness' },
  { prop: 'currentMedicalProblems', col: 'current_medical_problems' },
  { prop: 'previousSurgery', col: 'previous_surgery' },
  { prop: 'currentMedications', col: 'current_medications' },
  { prop: 'allergies', col: 'allergies' },
  { prop: 'psychiatricHistory', col: 'psychiatric_history' },
  { prop: 'sleepPattern', col: 'sleep_pattern' },
  { prop: 'appetite', col: 'appetite' },
  { prop: 'mentalHealthAssessment', col: 'mental_health_assessment' },
  { prop: 'doctorObservations', col: 'doctor_observations' },
  { prop: 'emergencyMedicalNotes', col: 'emergency_medical_notes' },
  { prop: 'initialAssessmentDate', col: 'initial_assessment_date' },
  {
    prop: 'individualCounsellingSessions',
    col: 'individual_counselling_sessions',
  },
  { prop: 'familyCounsellingSessions', col: 'family_counselling_sessions' },
  { prop: 'psychiatristConsultation', col: 'psychiatrist_consultation' },
  {
    prop: 'generalPhysicianConsultation',
    col: 'general_physician_consultation',
  },
  { prop: 'dailyProgressReport', col: 'daily_progress_report' },
  { prop: 'behaviouralObservations', col: 'behavioural_observations' },
  { prop: 'treatmentPlan', col: 'treatment_plan' },
  { prop: 'medicationRecords', col: 'medication_records' },
  { prop: 'recoveryProgress', col: 'recovery_progress' },
  { prop: 'dischargeDate', col: 'discharge_date' },
  { prop: 'totalTreatmentDays', col: 'total_treatment_days' },
  { prop: 'reasonForDischarge', col: 'reason_for_discharge' },
  { prop: 'counsellorFinalRemarks', col: 'counsellor_final_remarks' },
  { prop: 'doctorFinalRemarks', col: 'doctor_final_remarks' },
  { prop: 'followUpAppointmentDate', col: 'follow_up_appointment_date' },
  { prop: 'aftercarePlan', col: 'aftercare_plan' },
  { prop: 'familyHandoverDetails', col: 'family_handover_details' },
  { prop: 'previousTreatmentPeriods', col: 'previous_treatment_periods' },
  { prop: 'patientAccountId', col: 'patient_account_id' },
  { prop: 'currentEpisodeId', col: 'current_episode_id' },
  { prop: 'needsDateReview', col: 'needs_date_review' },
  { prop: 'dateReviewNote', col: 'date_review_note' },
  { prop: 'createdById', col: 'created_by' },
  { prop: 'updatedById', col: 'updated_by' },
  { prop: 'createdAt', col: 'created_at' },
  { prop: 'updatedAt', col: 'updated_at' },
];

export function buildDeterministicAdmissionSql(
  patient: Record<string, unknown>,
): string {
  const cols = ADMISSION_SQL_COLUMNS.map((c) => `"${c.col}"`).join(', ');
  const vals = ADMISSION_SQL_COLUMNS.map((c) =>
    formatSqlValue(patient[c.prop]),
  ).join(', ');
  const updates = ADMISSION_SQL_COLUMNS.filter((c) => c.col !== 'patient_name')
    .map((c) => `"${c.col}" = EXCLUDED."${c.col}"`)
    .join(', ');

  return [
    '-- Bolpur Shanti Foundation Patient Admission Archive (Approach A)',
    'BEGIN;',
    `INSERT INTO "patient_admissions" (${cols})`,
    `VALUES (${vals})`,
    `ON CONFLICT ("patient_name") DO UPDATE SET ${updates};`,
    'COMMIT;',
    '',
  ].join('\n');
}

export function compressAndEncryptAdmissionSql(
  sqlText: string,
  key: Buffer,
): {
  encryptedBuffer: Buffer;
  plaintextBytes: number;
  compressedBytes: number;
  encryptedSha256: string;
} {
  const raw = Buffer.from(sqlText, 'utf8');
  const compressed = zstdCompressSync(raw, {
    params: { [zlibConstants.ZSTD_c_compressionLevel]: 3 },
  });
  const encryptedBuffer = encryptArchiveBuffer(compressed, key);
  return {
    encryptedBuffer,
    plaintextBytes: raw.byteLength,
    compressedBytes: compressed.byteLength,
    encryptedSha256: computeSha256Hex(encryptedBuffer),
  };
}

export function decryptAndDecompressAdmissionSql(
  encryptedBuffer: Buffer,
  keyOrKeyring: Buffer | AdmissionArchiveKeyring,
  expectedEncryptedSha256?: string | null,
  maxOutputLength = MAX_DECOMPRESSED_ADMISSION_SQL_BYTES,
): string {
  const compressed = decryptArchiveBuffer(
    encryptedBuffer,
    keyOrKeyring,
    expectedEncryptedSha256,
  );
  const decompressed = zstdDecompressSync(compressed, { maxOutputLength });
  return decompressed.toString('utf8');
}

/**
 * Event-loop-friendly variant using Node's libuv threadpool for API request paths.
 * Produces and reads the exact same `BSFARC01` + level-3 zstd wire format as the sync helpers.
 */
export async function compressAndEncryptAdmissionSqlAsync(
  sqlText: string,
  key: Buffer,
): Promise<{
  encryptedBuffer: Buffer;
  plaintextBytes: number;
  compressedBytes: number;
  encryptedSha256: string;
}> {
  const raw = Buffer.from(sqlText, 'utf8');
  const compressed = await zstdCompressAsync(raw, {
    params: { [zlibConstants.ZSTD_c_compressionLevel]: 3 },
  });
  const encryptedBuffer = encryptArchiveBuffer(compressed, key);
  return {
    encryptedBuffer,
    plaintextBytes: raw.byteLength,
    compressedBytes: compressed.byteLength,
    encryptedSha256: computeSha256Hex(encryptedBuffer),
  };
}

export async function decryptAndDecompressAdmissionSqlAsync(
  encryptedBuffer: Buffer,
  keyOrKeyring: Buffer | AdmissionArchiveKeyring,
  expectedEncryptedSha256?: string | null,
  maxOutputLength = MAX_DECOMPRESSED_ADMISSION_SQL_BYTES,
): Promise<string> {
  const compressed = decryptArchiveBuffer(
    encryptedBuffer,
    keyOrKeyring,
    expectedEncryptedSha256,
  );
  const decompressed = await zstdDecompressAsync(compressed, { maxOutputLength });
  return decompressed.toString('utf8');
}

export function encryptArchiveSidecar(
  sidecar: ArchiveSidecarPayload,
  key: Buffer,
): { encryptedBuffer: Buffer; encryptedSha256: string } {
  const raw = Buffer.from(JSON.stringify(sidecar), 'utf8');
  const encryptedBuffer = encryptArchiveBuffer(raw, key);
  return {
    encryptedBuffer,
    encryptedSha256: computeSha256Hex(encryptedBuffer),
  };
}

export function decryptArchiveSidecar(
  encryptedBuffer: Buffer,
  keyOrKeyring: Buffer | AdmissionArchiveKeyring,
  expectedEncryptedSha256?: string | null,
): ArchiveSidecarPayload {
  const raw = decryptArchiveBuffer(
    encryptedBuffer,
    keyOrKeyring,
    expectedEncryptedSha256,
  );
  return JSON.parse(raw.toString('utf8')) as ArchiveSidecarPayload;
}

function parseSqlValuesList(valuesClause: string): string[] {
  const result: string[] = [];
  let i = 0;
  const len = valuesClause.length;

  while (i < len) {
    while (i < len && /\s/.test(valuesClause[i])) i += 1;
    if (i >= len) break;

    if (valuesClause[i] === "'") {
      i += 1;
      let buf = '';
      while (i < len) {
        if (valuesClause[i] === "'") {
          if (i + 1 < len && valuesClause[i + 1] === "'") {
            buf += "'";
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          buf += valuesClause[i];
          i += 1;
        }
      }
      // Consume optional type cast (e.g. ::jsonb)
      while (i < len && valuesClause[i] !== ',') i += 1;
      result.push(buf);
      if (i < len && valuesClause[i] === ',') i += 1;
    } else {
      let buf = '';
      while (i < len && valuesClause[i] !== ',') {
        buf += valuesClause[i];
        i += 1;
      }
      result.push(buf.trim());
      if (i < len && valuesClause[i] === ',') i += 1;
    }
  }
  return result;
}

function toIsoDatePart(raw: unknown): string | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toUpperCase() === 'NULL') return null;
    const prefix = trimmed.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(prefix) ? prefix : null;
  }
  return null;
}

function extractParenthesizedSqlClause(
  sqlText: string,
  openParenIndex: number,
): string | null {
  if (sqlText[openParenIndex] !== '(') return null;
  let depth = 0;
  let inSingleQuote = false;
  for (let i = openParenIndex; i < sqlText.length; i += 1) {
    const ch = sqlText[i];
    if (inSingleQuote) {
      if (ch === "'") {
        if (i + 1 < sqlText.length && sqlText[i + 1] === "'") {
          i += 1;
        } else {
          inSingleQuote = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return sqlText.slice(openParenIndex + 1, i);
      }
    }
  }
  return null;
}

/**
 * Extracts key column values from a deterministic `BSF` patient admission SQL snapshot
 * for cross-validation against the encrypted JSON sidecar and `patient_archive_index`.
 */
export function extractAdmissionSqlIdentity(sqlText: string): {
  patientName: string | null;
  patientId: string | null;
  admissionDate: string | null;
  dischargeDate: string | null;
  currentEpisodeId: string | null;
} | null {
  const headerMatch =
    /INSERT\s+INTO\s+"patient_admissions"\s*\(([^)]+)\)\s*VALUES\s*\(/i.exec(
      sqlText,
    );
  if (!headerMatch) {
    return null;
  }
  const valuesOpenParen = headerMatch.index + headerMatch[0].length - 1;
  const valuesClause = extractParenthesizedSqlClause(sqlText, valuesOpenParen);
  if (valuesClause === null) {
    return null;
  }
  const cols = headerMatch[1]
    .split(',')
    .map((c) => c.trim().replace(/^"|"$/g, ''));
  const vals = parseSqlValuesList(valuesClause);
  if (cols.length !== vals.length) {
    return null;
  }
  const lookup = (col: string): string | null => {
    const idx = cols.indexOf(col);
    if (idx < 0) return null;
    const v = vals[idx];
    return v === 'NULL' || v === '' ? null : v;
  };
  return {
    patientName: lookup('patient_name'),
    patientId: lookup('patient_id'),
    admissionDate: toIsoDatePart(lookup('admission_date')),
    dischargeDate: toIsoDatePart(lookup('discharge_date')),
    currentEpisodeId: lookup('current_episode_id'),
  };
}

/**
 * Cross-validates that the decrypted SQL dump, decrypted JSON sidecar, and DB
 * archive index row all represent the exact same patient, admission date,
 * discharge date, and episode snapshot (§14).
 */
export function validateArchivePairConsistency(
  sqlText: string,
  sidecar: ArchiveSidecarPayload,
  expected: {
    patientId: string;
    patientName: string;
    admissionDate: Date;
    dischargeDate: Date;
    episodeId?: string | null;
  },
): { valid: true } | { valid: false; reason: string } {
  const sqlIdentity = extractAdmissionSqlIdentity(sqlText);
  if (!sqlIdentity) {
    return {
      valid: false,
      reason:
        'Snapshot consistency check failed: decrypted SQL archive could not be parsed as a valid patient_admissions snapshot.',
    };
  }

  const expectedAdm = expected.admissionDate.toISOString().slice(0, 10);
  const expectedDis = expected.dischargeDate.toISOString().slice(0, 10);
  const p = sidecar.patient;
  const sidecarName =
    typeof p.patientName === 'string' ? p.patientName.trim() : null;
  const sidecarId = typeof p.patientId === 'string' ? p.patientId.trim() : null;
  const sidecarAdm = toIsoDatePart(p.admissionDate);
  const sidecarDis = toIsoDatePart(p.dischargeDate);
  const sidecarEpId =
    sidecar.episode?.id ??
    (typeof p.currentEpisodeId === 'string' ? p.currentEpisodeId.trim() : null);

  const normalizeName = (s: string | null) =>
    s ? s.trim().replace(/\s+/g, ' ').toLowerCase() : '';

  if (!sqlIdentity.patientId || sqlIdentity.patientId !== expected.patientId) {
    return {
      valid: false,
      reason: `Snapshot mismatch: SQL patient_id ("${sqlIdentity.patientId ?? 'missing'}") does not match archive index ("${expected.patientId}").`,
    };
  }
  if (!sidecarId || sidecarId !== expected.patientId) {
    return {
      valid: false,
      reason: `Snapshot mismatch: Sidecar patientId ("${sidecarId ?? 'missing'}") does not match archive index ("${expected.patientId}").`,
    };
  }
  if (
    normalizeName(sqlIdentity.patientName) !==
    normalizeName(expected.patientName)
  ) {
    return {
      valid: false,
      reason: `Snapshot mismatch: SQL patient_name does not match archive index for ${expected.patientId}.`,
    };
  }
  if (normalizeName(sidecarName) !== normalizeName(expected.patientName)) {
    return {
      valid: false,
      reason: `Snapshot mismatch: Sidecar patientName does not match archive index for ${expected.patientId}.`,
    };
  }
  if (sqlIdentity.admissionDate && sqlIdentity.admissionDate !== expectedAdm) {
    return {
      valid: false,
      reason: `Snapshot mismatch: SQL admission_date (${sqlIdentity.admissionDate}) does not match archive index (${expectedAdm}).`,
    };
  }
  if (sidecarAdm && sidecarAdm !== expectedAdm) {
    return {
      valid: false,
      reason: `Snapshot mismatch: Sidecar admissionDate (${sidecarAdm}) does not match archive index (${expectedAdm}).`,
    };
  }
  if (sqlIdentity.dischargeDate && sqlIdentity.dischargeDate !== expectedDis) {
    return {
      valid: false,
      reason: `Snapshot mismatch: SQL discharge_date (${sqlIdentity.dischargeDate}) does not match archive index (${expectedDis}).`,
    };
  }
  if (sidecarDis && sidecarDis !== expectedDis) {
    return {
      valid: false,
      reason: `Snapshot mismatch: Sidecar dischargeDate (${sidecarDis}) does not match archive index (${expectedDis}).`,
    };
  }
  if (
    sqlIdentity.admissionDate &&
    sidecarAdm &&
    sqlIdentity.admissionDate !== sidecarAdm
  ) {
    return {
      valid: false,
      reason: `Snapshot mismatch: SQL admission_date (${sqlIdentity.admissionDate}) differs from sidecar (${sidecarAdm}).`,
    };
  }
  if (
    sqlIdentity.dischargeDate &&
    sidecarDis &&
    sqlIdentity.dischargeDate !== sidecarDis
  ) {
    return {
      valid: false,
      reason: `Snapshot mismatch: SQL discharge_date (${sqlIdentity.dischargeDate}) differs from sidecar (${sidecarDis}).`,
    };
  }
  if (expected.episodeId) {
    if (
      sqlIdentity.currentEpisodeId &&
      sqlIdentity.currentEpisodeId !== expected.episodeId
    ) {
      return {
        valid: false,
        reason: `Snapshot mismatch: SQL current_episode_id does not match archive index episode.`,
      };
    }
    if (sidecarEpId && sidecarEpId !== expected.episodeId) {
      return {
        valid: false,
        reason: `Snapshot mismatch: Sidecar episode ID does not match archive index episode.`,
      };
    }
  }

  return { valid: true };
}
