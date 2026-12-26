import { Prisma } from '../../generated/prisma/client.js';
import {
  normalizePreviousTreatmentPeriods,
  type PreviousTreatmentPeriodView,
} from './dto/admissions.dto.js';

const ISO_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const SNAPSHOT_EXCLUDED_KEYS = new Set([
  'createdById',
  'updatedById',
  'createdAt',
  'updatedAt',
  'patientPhotoKey',
  'patientPhotoUrl',
  'previousTreatmentPeriods',
  'patientAccountId',
  'patientId',
  'currentEpisodeId',
  'needsDateReview',
  'dateReviewNote',
]);

export function toIsoDateSlice(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const prefix = trimmed.slice(0, 10);
    if (
      ISO_DATE_ONLY_REGEX.test(prefix) &&
      !Number.isNaN(Date.parse(`${prefix}T00:00:00.000Z`))
    ) {
      return prefix;
    }
  }
  return null;
}

export function parseDateOnly(value: string | null | undefined): Date | null {
  if (!value) return null;
  const slice = toIsoDateSlice(value);
  return slice ? new Date(`${slice}T00:00:00.000Z`) : null;
}

export function computeInclusiveDays(
  admissionDateIso: string,
  dischargeDateIso: string | null | undefined,
): number | null {
  if (!dischargeDateIso) return null;
  const admMs = Date.parse(`${admissionDateIso}T00:00:00.000Z`);
  const disMs = Date.parse(`${dischargeDateIso}T00:00:00.000Z`);
  if (Number.isNaN(admMs) || Number.isNaN(disMs) || disMs < admMs) return null;
  const days = Math.round((disMs - admMs) / 86_400_000) + 1;
  return days >= 1 && days <= 36500 ? days : null;
}

function asNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNullableInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value.trim());
    if (Number.isFinite(num)) return Math.trunc(num);
  }
  return null;
}

