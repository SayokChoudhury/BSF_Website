import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import {
  constants as zlibConstants,
  zstdCompressSync,
  zstdDecompressSync,
} from 'node:zlib';

export const ARCHIVE_MAGIC_HEADER = Buffer.from('BSFARC01', 'ascii');
export const ARCHIVE_ENCRYPTION_KEY_ID = 'BSFARC01';
export const ARCHIVE_FORMAT_VERSION = 'v1';
export const ARCHIVE_IV_BYTES = 12;
export const ARCHIVE_AUTH_TAG_BYTES = 16;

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

export function encryptArchiveBuffer(plaintext: Buffer, key: Buffer): Buffer {
  assertAes256Key(key);
  const iv = randomBytes(ARCHIVE_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([ARCHIVE_MAGIC_HEADER, iv, encrypted, authTag]);
}

export function decryptArchiveBuffer(
  payload: Buffer,
  key: Buffer,
  expectedEncryptedSha256?: string | null,
): Buffer {
  assertAes256Key(key);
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
  if (!header.equals(ARCHIVE_MAGIC_HEADER)) {
    throw new Error(
      'Invalid admission archive header (expected BSFARC01 AES-GCM format).',
    );
  }
  const ivStart = ARCHIVE_MAGIC_HEADER.length;
  const ciphertextStart = ivStart + ARCHIVE_IV_BYTES;
  const tagStart = payload.byteLength - ARCHIVE_AUTH_TAG_BYTES;

  const iv = payload.subarray(ivStart, ciphertextStart);
  const ciphertext = payload.subarray(ciphertextStart, tagStart);
  const authTag = payload.subarray(tagStart);

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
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
  key: Buffer,
  expectedEncryptedSha256?: string | null,
): string {
  const compressed = decryptArchiveBuffer(
    encryptedBuffer,
    key,
    expectedEncryptedSha256,
  );
  const decompressed = zstdDecompressSync(compressed);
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
  key: Buffer,
  expectedEncryptedSha256?: string | null,
): ArchiveSidecarPayload {
  const raw = decryptArchiveBuffer(
    encryptedBuffer,
    key,
    expectedEncryptedSha256,
  );
  return JSON.parse(raw.toString('utf8')) as ArchiveSidecarPayload;
}
