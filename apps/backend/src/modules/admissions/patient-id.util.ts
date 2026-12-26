import { createHash } from 'node:crypto';

const AUTO_PATIENT_ID_REGEX = /^BSF-PAT-(\d{4})-(\d+)$/i;

/**
 * Computes the deterministic zero-PII SHA-256 hex digest of a normalized
 * (`LOWER(TRIM(patientId))`) Patient ID, matching the PostgreSQL expression:
 * `encode(sha256(convert_to(LOWER(TRIM(patient_id)), 'UTF8')), 'hex')`.
 */
export function hashPatientId(patientId: string): string {
  return createHash('sha256')
    .update(patientId.trim().toLowerCase(), 'utf8')
    .digest('hex');
}

/**
 * Extracts `{ year, seq }` when a Patient ID matches `BSF-PAT-YYYY-NNNN`
 * (case-insensitive). Returns `null` for custom non-standard IDs.
 */
export function parsePatientIdYearSeq(
  patientId: string,
): { year: number; seq: number } | null {
  const match = patientId.trim().match(AUTO_PATIENT_ID_REGEX);
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const seq = Number.parseInt(match[2], 10);
  if (!Number.isFinite(year) || year < 1900 || year > 9999) return null;
  if (!Number.isFinite(seq) || seq <= 0) return null;
  return { year, seq };
}

export function formatPatientId(year: number, sequenceNumber: number): string {
  return `BSF-PAT-${year}-${String(sequenceNumber).padStart(4, '0')}`;
}

/**
 * Returns the smallest positive sequence number (>= 1) not present in
 * `takenSeqs`, skipping `skipOffset` free slots (used on uniqueness retries).
 * Keeps auto-generated Patient IDs compact and sequential even when high
 * manual or retired IDs (e.g. `BSF-PAT-2026-9901`) exist for the same year.
 */
export function pickNextAvailablePatientSequence(
  takenSeqs: ReadonlySet<number>,
  skipOffset = 0,
): number {
  let remainingToSkip = Math.max(0, Math.floor(skipOffset));
  let candidate = 1;
  while (true) {
    if (!takenSeqs.has(candidate)) {
      if (remainingToSkip === 0) {
        return candidate;
      }
      remainingToSkip -= 1;
    }
    candidate += 1;
  }
}