export function normalizeClinicalSnapshot(
  raw: unknown,
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (SNAPSHOT_EXCLUDED_KEYS.has(key)) continue;
    if (value instanceof Date) {
      result[key] = Number.isNaN(value.getTime())
        ? null
        : value.toISOString().slice(0, 10);
    } else if (value === undefined) {
      continue;
    } else {
      result[key] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

export interface EpisodeSummaryFields {
  totalTreatmentDays: number | null;
  reasonForDischarge: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  admissionType: string | null;
  mainAddiction: string | null;
  reasonForAdmission: string | null;
  counsellorFinalRemarks: string | null;
  doctorFinalRemarks: string | null;
  followUpAppointmentDate: Date | null;
  aftercarePlan: string | null;
  familyHandoverDetails: string | null;
  medicationRecords: string | null;
  clinicalSnapshotJson: Record<string, unknown> | null;
}

export function extractEpisodeFieldsFromPatientRecord(
  record: Record<string, unknown>,
  options?: {
    includeSnapshot?: boolean;
    overrideAdmissionDate?: string | null;
    overrideDischargeDate?: string | null;
  },
): EpisodeSummaryFields {
  const admIso = options?.overrideAdmissionDate ?? toIsoDateSlice(record.admissionDate);
  const disIso = options?.overrideDischargeDate ?? toIsoDateSlice(record.dischargeDate);
  const explicitDays = asNullableInt(record.totalTreatmentDays);
  const computedDays =
    explicitDays ?? (admIso && disIso ? computeInclusiveDays(admIso, disIso) : null);

  return {
    totalTreatmentDays: computedDays,
    reasonForDischarge: asNullableString(record.reasonForDischarge),
    assignedCounsellor: asNullableString(record.assignedCounsellor),
    assignedRoomBedNo: asNullableString(record.assignedRoomBedNo),
    admissionType: asNullableString(record.admissionType),
    mainAddiction: asNullableString(record.mainAddiction),
    reasonForAdmission: asNullableString(record.reasonForAdmission),
    counsellorFinalRemarks: asNullableString(record.counsellorFinalRemarks),
    doctorFinalRemarks: asNullableString(record.doctorFinalRemarks),
    followUpAppointmentDate: parseDateOnly(
      toIsoDateSlice(record.followUpAppointmentDate),
    ),
    aftercarePlan: asNullableString(record.aftercarePlan),
    familyHandoverDetails: asNullableString(record.familyHandoverDetails),
    medicationRecords: asNullableString(record.medicationRecords),
    clinicalSnapshotJson:
      options?.includeSnapshot === false
        ? null
        : normalizeClinicalSnapshot(record),
  };
}

/**
 * Rebuilds the `previousTreatmentPeriods` JSON array from non-current historical
 * episodes so active dossiers, `.txt`/`.docx` exports, and same-month readmission
 * cutoffs remain completely synchronized with `admission_episodes`.
 */
export function buildPreviousTreatmentPeriodsFromEpisodes(
  episodes: ReadonlyArray<{
    id: string;
    admissionDate: Date;
    dischargeDate: Date | null;
    isHistorical: boolean;
    totalTreatmentDays: number | null;
    reasonForDischarge: string | null;
  }>,
  currentEpisodeId?: string | null,
): PreviousTreatmentPeriodView[] {
  const sorted = [...episodes]
    .filter(
      (ep) =>
        ep.id !== currentEpisodeId &&
        ep.isHistorical &&
        ep.dischargeDate !== null,
    )
    .sort((a, b) => {
      const diff = a.admissionDate.getTime() - b.admissionDate.getTime();
      if (diff !== 0) return diff;
      return (a.dischargeDate?.getTime() ?? 0) - (b.dischargeDate?.getTime() ?? 0);
    });

  return sorted.map((ep) => {
    const admissionDate = ep.admissionDate.toISOString().slice(0, 10);
    const dischargeDate = ep.dischargeDate!.toISOString().slice(0, 10);
    return {
      admissionDate,
      dischargeDate,
      totalTreatmentDays:
        ep.totalTreatmentDays ?? computeInclusiveDays(admissionDate, dischargeDate),
      reasonForDischarge: ep.reasonForDischarge ?? null,
    };
  });
}

type MinimalEpisodeTx = {
  admissionEpisode: {
    findMany: Prisma.TransactionClient['admissionEpisode']['findMany'];
    create: Prisma.TransactionClient['admissionEpisode']['create'];
    update: Prisma.TransactionClient['admissionEpisode']['update'];
  };
};

/**
 * Two-phase chronological resequencing of `admission_episodes.episode_sequence`
 * for a single `patientAccountId`. Preserves every `id` UUID so all foreign keys
 * (`patient_archive_index.episode_id`, `admission_archive_operations.episode_id`,
 * `patient_admissions.current_episode_id`) remain intact.
 */
export async function resequencePatientEpisodes(
  tx: MinimalEpisodeTx,
  patientAccountId: string,
): Promise<boolean> {
  if (
    typeof tx.admissionEpisode?.findMany !== 'function' ||
    typeof tx.admissionEpisode?.update !== 'function'
  ) {
    return false;
  }

  const rows = await tx.admissionEpisode.findMany({
    where: { patientAccountId },
    select: {
      id: true,
      admissionDate: true,
      dischargeDate: true,
      episodeSequence: true,
      createdAt: true,
    },
  });

  if (rows.length <= 1) {
    if (rows.length === 1 && rows[0].episodeSequence !== 1) {
      await tx.admissionEpisode.update({
        where: { id: rows[0].id },
        data: { episodeSequence: 1 },
      });
      return true;
    }
    return false;
  }

  const sorted = [...rows].sort((a, b) => {
    const admDiff = a.admissionDate.getTime() - b.admissionDate.getTime();
    if (admDiff !== 0) return admDiff;
    const aDis = a.dischargeDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bDis = b.dischargeDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (aDis !== bDis) return aDis - bDis;
    const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
    if (createdDiff !== 0) return createdDiff;
    return a.id.localeCompare(b.id);
  });

  const needsChange = sorted.some((row, idx) => row.episodeSequence !== idx + 1);
  if (!needsChange) {
    return false;
  }

  // Phase 1: shift to negative sequence space so unique(patient_account_id, episode_sequence) never collides.
  for (let idx = 0; idx < sorted.length; idx += 1) {
    await tx.admissionEpisode.update({
      where: { id: sorted[idx].id },
      data: { episodeSequence: -(idx + 100_000) },
    });
  }

  // Phase 2: assign final chronological sequence numbers (1..N).
  for (let idx = 0; idx < sorted.length; idx += 1) {
    await tx.admissionEpisode.update({
      where: { id: sorted[idx].id },
      data: { episodeSequence: idx + 1 },
    });
  }

  return true;
}

/**
 * Idempotently expands `previousTreatmentPeriods` entries into historical
 * `admission_episodes` rows for a patient (current, archived, or readmitted),
 * preserving any richer clinical snapshot data already stored on a matching episode.
 */
export async function syncPreviousPeriodsToEpisodes(
  tx: MinimalEpisodeTx,
  input: {
    patientAccountId: string;
    patientId: string;
    patientName: string;
    previousTreatmentPeriods: unknown;
    excludeEpisodeId?: string | null;
    source?: string;
    resequence?: boolean;
  },
): Promise<{ created: number; updated: number; resequenced: boolean }> {
  if (
    typeof tx.admissionEpisode?.findMany !== 'function' ||
    typeof tx.admissionEpisode?.create !== 'function' ||
    typeof tx.admissionEpisode?.update !== 'function'
  ) {
    return { created: 0, updated: 0, resequenced: false };
  }

  const periods = normalizePreviousTreatmentPeriods(
    input.previousTreatmentPeriods,
  );
  if (periods.length === 0) {
    return { created: 0, updated: 0, resequenced: false };
  }

  const existing = await tx.admissionEpisode.findMany({
    where: { patientAccountId: input.patientAccountId },
    select: {
      id: true,
      admissionDate: true,
      dischargeDate: true,
      episodeSequence: true,
      isHistorical: true,
      totalTreatmentDays: true,
      reasonForDischarge: true,
    },
  });

  let maxSeq = existing.reduce(
    (max, ep) => (ep.episodeSequence > max ? ep.episodeSequence : max),
    0,
  );

  let created = 0;
  let updated = 0;

  for (const period of periods) {
    const admDate = parseDateOnly(period.admissionDate);
    const disDate = parseDateOnly(period.dischargeDate);
    if (!admDate || !disDate || disDate.getTime() < admDate.getTime()) {
      continue;
    }

    const totalDays =
      period.totalTreatmentDays ??
      computeInclusiveDays(period.admissionDate, period.dischargeDate);

    const matchesExcludedDates =
      Boolean(input.excludeEpisodeId) &&
      existing.some((ep) => {
        if (ep.id !== input.excludeEpisodeId) return false;
        const epAdm = ep.admissionDate.toISOString().slice(0, 10);
        const epDis = ep.dischargeDate?.toISOString().slice(0, 10) ?? null;
        return epAdm === period.admissionDate && epDis === period.dischargeDate;
      });
    if (matchesExcludedDates) {
      continue;
    }

    const matched = existing.find((ep) => {
      if (input.excludeEpisodeId && ep.id === input.excludeEpisodeId) {
        return false;
      }
      const epAdm = ep.admissionDate.toISOString().slice(0, 10);
      const epDis = ep.dischargeDate?.toISOString().slice(0, 10) ?? null;
      return epAdm === period.admissionDate && epDis === period.dischargeDate;
    });

    if (matched) {
      const nextDays = matched.totalTreatmentDays ?? totalDays;
      const nextReason =
        matched.reasonForDischarge ?? period.reasonForDischarge ?? null;
      const shouldUpdate =
        !matched.isHistorical ||
        nextDays !== matched.totalTreatmentDays ||
        nextReason !== matched.reasonForDischarge;

      if (shouldUpdate) {
        await tx.admissionEpisode.update({
          where: { id: matched.id },
          data: {
            isHistorical: true,
            isCurrentActive: false,
            totalTreatmentDays: nextDays,
            reasonForDischarge: nextReason,
          },
        });
        matched.isHistorical = true;
        matched.totalTreatmentDays = nextDays;
        matched.reasonForDischarge = nextReason;
        updated += 1;
      }
      continue;
    }

    maxSeq += 1;
    const inserted = await tx.admissionEpisode.create({
      data: {
        patientAccountId: input.patientAccountId,
        patientId: input.patientId,
        patientName: input.patientName,
        admissionDate: admDate,
        dischargeDate: disDate,
        admissionStatus: 'Discharged',
        episodeSequence: maxSeq,
        isCurrentActive: false,
        isHistorical: true,
        source: input.source ?? 'PREVIOUS_PERIOD_BACKFILL',
        totalTreatmentDays: totalDays,
        reasonForDischarge: period.reasonForDischarge ?? null,
      },
      select: {
        id: true,
        admissionDate: true,
        dischargeDate: true,
        episodeSequence: true,
        isHistorical: true,
        totalTreatmentDays: true,
        reasonForDischarge: true,
      },
    });
    existing.push(inserted);
    created += 1;
  }

  let resequenced = false;
  if (input.resequence !== false && (created > 0 || updated > 0)) {
    resequenced = await resequencePatientEpisodes(tx, input.patientAccountId);
  }

  return { created, updated, resequenced };
}

export interface EpisodeDateRange {
  id?: string;
  episodeSequence?: number;
  admissionDate: string;
  dischargeDate: string | null;
}

/**
 * Checks whether `[candidate.admissionDate, candidate.dischargeDate ?? +infinity]`
 * overlaps any existing episode range `[ep.admissionDate, ep.dischargeDate ?? +infinity]`.
 *
 * Uses inclusive overlap: a new episode must start strictly AFTER a previous
 * episode's discharge date and end strictly BEFORE a future episode's admission date.
 */
export function findOverlappingEpisode(
  candidate: { admissionDate: string; dischargeDate: string | null },
  existing: readonly EpisodeDateRange[],
  excludeId?: string | null,
): EpisodeDateRange | null {
  const candStart = candidate.admissionDate;
  const candEnd = candidate.dischargeDate ?? '9999-12-31';

  for (const ep of existing) {
    if (excludeId && ep.id === excludeId) continue;
    const epStart = ep.admissionDate;
    const epEnd = ep.dischargeDate ?? '9999-12-31';

    if (candStart <= epEnd && epStart <= candEnd) {
      return ep;
    }
  }
  return null;
}

export function formatEpisodeOverlapMessage(
  patientName: string,
  candidate: { admissionDate: string; dischargeDate: string | null },
  conflict: EpisodeDateRange,
): string {
  const candRange = `${candidate.admissionDate} → ${candidate.dischargeDate ?? 'Ongoing'}`;
  const conflictLabel =
    conflict.episodeSequence !== undefined
      ? `Episode #${conflict.episodeSequence} `
      : '';
  const conflictRange = `${conflict.admissionDate} → ${conflict.dischargeDate ?? 'Ongoing'}`;
  return `Episode dates (${candRange}) for "${patientName}" overlap with existing ${conflictLabel}(${conflictRange}). Each episode must start after the previous episode has ended and end before any future episode begins.`;
}

export function serializeEpisodeForArchive(ep: {
  id: string;
  patientAccountId: string;
  patientId: string;
  patientName: string;
  admissionDate: Date | string;
  dischargeDate: Date | string | null;
  admissionStatus: string;
  episodeSequence: number;
  isCurrentActive: boolean;
  isHistorical: boolean;
  source: string;
  totalTreatmentDays: number | null;
  reasonForDischarge: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  admissionType: string | null;
  mainAddiction: string | null;
  reasonForAdmission: string | null;
  counsellorFinalRemarks: string | null;
  doctorFinalRemarks: string | null;
  followUpAppointmentDate: Date | string | null;
  aftercarePlan: string | null;
  familyHandoverDetails: string | null;
  medicationRecords: string | null;
  clinicalSnapshotJson: unknown;
}): Record<string, unknown> {
  return {
    id: ep.id,
    patientAccountId: ep.patientAccountId,
    patientId: ep.patientId,
    patientName: ep.patientName,
    admissionDate: toIsoDateSlice(ep.admissionDate),
    dischargeDate: toIsoDateSlice(ep.dischargeDate),
    admissionStatus: ep.admissionStatus,
    episodeSequence: ep.episodeSequence,
    isCurrentActive: ep.isCurrentActive,
    isHistorical: ep.isHistorical,
    source: ep.source,
    totalTreatmentDays: ep.totalTreatmentDays,
    reasonForDischarge: ep.reasonForDischarge,
    assignedCounsellor: ep.assignedCounsellor,
    assignedRoomBedNo: ep.assignedRoomBedNo,
    admissionType: ep.admissionType,
    mainAddiction: ep.mainAddiction,
    reasonForAdmission: ep.reasonForAdmission,
    counsellorFinalRemarks: ep.counsellorFinalRemarks,
    doctorFinalRemarks: ep.doctorFinalRemarks,
    followUpAppointmentDate: toIsoDateSlice(ep.followUpAppointmentDate),
    aftercarePlan: ep.aftercarePlan,
    familyHandoverDetails: ep.familyHandoverDetails,
    medicationRecords: ep.medicationRecords,
    clinicalSnapshotJson: normalizeClinicalSnapshot(ep.clinicalSnapshotJson),
  };
}

const SNAPSHOT_SYNC_STRING_FIELDS = [
  'fatherName',
  'gender',
  'patientMobileNumber',
  'fullAddress',
  'occupation',
  'maritalStatus',
  'guardianName',
  'guardianPhoneNumber',
  'guardianEmail',
  'admissionTime',
  'referredBy',
  'durationOfAddiction',
  'previousRehabHistory',
  'alcoholConsumptionHistory',
  'drugConsumptionHistory',
  'substanceType',
  'dailyConsumptionQuantity',
  'consumptionFrequency',
  'withdrawalSymptoms',
  'previousRelapseHistory',
  'familyAddictionHistory',
  'previousMedicalIllness',
  'currentMedicalProblems',
  'previousSurgery',
  'currentMedications',
  'allergies',
  'psychiatricHistory',
  'sleepPattern',
  'appetite',
  'mentalHealthAssessment',
  'doctorObservations',
  'emergencyMedicalNotes',
  'individualCounsellingSessions',
  'familyCounsellingSessions',
  'psychiatristConsultation',
  'generalPhysicianConsultation',
  'dailyProgressReport',
  'behaviouralObservations',
  'treatmentPlan',
  'recoveryProgress',
] as const;

const SNAPSHOT_SYNC_INT_FIELDS = ['age', 'ageAtFirstUse'] as const;

const SNAPSHOT_SYNC_DATE_FIELDS = [
  'dateOfBirth',
  'lastConsumptionDate',
  'initialAssessmentDate',
] as const;

/**
 * Extracts typed `patient_admissions` update fields from a current episode's
 * `clinicalSnapshotJson` for sections #01–#05 (excluding identity keys, photo
 * keys, guardian verification flags, and `previousTreatmentPeriods`).
 * Only includes keys actually present on `snapshot` so omitted keys are not cleared.
 */
export function extractPatientAdmissionPatchFromSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!snapshot) return {};
  const patch: Record<string, unknown> = {};

  for (const key of SNAPSHOT_SYNC_STRING_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(snapshot, key)) continue;
    const raw = snapshot[key];
    patch[key] = raw === null || raw === undefined ? null : asNullableString(String(raw));
  }

  for (const key of SNAPSHOT_SYNC_INT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(snapshot, key)) continue;
    const raw = snapshot[key];
    if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
      patch[key] = null;
    } else {
      const parsed = asNullableInt(raw);
      if (parsed !== null) {
        patch[key] = parsed;
      }
    }
  }

  for (const key of SNAPSHOT_SYNC_DATE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(snapshot, key)) continue;
    const raw = snapshot[key];
    if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
      patch[key] = null;
    } else {
      patch[key] = parseDateOnly(toIsoDateSlice(raw));
    }
  }

  return patch;
}

export interface EpisodeDateRangeRef {
  id: string;
  admissionDate: Date | string;
  dischargeDate: Date | string | null;
  episodeSequence: number;
}

export function toIstDateSlice(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return typeof value === 'string' ? value.slice(0, 10) : '';
  }
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function getTodayIstDateSlice(referenceDate: Date = new Date()): string {
  return toIstDateSlice(referenceDate);
}

/**
 * Resolves which admission episode a financial transaction belongs to:
 *   - Closed / discharged episode (`dischargeDate !== null`):
 *       valid iff `admissionDate <= txDayIst <= dischargeDate` (inclusive).
 *   - Ongoing / active episode (`dischargeDate === null`):
 *       valid iff `admissionDate <= txDayIst <= todayIst` when `enforceTodayCap`
 *       is enabled (default `true` for transaction create/update), or
 *       `admissionDate <= txDayIst` when validating/relinking existing DB rows.
 *   - Returns `null` when the transaction date does not fall within any valid
 *     episode range (pre-admission, inter-episode, post-discharge, or future date).
 */
export function resolveEpisodeIdForTransactionDate(
  transactionDate: Date | string,
  episodes: readonly EpisodeDateRangeRef[],
  options?: {
    enforceTodayCap?: boolean;
    referenceDate?: Date;
  },
): string | null {
  if (episodes.length === 0) return null;
  const txDay = toIstDateSlice(transactionDate);
  if (!txDay) return null;

  const enforceTodayCap = options?.enforceTodayCap ?? true;
  const todayIst = enforceTodayCap
    ? getTodayIstDateSlice(options?.referenceDate)
    : null;

  const normalized = episodes
    .map((ep) => ({
      id: ep.id,
      adm: toIsoDateSlice(ep.admissionDate) ?? '',
      dis: ep.dischargeDate ? toIsoDateSlice(ep.dischargeDate) : null,
      seq: ep.episodeSequence,
    }))
    .filter((ep) => ep.adm.length === 10);

  if (normalized.length === 0) return null;

  // Exact stay window match (prefer newest episodeSequence on overlap)
  const stayMatches = normalized
    .filter((ep) => {
      if (txDay < ep.adm) return false;
      if (ep.dis !== null) return txDay <= ep.dis;
      return todayIst === null || txDay <= todayIst;
    })
    .sort((a, b) => b.seq - a.seq || b.adm.localeCompare(a.adm));
  if (stayMatches.length > 0) {
    return stayMatches[0].id;
  }

  return null;
}

export function formatEpisodeRangesSummary(
  episodes: readonly EpisodeDateRangeRef[],
  options?: { todayIst?: string },
): string {
  const sorted = [...episodes]
    .map((ep) => ({
      adm: toIsoDateSlice(ep.admissionDate) ?? '',
      dis: ep.dischargeDate ? toIsoDateSlice(ep.dischargeDate) : null,
      seq: ep.episodeSequence,
    }))
    .filter((ep) => ep.adm.length === 10)
    .sort((a, b) => a.adm.localeCompare(b.adm) || a.seq - b.seq);

  if (sorted.length === 0) {
    return 'none';
  }

  return sorted
    .map((ep) => {
      const endLabel =
        ep.dis !== null
          ? ep.dis
          : options?.todayIst
            ? `ongoing (up to ${options.todayIst})`
            : 'ongoing';
      return `Episode #${ep.seq}: ${ep.adm} to ${endLabel}`;
    })
    .join('; ');
}

export function describeTransactionDateRejection(
  transactionDate: Date | string,
  episodes: readonly EpisodeDateRangeRef[],
  referenceDate: Date = new Date(),
): string {
  const txDay = toIstDateSlice(transactionDate);
  const todayIst = getTodayIstDateSlice(referenceDate);
  if (episodes.length === 0) {
    return `Transaction date ${txDay} cannot be recorded because this patient has no admission episodes.`;
  }

  const hasOngoingEpisode = episodes.some((ep) => ep.dischargeDate === null);
  const rangesText = formatEpisodeRangesSummary(episodes, {
    todayIst: hasOngoingEpisode ? todayIst : undefined,
  });

  if (hasOngoingEpisode && txDay > todayIst) {
    return `Transaction date ${txDay} is in the future (after today ${todayIst} IST). For active patients, transactions must be on or after the admission date and no later than today (${todayIst} IST). Valid range(s): ${rangesText}.`;
  }

  return `Transaction date ${txDay} is outside all valid admission episode date ranges for this patient. Transactions must fall within a discharged episode's [admission date, discharge date] or an active episode's [admission date, ${todayIst} IST]. Valid range(s): ${rangesText}.`;
}

/**
 * Returns existing transactions that previously belonged to an episode window
 * (either via `episodeId` or matching `previousEpisodes` dates) but would fall
 * outside every episode window under `nextEpisodes`.
 *
 * Pre-existing legacy rows that were already outside all episodes before the
 * change are intentionally ignored so unrelated edits remain possible.
 */
export function findTransactionsOrphanedByEpisodeChange(
  transactions: ReadonlyArray<{
    id: string;
    transactionDate: Date | string;
    episodeId: string | null;
  }>,
  previousEpisodes: readonly EpisodeDateRangeRef[],
  nextEpisodes: readonly EpisodeDateRangeRef[],
): Array<{ id: string; txDayIst: string }> {
  const orphaned: Array<{ id: string; txDayIst: string }> = [];
  for (const row of transactions) {
    const matchedBefore =
      row.episodeId !== null &&
      resolveEpisodeIdForTransactionDate(row.transactionDate, previousEpisodes, {
        enforceTodayCap: false,
      }) !== null;
    if (!matchedBefore) {
      continue;
    }
    const matchedAfter = resolveEpisodeIdForTransactionDate(
      row.transactionDate,
      nextEpisodes,
      { enforceTodayCap: false },
    );
    if (!matchedAfter) {
      orphaned.push({
        id: row.id,
        txDayIst: toIstDateSlice(row.transactionDate),
      });
    }
  }
  return orphaned;
}

/**
 * Links unassigned (`episodeId === null`) or mislinked transactions for a
 * patient ONLY when their IST calendar date falls strictly inside a matching
 * episode's window (`[admissionDate, dischargeDate]` for discharged, or
 * `>= admissionDate` for ongoing).
 *
 * Pre-existing out-of-range DB rows are preserved untouched (never cleared or
 * reassigned to an unrelated upcoming episode).
 */
export async function relinkPatientTransactionsToEpisodes(
  tx: {
    admissionEpisode?: {
      findMany?: (args: {
        where: { patientAccountId: string };
        select: {
          id: true;
          admissionDate: true;
          dischargeDate: true;
          episodeSequence: true;
        };
        orderBy: Array<{
          admissionDate?: 'asc' | 'desc';
          episodeSequence?: 'asc' | 'desc';
        }>;
      }) => Promise<EpisodeDateRangeRef[]>;
    };
    patientFinancialTransaction?: {
      findMany?: (args: {
        where: { patientAccountId: string };
        select: {
          id: true;
          transactionDate: true;
          episodeId: true;
        };
      }) => Promise<
        Array<{ id: string; transactionDate: Date; episodeId: string | null }>
      >;
      update?: (args: {
        where: { id: string };
        data: { episodeId: string | null };
      }) => Promise<unknown>;
    };
  },
  patientAccountId: string,
): Promise<number> {
  if (
    typeof tx.admissionEpisode?.findMany !== 'function' ||
    typeof tx.patientFinancialTransaction?.findMany !== 'function' ||
    typeof tx.patientFinancialTransaction?.update !== 'function'
  ) {
    return 0;
  }

  const [episodes, transactions] = await Promise.all([
    tx.admissionEpisode.findMany({
      where: { patientAccountId },
      select: {
        id: true,
        admissionDate: true,
        dischargeDate: true,
        episodeSequence: true,
      },
      orderBy: [{ admissionDate: 'asc' }, { episodeSequence: 'asc' }],
    }),
    tx.patientFinancialTransaction.findMany({
      where: { patientAccountId },
      select: {
        id: true,
        transactionDate: true,
        episodeId: true,
      },
    }),
  ]);

  if (transactions.length === 0) return 0;

  const episodeMap = new Map(
    episodes.map((ep) => [
      ep.id,
      {
        adm: toIsoDateSlice(ep.admissionDate) ?? '',
        dis: ep.dischargeDate ? toIsoDateSlice(ep.dischargeDate) : null,
      },
    ]),
  );

  let updatedCount = 0;
  for (const row of transactions) {
    const txDay = toIstDateSlice(row.transactionDate);
    // Leave transactions strictly inside their currently assigned episode untouched
    if (row.episodeId && episodeMap.has(row.episodeId)) {
      const cur = episodeMap.get(row.episodeId)!;
      if (cur.adm <= txDay && (cur.dis === null || txDay <= cur.dis)) {
        continue;
      }
    }

    const nextEpisodeId = resolveEpisodeIdForTransactionDate(
      row.transactionDate,
      episodes,
      { enforceTodayCap: false },
    );
    // Only link when strictly inside a valid episode window; never clear legacy rows
    if (nextEpisodeId && nextEpisodeId !== row.episodeId) {
      await tx.patientFinancialTransaction.update({
        where: { id: row.id },
        data: { episodeId: nextEpisodeId },
      });
      updatedCount += 1;
    }
  }

  return updatedCount;
}

/**
 * Strips episode-specific clinical/admission/discharge fields from a previous
 * archived patient snapshot so promoting an earlier episode never inherits
 * stale details from a deleted newer episode.
 */
export function stripEpisodeSpecificSnapshotFields(
  snapshot: Record<string, unknown>,
): Record<string, unknown> {
  const EPISODE_KEYS = [
    'admissionDate',
    'admissionTime',
    'referredBy',
    'admissionType',
    'admissionStatus',
    'mainAddiction',
    'reasonForAdmission',
    'assignedCounsellor',
    'assignedRoomBedNo',
    'initialAssessmentDate',
    'individualCounsellingSessions',
    'familyCounsellingSessions',
    'psychiatristConsultation',
    'generalPhysicianConsultation',
    'dailyProgressReport',
    'behaviouralObservations',
    'treatmentPlan',
    'medicationRecords',
    'recoveryProgress',
    'dischargeDate',
    'totalTreatmentDays',
    'reasonForDischarge',
    'counsellorFinalRemarks',
    'doctorFinalRemarks',
    'followUpAppointmentDate',
    'aftercarePlan',
    'familyHandoverDetails',
    'doctorObservations',
    'emergencyMedicalNotes',
    'mentalHealthAssessment',
    'currentEpisodeId',
  ];
  const copy: Record<string, unknown> = { ...snapshot };
  for (const key of EPISODE_KEYS) {
    delete copy[key];
  }
  return copy;
}
