import { randomUUID } from 'node:crypto';
import {
  JobQueueStatus,
  Prisma,
  type PrismaClient,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
  StatementPeriodType,
  TriggerSource,
} from '../../generated/prisma/client.js';
import {
  serializeStatementSnapshotJson,
} from '../../workers/statement-snapshot-json.util.js';
import {
  type CalculatedStatementSnapshot,
  calculatePatientStatementSnapshot,
  computePriorEpisodeCarryOverPaise,
  paiseToInrDecimalString,
  type StatementEpisodeMetadataSnapshot,
  type StatementLedgerEntryInput,
} from './financial-statement-calculator.util.js';
import {
  formatIstDateMedium,
  formatIstYyyyMmDd,
  getCalendarMonthPeriod,
  getPreviousCalendarMonthPeriod,
  parseIstDateBoundary,
  resolveStatementPeriod,
  type ResolvedStatementPeriod,
  type StatementPeriodPreset,
} from './statement-period.util.js';
import { toIstDateSlice } from '../admissions/admission-episodes.util.js';
import { normalizePreviousTreatmentPeriods } from '../admissions/dto/admissions.dto.js';

export interface StatementEpisodeRef {
  id: string;
  episodeSequence: number;
  admissionDate: Date;
  dischargeDate: Date | null;
}

export function toStatementEpisodeSnapshot(
  ep: StatementEpisodeRef,
): StatementEpisodeMetadataSnapshot {
  return {
    id: ep.id,
    episodeSequence: ep.episodeSequence,
    admissionDateIso: ep.admissionDate.toISOString().slice(0, 10),
    dischargeDateIso: ep.dischargeDate
      ? ep.dischargeDate.toISOString().slice(0, 10)
      : null,
  };
}

/**
 * Loads chronological episodes for a patient (gracefully returns [] on
 * lightweight unit test mocks that do not stub `admissionEpisode.findMany`).
 */
export async function loadPatientEpisodesForStatements(
  prisma: PrismaClient,
  patient: { patientAccountId?: string | null; patientId: string },
): Promise<StatementEpisodeRef[]> {
  if (typeof prisma.admissionEpisode?.findMany !== 'function') {
    return [];
  }
  const where = patient.patientAccountId
    ? { patientAccountId: patient.patientAccountId }
    : { patientId: patient.patientId };
  return prisma.admissionEpisode.findMany({
    where,
    select: {
      id: true,
      episodeSequence: true,
      admissionDate: true,
      dischargeDate: true,
    },
    orderBy: [{ admissionDate: 'asc' }, { episodeSequence: 'asc' }],
  });
}

/**
 * Partitions all patient transactions strictly relative to `targetEpisode`.
 * - Only `targetEpisode`'s own transactions appear in `episodeTransactions`
 *   (no prior-episode pending OR completed transactions leak in).
 * - Earlier episodes' transactions go into `priorEpisodeTransactions` solely
 *   so `computePriorEpisodeCarryOverPaise()` can carry over any unused net credit
 *   or pending due as a summary cell.
 */
export function partitionTransactionsForEpisode<
  T extends StatementLedgerEntryInput & { episodeId?: string | null },
>(
  allTransactions: readonly T[],
  targetEpisode: StatementEpisodeRef,
  allEpisodes: readonly StatementEpisodeRef[],
): {
  episodeTransactions: T[];
  priorEpisodeTransactions: T[];
} {
  const episodeById = new Map(allEpisodes.map((ep) => [ep.id, ep]));
  const targetAdm = targetEpisode.admissionDate.toISOString().slice(0, 10);
  const targetDis = targetEpisode.dischargeDate
    ? targetEpisode.dischargeDate.toISOString().slice(0, 10)
    : '9999-12-31';

  const episodeTransactions: T[] = [];
  const priorEpisodeTransactions: T[] = [];

  for (const tx of allTransactions) {
    if (tx.episodeId) {
      if (tx.episodeId === targetEpisode.id) {
        episodeTransactions.push(tx);
        continue;
      }
      const other = episodeById.get(tx.episodeId);
      if (
        other &&
        (other.episodeSequence < targetEpisode.episodeSequence ||
          other.admissionDate.getTime() < targetEpisode.admissionDate.getTime())
      ) {
        priorEpisodeTransactions.push(tx);
      }
      continue;
    }

    // Legacy row with episodeId = null -> classify by IST calendar date
    const txDay = toIstDateSlice(tx.transactionDate);
    if (txDay >= targetAdm && txDay <= targetDis) {
      episodeTransactions.push(tx);
    } else if (txDay < targetAdm) {
      priorEpisodeTransactions.push(tx);
    }
  }

  return { episodeTransactions, priorEpisodeTransactions };
}

/**
 * Clamps a statement period strictly inside `episode`'s `[admissionDate, dischargeDate]` window.
 */
export function clampPeriodToEpisode(
  period: ResolvedStatementPeriod,
  episode: StatementEpisodeRef,
): ResolvedStatementPeriod {
  const epAdmIso = episode.admissionDate.toISOString().slice(0, 10);
  const epStart = parseIstDateBoundary(epAdmIso, false);
  const epEnd = episode.dischargeDate
    ? parseIstDateBoundary(episode.dischargeDate.toISOString().slice(0, 10), true)
    : null;

  const clampedStart =
    period.periodStart.getTime() < epStart.getTime()
      ? epStart
      : period.periodStart;
  const clampedEnd =
    epEnd && period.periodEnd.getTime() > epEnd.getTime()
      ? epEnd
      : period.periodEnd;

  return {
    ...period,
    periodStart: clampedStart,
    periodEnd: clampedEnd,
    periodLabel: `${formatIstDateMedium(clampedStart)} – ${formatIstDateMedium(clampedEnd)}`,
  };
}

/**
 * Returns every episode intersecting `[period.periodStart, period.periodEnd]`
 * that has at least 1 transaction in its clamped date window.
 */
export function findEpisodesWithTransactionsInPeriod<
  T extends StatementLedgerEntryInput & { episodeId?: string | null },
>(
  allTransactions: readonly T[],
  allEpisodes: readonly StatementEpisodeRef[],
  period: ResolvedStatementPeriod,
): Array<{
  episode: StatementEpisodeRef;
  clampedPeriod: ResolvedStatementPeriod;
  episodeTransactions: T[];
  priorEpisodeTransactions: T[];
  priorEpisodeAdvancePaise: bigint;
  priorEpisodeDuePaise: bigint;
}> {
  const periodStartDay = formatIstYyyyMmDd(period.periodStart);
  const periodEndDay = formatIstYyyyMmDd(period.periodEnd);
  const sorted = [...allEpisodes].sort(
    (a, b) =>
      a.admissionDate.getTime() - b.admissionDate.getTime() ||
      a.episodeSequence - b.episodeSequence,
  );

  const slices: Array<{
    episode: StatementEpisodeRef;
    clampedPeriod: ResolvedStatementPeriod;
    episodeTransactions: T[];
    priorEpisodeTransactions: T[];
    priorEpisodeAdvancePaise: bigint;
    priorEpisodeDuePaise: bigint;
  }> = [];

  for (const ep of sorted) {
    const epAdm = ep.admissionDate.toISOString().slice(0, 10);
    const epDis = ep.dischargeDate
      ? ep.dischargeDate.toISOString().slice(0, 10)
      : '9999-12-31';
    if (!(epAdm <= periodEndDay && periodStartDay <= epDis)) {
      continue;
    }

    const clampedPeriod = clampPeriodToEpisode(period, ep);
    if (clampedPeriod.periodStart.getTime() > clampedPeriod.periodEnd.getTime()) {
      continue;
    }

    const { episodeTransactions, priorEpisodeTransactions } =
      partitionTransactionsForEpisode(allTransactions, ep, sorted);
    const hasTxInClampedRange = episodeTransactions.some(
      (tx) =>
        tx.transactionDate >= clampedPeriod.periodStart &&
        tx.transactionDate <= clampedPeriod.periodEnd,
    );
    if (!hasTxInClampedRange) {
      continue;
    }

    const carry = computePriorEpisodeCarryOverPaise(priorEpisodeTransactions);
    slices.push({
      episode: ep,
      clampedPeriod,
      episodeTransactions,
      priorEpisodeTransactions,
      priorEpisodeAdvancePaise: carry.priorEpisodeAdvancePaise,
      priorEpisodeDuePaise: carry.priorEpisodeDuePaise,
    });
  }

  return slices;
}

export interface MonthlyBatchEnsureResult {
  batchId: string;
  billingYearMonth: string;
  created: boolean;
  totalQueuedJobs: number;
  newlyQueuedJobs: number;
  reissuedExistingStatements?: number;
  status: StatementBatchStatus;
  diagnostics?: {
    verifiedPatientsInDb: number;
    eligibleInPeriod: number;
    skippedPostPeriodAdmission: number;
    skippedAlreadyStatemented: number;
    skippedIneligibleCohort: number;
    skippedNoTransactions?: number;
    reissuedExistingStatements: number;
  };
}

export interface SingleStatementQueueResult {
  batchId: string;
  statementId: string;
  statementVersionId: string;
  jobId: string;
  statementNumber: string;
  versionNumber?: number;
  reusedExistingStatement?: boolean;
  episodeId?: string | null;
  episodeSequence?: number | null;
  created: boolean;
  alreadyPending?: boolean;
  splitCount?: number;
  statements?: SingleStatementQueueResult[];
}

const STATEMENT_PERIOD_TYPE_MAP: Record<StatementPeriodPreset, StatementPeriodType> = {
  previous_month: StatementPeriodType.MONTHLY,
  current_month: StatementPeriodType.CUSTOM,
  custom: StatementPeriodType.CUSTOM,
  overall: StatementPeriodType.OVERALL,
  discharge_final: StatementPeriodType.DISCHARGE_FINAL,
};

interface ExistingSingleStatementRow {
  id: string;
  statementNumber: string;
  currentVersion: number;
  episodeId: string | null;
  versions: Array<{
    id: string;
    versionNumber: number;
    artifactStatus: StatementArtifactStatus;
  }>;
  invoiceJobs: Array<{
    id: string;
    batchId: string;
    statementVersionId: string;
  }>;
}

const IN_FLIGHT_ARTIFACT_STATUSES: StatementArtifactStatus[] = [
  StatementArtifactStatus.PENDING,
  StatementArtifactStatus.GENERATING,
  StatementArtifactStatus.UPLOADING,
];

const IN_FLIGHT_JOB_STATUSES: JobQueueStatus[] = [
  JobQueueStatus.PENDING,
  JobQueueStatus.PROCESSING,
  JobQueueStatus.RETRY,
];

async function findExistingSinglePatientStatement(
  prisma: PrismaClient,
  input: {
    patientName: string;
    periodType: StatementPeriodType;
    billingYearMonth: string | null;
    periodStart: Date;
    periodEnd: Date;
    episodeId: string | null;
  },
): Promise<ExistingSingleStatementRow | null> {
  if (typeof prisma.patientStatement?.findFirst !== 'function') {
    return null;
  }

  const where: Prisma.PatientStatementWhereInput =
    input.periodType === StatementPeriodType.MONTHLY
      ? {
          patientName: input.patientName,
          isFinalSettlement: false,
          periodType: StatementPeriodType.MONTHLY,
          billingYearMonth: input.billingYearMonth,
          episodeId: input.episodeId,
        }
      : {
          patientName: input.patientName,
          isFinalSettlement: false,
          periodType: input.periodType,
          episodeId: input.episodeId,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
        };

  return prisma.patientStatement.findFirst({
    where,
    select: {
      id: true,
      statementNumber: true,
      currentVersion: true,
      episodeId: true,
      versions: {
        orderBy: { versionNumber: 'desc' },
        take: 1,
        select: {
          id: true,
          versionNumber: true,
          artifactStatus: true,
        },
      },
      invoiceJobs: {
        where: { status: { in: IN_FLIGHT_JOB_STATUSES } },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: {
          id: true,
          batchId: true,
          statementVersionId: true,
        },
      },
    },
    orderBy: [
      { currentVersion: 'desc' },
      { updatedAt: 'desc' },
      { createdAt: 'desc' },
    ],
  });
}

async function queueNextVersionOnExistingStatement(
  prisma: PrismaClient,
  input: {
    existing: ExistingSingleStatementRow;
    patient: {
      patientName: string;
      patientId: string;
      admissionDate: Date;
      admissionStatus: string;
      assignedRoomBedNo: string | null;
      dischargeDate: Date | null;
      lastSettledCutoffAt: Date | null;
    };
    periodType: StatementPeriodType;
    period: ResolvedStatementPeriod;
    episode: StatementEpisodeRef | null;
    transactions: readonly StatementLedgerEntryInput[];
    priorEpisodeAdvancePaise: bigint;
    priorEpisodeDuePaise: bigint;
    triggerSource: TriggerSource;
    triggeredById: string | null;
    now: Date;
  },
): Promise<SingleStatementQueueResult> {
  const epKeySuffix = input.episode
    ? `:EP${String(input.episode.episodeSequence)}`
    : '';

  return prisma.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM patient_statements WHERE id = ${input.existing.id}::uuid FOR UPDATE`;
    }

    const currentStatement =
      typeof tx.patientStatement?.findUnique === 'function'
        ? ((await tx.patientStatement.findUnique({
            where: { id: input.existing.id },
            select: {
              id: true,
              statementNumber: true,
              currentVersion: true,
              episodeId: true,
            },
          })) ?? input.existing)
        : input.existing;

    const activeJob =
      typeof tx.invoiceJob?.findFirst === 'function'
        ? await tx.invoiceJob.findFirst({
            where: {
              statementId: currentStatement.id,
              OR: [
                { status: { in: IN_FLIGHT_JOB_STATUSES } },
                {
                  statementVersion: {
                    artifactStatus: { in: IN_FLIGHT_ARTIFACT_STATUSES },
                  },
                },
              ],
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, batchId: true, statementVersionId: true },
          })
        : (input.existing.invoiceJobs[0] ?? null);

    if (activeJob) {
      return {
        batchId: activeJob.batchId,
        statementId: currentStatement.id,
        statementVersionId: activeJob.statementVersionId,
        jobId: activeJob.id,
        statementNumber: currentStatement.statementNumber,
        episodeId: input.episode?.id ?? null,
        episodeSequence: input.episode?.episodeSequence ?? null,
        created: false,
        alreadyPending: true,
        splitCount: 1,
      };
    }

    const latestVersion =
      typeof tx.patientStatementVersion?.findFirst === 'function'
        ? await tx.patientStatementVersion.findFirst({
            where: { statementId: currentStatement.id },
            orderBy: { versionNumber: 'desc' },
            select: { id: true, versionNumber: true, artifactStatus: true },
          })
        : (input.existing.versions[0] ?? null);

    if (
      latestVersion &&
      IN_FLIGHT_ARTIFACT_STATUSES.includes(latestVersion.artifactStatus)
    ) {
      return {
        batchId: '',
        statementId: currentStatement.id,
        statementVersionId: latestVersion.id,
        jobId: '',
        statementNumber: currentStatement.statementNumber,
        episodeId: input.episode?.id ?? null,
        episodeSequence: input.episode?.episodeSequence ?? null,
        created: false,
        alreadyPending: true,
        splitCount: 1,
      };
    }

    const nextVersionNumber =
      Math.max(
        latestVersion?.versionNumber ?? 0,
        currentStatement.currentVersion ?? 0,
        1,
      ) + 1;

    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: currentStatement.statementNumber,
      versionNumber: nextVersionNumber,
      generatedAt: input.now,
      isFinalSettlement: false,
      episode: input.episode ? toStatementEpisodeSnapshot(input.episode) : null,
      priorEpisodeAdvancePaise: input.priorEpisodeAdvancePaise,
      priorEpisodeDuePaise: input.priorEpisodeDuePaise,
      patient: input.patient,
      period: input.period,
      transactions: input.transactions,
    });

    const batch = await tx.invoiceBatch.create({
      data: {
        idempotencyKey: `INDIVIDUAL:${input.patient.patientId}${epKeySuffix}:v${String(nextVersionNumber)}:${randomUUID()}`,
        batchType: StatementBatchType.INDIVIDUAL_MANUAL,
        billingYearMonth: input.period.billingYearMonth,
        periodStart: input.period.periodStart,
        periodEnd: input.period.periodEnd,
        triggerSource: input.triggerSource,
        triggeredById: input.triggeredById,
        status: StatementBatchStatus.PENDING,
        totalPatients: 1,
      },
    });

    const version = await tx.patientStatementVersion.create({
      data: {
        statementId: currentStatement.id,
        versionNumber: nextVersionNumber,
        regenerationReason: `Queued again for ${input.period.periodLabel}`,
        triggerSource: input.triggerSource,
        generatedById: input.triggeredById,
        ...buildStatementVersionDecimalFields(snapshot),
      },
    });

    await tx.patientStatement.update({
      where: { id: currentStatement.id },
      data: {
        currentVersion: nextVersionNumber,
        ...(input.periodType === StatementPeriodType.MONTHLY
          ? {
              periodStart: input.period.periodStart,
              periodEnd: input.period.periodEnd,
            }
          : {}),
        ...(input.episode && !currentStatement.episodeId
          ? { episodeId: input.episode.id }
          : {}),
      },
    });

    const job = await tx.invoiceJob.create({
      data: {
        jobType: 'REGENERATE_STATEMENT',
        batchId: batch.id,
        statementId: currentStatement.id,
        statementVersionId: version.id,
        idempotencyKey: `JOB:STATEMENT:${version.id}`,
      },
    });

    return {
      batchId: batch.id,
      statementId: currentStatement.id,
      statementVersionId: version.id,
      jobId: job.id,
      statementNumber: currentStatement.statementNumber,
      versionNumber: nextVersionNumber,
      reusedExistingStatement: true,
      episodeId: input.episode?.id ?? null,
      episodeSequence: input.episode?.episodeSequence ?? null,
      created: true,
      splitCount: 1,
    };
  });
}

export interface StatementBrandingData {
  faviconLogoDataUri: string | null;
  authorityName: string | null;
  authorityDesignation: string | null;
  authoritySignatureDataUri: string | null;
  documentWatermarkDataUri: string | null;
  documentWatermarkOpacity: number;
}

/**
 * Shared site branding loader for both Playwright PDF rendering and Admin HTML preview.
 * Reads `website_settings` (`site_identity`) for invoice branding and the optional document watermark.
 */
export async function loadStatementBrandingData(
  prisma: PrismaClient,
  fetchMediaDataUri: (
    storageKey: string | null,
    publicUrl: string | null,
  ) => Promise<string | null>,
): Promise<StatementBrandingData> {
  try {
    const setting = await prisma.websiteSetting.findUnique({
      where: { key: 'site_identity' },
      select: { valueJson: true },
    });
    const value =
      setting?.valueJson && typeof setting.valueJson === 'object'
        ? (setting.valueJson as Record<string, unknown>)
        : null;

    const faviconId =
      typeof value?.faviconMediaId === 'string' && value.faviconMediaId
        ? value.faviconMediaId
        : typeof value?.logoMediaId === 'string' && value.logoMediaId
          ? value.logoMediaId
          : null;

    const rawAuthorityName =
      value && Object.hasOwn(value, 'authorityName')
        ? value.authorityName
        : value?.chairmanName;
    const authorityName =
      typeof rawAuthorityName === 'string' && rawAuthorityName.trim()
        ? rawAuthorityName.trim()
        : null;

    const rawAuthorityDesignation =
      value && Object.hasOwn(value, 'authorityDesignation')
        ? value.authorityDesignation
        : value?.chairmanDesignation;
    const authorityDesignation =
      typeof rawAuthorityDesignation === 'string' &&
        rawAuthorityDesignation.trim()
        ? rawAuthorityDesignation.trim()
        : null;

    const rawAuthoritySignatureMediaId =
      value && Object.hasOwn(value, 'authoritySignatureMediaId')
        ? value.authoritySignatureMediaId
        : value?.chairmanSignatureMediaId;
    const signatureId =
      typeof rawAuthoritySignatureMediaId === 'string' &&
        rawAuthoritySignatureMediaId
        ? rawAuthoritySignatureMediaId
        : null;

    const rawWatermarkId = value?.documentWatermarkMediaId;
    const watermarkId =
      typeof rawWatermarkId === 'string' && rawWatermarkId
        ? rawWatermarkId
        : null;
    const rawOpacity = value?.documentWatermarkOpacity;
    const documentWatermarkOpacity =
      typeof rawOpacity === 'number' && Number.isFinite(rawOpacity)
        ? Math.min(60, Math.max(0, Math.round(rawOpacity)))
        : 8;

    const mediaIds = [faviconId, signatureId, watermarkId].filter(
      (id): id is string => Boolean(id),
    );
    const assetById = new Map<
      string,
      { storageKey: string; publicUrl: string }
    >();
    if (mediaIds.length > 0) {
      const assets = await prisma.mediaAsset.findMany({
        where: { id: { in: mediaIds }, deletedAt: null },
        select: { id: true, storageKey: true, publicUrl: true },
      });
      for (const a of assets) {
        assetById.set(a.id, {
          storageKey: a.storageKey,
          publicUrl: a.publicUrl,
        });
      }
    }

    const loadAsset = async (
      id: string | null,
      label: string,
    ): Promise<string | null> => {
      if (!id) return null;
      const asset = assetById.get(id);
      if (!asset) {
        console.warn(
          `[StatementBranding] Site identity ${label} media asset id="${id}" was not found or was deleted.`,
        );
        return null;
      }
      return fetchMediaDataUri(asset.storageKey, asset.publicUrl);
    };

    const [
      faviconLogoDataUri,
      authoritySignatureDataUri,
      documentWatermarkDataUri,
    ] = await Promise.all([
      loadAsset(faviconId, 'favicon/logo'),
      loadAsset(signatureId, 'authority signature'),
      loadAsset(watermarkId, 'document watermark'),
    ]);

    return {
      faviconLogoDataUri,
      authorityName,
      authorityDesignation,
      authoritySignatureDataUri,
      documentWatermarkDataUri,
      documentWatermarkOpacity,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn(
      `[StatementBranding] Failed to load site branding settings: ${msg}`,
    );
    return {
      faviconLogoDataUri: null,
      authorityName: null,
      authorityDesignation: null,
      authoritySignatureDataUri: null,
      documentWatermarkDataUri: null,
      documentWatermarkOpacity: 8,
    };
  }
}

/**
 * Shared site favicon loader for both Playwright PDF rendering and Admin HTML preview.
 * Reads `website_settings` (`site_identity`) -> `faviconMediaId ?? logoMediaId` -> S3 media data URI.
 */
export async function loadSiteFaviconDataUri(
  prisma: PrismaClient,
  fetchMediaDataUri: (
    storageKey: string | null,
    publicUrl: string | null,
  ) => Promise<string | null>,
): Promise<string | null> {
  const branding = await loadStatementBrandingData(prisma, fetchMediaDataUri);
  return branding.faviconLogoDataUri;
}

const ACTIVE_ELIGIBLE_STATUSES = ['Admitted', 'Active', 'Follow-Up'] as const;
const ACTIVE_ELIGIBLE_STATUS_SET = new Set(
  ACTIVE_ELIGIBLE_STATUSES.map((s) => s.toLowerCase()),
);

export function isActiveEligibleStatus(
  status: string | null | undefined,
): boolean {
  if (!status) return false;
  return ACTIVE_ELIGIBLE_STATUS_SET.has(status.trim().toLowerCase());
}

/**
 * Resolves the active readmission episode boundary when an archived patient was
 * discharged and readmitted in the same calendar month (status: Admitted, Active, Follow-Up).
 */
export function resolveSameMonthReadmissionCutoff(patient: {
  admissionDate: Date;
  admissionStatus: string;
  previousTreatmentPeriods?: unknown;
  createdAt?: Date | null;
}): {
  currentAdmissionIso: string;
  currentAdmissionStart: Date;
  lastPrevDischargeIso: string;
  lastPrevDischargeEnd: Date;
  readmissionCreatedAt: Date | null;
} | null {
  if (!isActiveEligibleStatus(patient.admissionStatus)) {
    return null;
  }

  const periods = normalizePreviousTreatmentPeriods(
    patient.previousTreatmentPeriods,
  );
  if (periods.length === 0) {
    return null;
  }

  let lastPrevDischargeIso: string | null = null;
  for (const p of periods) {
    if (!lastPrevDischargeIso || p.dischargeDate > lastPrevDischargeIso) {
      lastPrevDischargeIso = p.dischargeDate;
    }
  }
  if (!lastPrevDischargeIso) {
    return null;
  }

  const currentAdmissionIso = patient.admissionDate.toISOString().slice(0, 10);
  if (lastPrevDischargeIso.slice(0, 7) !== currentAdmissionIso.slice(0, 7)) {
    return null;
  }

  return {
    currentAdmissionIso,
    currentAdmissionStart: parseIstDateBoundary(currentAdmissionIso, false),
    lastPrevDischargeIso,
    lastPrevDischargeEnd: parseIstDateBoundary(lastPrevDischargeIso, true),
    readmissionCreatedAt: patient.createdAt ?? null,
  };
}

/**
 * Excludes past-treatment transactions from a readmitted patient's new invoice
 * when the patient was discharged and readmitted in the same calendar month
 * (Admitted / Active / Follow-Up). Historical queries ending strictly before the
 * readmission date remain unchanged.
 */
export function filterTransactionsForStatement<
  T extends { transactionDate: Date; createdAt?: Date | null },
>(
  transactions: readonly T[],
  patient: {
    admissionDate: Date;
    admissionStatus: string;
    previousTreatmentPeriods?: unknown;
    createdAt?: Date | null;
  },
  period: Pick<ResolvedStatementPeriod, 'periodEnd'>,
): T[] {
  const cutoff = resolveSameMonthReadmissionCutoff(patient);
  if (!cutoff) {
    return [...transactions];
  }

  const periodEndIso = formatIstYyyyMmDd(period.periodEnd);
  if (periodEndIso < cutoff.currentAdmissionIso) {
    return [...transactions];
  }

  const sameDayReadmission =
    cutoff.lastPrevDischargeIso === cutoff.currentAdmissionIso;

  return transactions.filter((tx) => {
    const txTime = tx.transactionDate.getTime();
    if (txTime < cutoff.currentAdmissionStart.getTime()) {
      return false;
    }
    if (sameDayReadmission && cutoff.readmissionCreatedAt && tx.createdAt) {
      return tx.createdAt.getTime() >= cutoff.readmissionCreatedAt.getTime();
    }
    if (sameDayReadmission && txTime <= cutoff.lastPrevDischargeEnd.getTime()) {
      return false;
    }
    return true;
  });
}

export function isPrismaUniqueViolation(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

export function buildStatementNumber(
  prefix: 'STMT' | 'FNL',
  billingYearMonth: string | null,
  patientId: string,
): string {
  const ym = (
    billingYearMonth ?? new Date().toISOString().slice(0, 7)
  ).replaceAll('-', '');
  const tail = patientId.replace(/[^A-Za-z0-9]/g, '').slice(-4) || 'PAT';
  const rand = randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase();
  return `BSF-${prefix}-${ym}-${tail}-${rand}`;
}

export function buildStatementVersionDecimalFields(
  snapshot: CalculatedStatementSnapshot,
) {
  const { totals } = snapshot;
  const serialized = serializeStatementSnapshotJson(snapshot);
  return {
    currency: 'INR',
    openingBalanceInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.openingBalancePaise),
    ),
    previousOutstandingInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.previousOutstandingPaise),
    ),
    paymentsReceivedInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.paymentsReceivedPaise),
    ),
    billsChargesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.billsChargesPaise),
    ),
    expensesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.expensesPaise),
    ),
    advancesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.advancesPaise),
    ),
    adjustmentsInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.adjustmentsPaise),
    ),
    refundsInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.refundsPaise),
    ),
    totalChargesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.totalChargesPaise),
    ),
    totalPaymentsInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.totalPaymentsPaise),
    ),
    closingBalanceInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.closingBalancePaise),
    ),
    pendingAmountInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.pendingAmountPaise),
    ),
    outstandingAmountInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.outstandingAmountPaise),
    ),
    snapshotPayloadJson: serialized as unknown as Prisma.InputJsonValue,
  };
}

async function persistStatementAndJob(
  prisma: PrismaClient,
  input: {
    batchId: string;
    jobType: string;
    statementPeriodType: StatementPeriodType;
    stmtIdempotencyKey: string;
    episodeId?: string | null;
    patientAccountId?: string | null;
    snapshot: CalculatedStatementSnapshot;
    triggerSource: TriggerSource;
    generatedById: string | null;
  },
): Promise<{
  statementId: string;
  statementVersionId: string;
  jobId: string;
  statementNumber: string;
}> {
  return prisma.$transaction(async (tx) => {
    const statement = await tx.patientStatement.create({
      data: {
        statementNumber: input.snapshot.statementNumber,
        patientName: input.snapshot.patient.patientName,
        ...(input.patientAccountId
          ? { patientAccountId: input.patientAccountId }
          : {}),
        ...(input.episodeId ? { episodeId: input.episodeId } : {}),
        periodType: input.statementPeriodType,
        billingYearMonth: input.snapshot.period.billingYearMonth,
        periodStart: new Date(input.snapshot.period.periodStartIso),
        periodEnd: new Date(input.snapshot.period.periodEndIso),
        idempotencyKey: input.stmtIdempotencyKey,
        isFinalSettlement: input.snapshot.isFinalSettlement,
        currentVersion: 1,
      },
    });

    const version = await tx.patientStatementVersion.create({
      data: {
        statementId: statement.id,
        versionNumber: 1,
        triggerSource: input.triggerSource,
        generatedById: input.generatedById,
        ...buildStatementVersionDecimalFields(input.snapshot),
      },
    });

    const job = await tx.invoiceJob.create({
      data: {
        jobType: input.jobType,
        batchId: input.batchId,
        statementId: statement.id,
        statementVersionId: version.id,
        idempotencyKey: `JOB:STATEMENT:${version.id}`,
      },
    });

    return {
      statementId: statement.id,
      statementVersionId: version.id,
      jobId: job.id,
      statementNumber: statement.statementNumber,
    };
  });
}

/**
 * Shared transactional queueing helper for the previous IST calendar month's batch.
 * Used identically by Worker CLI (`InvoiceBatchProcessor`) and HTTP Admin triggers.
 */
export async function ensureMonthlyBatchInDb(
  prisma: PrismaClient,
  input?: {
    referenceDate?: Date;
    billingYearMonth?: string;
    reissueExisting?: boolean;
    triggerSource?: TriggerSource;
    triggeredById?: string | null;
  },
): Promise<MonthlyBatchEnsureResult> {
  const referenceDate = input?.referenceDate ?? new Date();
  const triggerSource = input?.triggerSource ?? TriggerSource.CRON;
  const triggeredById = input?.triggeredById ?? null;
  const period = input?.billingYearMonth?.trim()
    ? getCalendarMonthPeriod(input.billingYearMonth.trim())
    : getPreviousCalendarMonthPeriod(referenceDate);
  const billingYearMonth = period.billingYearMonth!;
  const baseIdempotencyKey = `MONTHLY:${billingYearMonth}`;
  const batchIdempotencyKey = input?.reissueExisting
    ? `${baseIdempotencyKey}:${randomUUID().slice(0, 8)}`
    : baseIdempotencyKey;

  const existingBatch = await prisma.invoiceBatch.findFirst({
    where: {
      billingYearMonth,
      batchType: {
        in: [
          StatementBatchType.MONTHLY_SCHEDULED,
          StatementBatchType.MONTHLY_MANUAL,
        ],
      },
      status: input?.reissueExisting
        ? { in: [StatementBatchStatus.PENDING, StatementBatchStatus.PROCESSING] }
        : { not: StatementBatchStatus.CANCELLED },
    },
    orderBy: { createdAt: 'desc' },
  });

  let targetBatch = existingBatch;
  let batchCreated = false;

  if (!targetBatch) {
    try {
      targetBatch = await prisma.invoiceBatch.create({
        data: {
          idempotencyKey: batchIdempotencyKey,
          batchType:
            triggerSource === TriggerSource.CRON
              ? StatementBatchType.MONTHLY_SCHEDULED
              : StatementBatchType.MONTHLY_MANUAL,
          billingYearMonth,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          triggerSource,
          triggeredById,
          status: StatementBatchStatus.PENDING,
        },
      });
      batchCreated = true;
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        // Fallback when either a concurrent active batch beat us, idempotencyKey collided,
        // or the database still carries the legacy status <> 'CANCELLED' unique index.
        const concurrentOrLegacy = await prisma.invoiceBatch.findFirst({
          where: {
            billingYearMonth,
            batchType: {
              in: [
                StatementBatchType.MONTHLY_SCHEDULED,
                StatementBatchType.MONTHLY_MANUAL,
              ],
            },
            status: { not: StatementBatchStatus.CANCELLED },
          },
          orderBy: { createdAt: 'desc' },
        });
        if (concurrentOrLegacy && batchIdempotencyKey === baseIdempotencyKey) {
          targetBatch = concurrentOrLegacy;
        } else if (
          concurrentOrLegacy &&
          (concurrentOrLegacy.status === StatementBatchStatus.PENDING ||
            concurrentOrLegacy.status === StatementBatchStatus.PROCESSING)
        ) {
          targetBatch = concurrentOrLegacy;
        } else {
          // Retrying with a fresh suffixed idempotencyKey in case baseIdempotencyKey collided
          // with a historical terminal batch; if DB still has legacy active index, fall back cleanly.
          try {
            targetBatch = await prisma.invoiceBatch.create({
              data: {
                idempotencyKey: `${baseIdempotencyKey}:${randomUUID().slice(0, 8)}`,
                batchType:
                  triggerSource === TriggerSource.CRON
                    ? StatementBatchType.MONTHLY_SCHEDULED
                    : StatementBatchType.MONTHLY_MANUAL,
                billingYearMonth,
                periodStart: period.periodStart,
                periodEnd: period.periodEnd,
                triggerSource,
                triggeredById,
                status: StatementBatchStatus.PENDING,
              },
            });
            batchCreated = true;
          } catch (retryErr) {
            if (isPrismaUniqueViolation(retryErr) && concurrentOrLegacy) {
              targetBatch = concurrentOrLegacy;
            } else {
              throw retryErr;
            }
          }
        }
      } else {
        throw error;
      }
    }
  }

  const verifiedPatients = await prisma.patientAdmission.findMany({
    where: {
      guardianEmailVerified: true,
      guardianEmail: { not: null },
    },
    select: {
      patientName: true,
      patientId: true,
      patientAccountId: true,
      currentEpisodeId: true,
      admissionDate: true,
      admissionStatus: true,
      assignedRoomBedNo: true,
      dischargeDate: true,
      lastSettledCutoffAt: true,
      previousTreatmentPeriods: true,
      createdAt: true,
      guardianEmail: true,
    },
    orderBy: [{ patientId: 'asc' }],
  });

  let verifiedPatientsInDb = 0;
  let skippedPostPeriodAdmission = 0;
  let skippedIneligibleCohort = 0;
  let skippedNoTransactions = 0;
  let skippedAlreadyStatemented = 0;
  let eligibleInPeriod = 0;
  let newlyQueuedCount = 0;
  let reissuedCount = 0;

  const periodEndDateOnly = formatIstYyyyMmDd(period.periodEnd);

  for (const patient of verifiedPatients) {
    if (!patient.guardianEmail?.trim()) {
      continue;
    }
    verifiedPatientsInDb += 1;

    const rawTransactions = await prisma.patientFinancialTransaction.findMany({
      where: { patientName: patient.patientName },
      orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
    });
    const allEpisodes = await loadPatientEpisodesForStatements(prisma, patient);
    const periodStartDateOnly = formatIstYyyyMmDd(period.periodStart);
    const overlappingEpisodes = allEpisodes.filter((ep) => {
      const epAdm = ep.admissionDate.toISOString().slice(0, 10);
      const epDis = ep.dischargeDate
        ? ep.dischargeDate.toISOString().slice(0, 10)
        : '9999-12-31';
      return epAdm <= periodEndDateOnly && periodStartDateOnly <= epDis;
    });
    const episodesToEvaluate: Array<StatementEpisodeRef | null> =
      overlappingEpisodes.length > 0
        ? overlappingEpisodes
        : [allEpisodes[allEpisodes.length - 1] ?? null];

    for (const targetEpisode of episodesToEvaluate) {
      let transactions: typeof rawTransactions;
      let priorEpisodeAdvancePaise = 0n;
      let priorEpisodeDuePaise = 0n;
      if (targetEpisode) {
        const partitioned = partitionTransactionsForEpisode(
          rawTransactions,
          targetEpisode,
          allEpisodes,
        );
        transactions = partitioned.episodeTransactions;
        const carry = computePriorEpisodeCarryOverPaise(
          partitioned.priorEpisodeTransactions,
        );
        priorEpisodeAdvancePaise = carry.priorEpisodeAdvancePaise;
        priorEpisodeDuePaise = carry.priorEpisodeDuePaise;
      } else {
        const cutoff = resolveSameMonthReadmissionCutoff(patient);
        if (cutoff && periodEndDateOnly >= cutoff.currentAdmissionIso) {
          const priorRows = rawTransactions.filter(
            (tx) => tx.transactionDate.getTime() < cutoff.currentAdmissionStart.getTime(),
          );
          const carry = computePriorEpisodeCarryOverPaise(priorRows);
          priorEpisodeAdvancePaise = carry.priorEpisodeAdvancePaise;
          priorEpisodeDuePaise = carry.priorEpisodeDuePaise;
        }
        transactions = filterTransactionsForStatement(
          rawTransactions,
          patient,
          period,
        );
      }

      const isCurrentEpisodeTarget =
        !targetEpisode ||
        targetEpisode.id === allEpisodes[allEpisodes.length - 1]?.id;
      const admissionDateOnly = (
        targetEpisode ? targetEpisode.admissionDate : patient.admissionDate
      )
        .toISOString()
        .slice(0, 10);
      if (admissionDateOnly > periodEndDateOnly) {
        const hasTxInPeriod = transactions.some(
          (tx) =>
            tx.transactionDate >= period.periodStart &&
            tx.transactionDate <= period.periodEnd,
        );
        if (!hasTxInPeriod) {
          if (isCurrentEpisodeTarget) skippedPostPeriodAdmission += 1;
          continue;
        }
      }

      const isActiveCohort =
        isCurrentEpisodeTarget && isActiveEligibleStatus(patient.admissionStatus);
      const hasAnyTransactionUpToPeriodEnd =
        transactions.some((tx) => tx.transactionDate <= period.periodEnd) ||
        priorEpisodeAdvancePaise > 0n ||
        priorEpisodeDuePaise > 0n;

      const hasTxInTargetMonth = transactions.some(
        (tx) =>
          tx.transactionDate >= period.periodStart &&
          tx.transactionDate <= period.periodEnd,
      );
      const hasPostDischargeActivity =
        !isCurrentEpisodeTarget
          ? hasTxInTargetMonth
          : patient.lastSettledCutoffAt === null
            ? hasTxInTargetMonth
            : transactions.some(
              (tx) =>
                tx.transactionDate > patient.lastSettledCutoffAt! &&
                tx.transactionDate <= period.periodEnd,
            );

      const effectiveMonthlyPeriod = targetEpisode
        ? clampPeriodToEpisode(period, targetEpisode)
        : period;

      const snapshot = calculatePatientStatementSnapshot({
        statementNumber: buildStatementNumber(
          'STMT',
          billingYearMonth,
          patient.patientId,
        ),
        versionNumber: 1,
        generatedAt: referenceDate,
        isFinalSettlement: false,
        episode: targetEpisode ? toStatementEpisodeSnapshot(targetEpisode) : null,
        priorEpisodeAdvancePaise,
        priorEpisodeDuePaise,
        patient,
        period: effectiveMonthlyPeriod,
        transactions,
      });

      const shouldInclude = isActiveCohort
        ? hasAnyTransactionUpToPeriodEnd
        : snapshot.totals.outstandingAmountPaise > 0n || hasPostDischargeActivity;

      if (!shouldInclude) {
        if (isActiveCohort) {
          skippedNoTransactions += 1;
        } else {
          skippedIneligibleCohort += 1;
        }
        continue;
      }

      eligibleInPeriod += 1;

      const epKeySuffix = targetEpisode
        ? `:EP${String(targetEpisode.episodeSequence)}`
        : '';
      const stmtIdempotencyKey = `STMT:MONTHLY:${billingYearMonth}:${patient.patientId}${epKeySuffix}`;
      const existingStatement =
        (await prisma.patientStatement.findUnique({
          where: { idempotencyKey: stmtIdempotencyKey },
          include: {
            versions: {
              orderBy: { versionNumber: 'desc' },
              take: 1,
              select: { versionNumber: true, artifactStatus: true },
            },
            invoiceJobs: {
              where: {
                status: {
                  in: [
                    JobQueueStatus.PENDING,
                    JobQueueStatus.PROCESSING,
                    JobQueueStatus.RETRY,
                  ],
                },
              },
              take: 1,
              select: { id: true },
            },
          },
        })) ??
        (epKeySuffix && !input?.reissueExisting
          ? await prisma.patientStatement.findUnique({
            where: {
              idempotencyKey: `STMT:MONTHLY:${billingYearMonth}:${patient.patientId}`,
            },
            include: {
              versions: {
                orderBy: { versionNumber: 'desc' },
                take: 1,
                select: { versionNumber: true, artifactStatus: true },
              },
              invoiceJobs: {
                where: {
                  status: {
                    in: [
                      JobQueueStatus.PENDING,
                      JobQueueStatus.PROCESSING,
                      JobQueueStatus.RETRY,
                    ],
                  },
                },
                take: 1,
                select: { id: true },
              },
            },
          })
          : null);
      if (existingStatement) {
        if (!input?.reissueExisting) {
          skippedAlreadyStatemented += 1;
          continue;
        }

        const latestVersion = existingStatement.versions?.[0];
        const latestArtifact = latestVersion?.artifactStatus;
        const hasInFlightJob =
          (existingStatement.invoiceJobs?.length ?? 0) > 0 ||
          latestArtifact === StatementArtifactStatus.PENDING ||
          latestArtifact === StatementArtifactStatus.GENERATING ||
          latestArtifact === StatementArtifactStatus.UPLOADING;

        if (hasInFlightJob) {
          skippedAlreadyStatemented += 1;
          continue;
        }

        const nextVersionNumber =
          (latestVersion?.versionNumber ?? existingStatement.currentVersion ?? 1) +
          1;
        const reissuedSnapshot = calculatePatientStatementSnapshot({
          statementNumber: existingStatement.statementNumber,
          versionNumber: nextVersionNumber,
          generatedAt: referenceDate,
          isFinalSettlement: false,
          episode: targetEpisode ? toStatementEpisodeSnapshot(targetEpisode) : null,
          priorEpisodeAdvancePaise,
          priorEpisodeDuePaise,
          patient,
          period: effectiveMonthlyPeriod,
          transactions,
        });

        await prisma.$transaction(async (tx) => {
          const newVersion = await tx.patientStatementVersion.create({
            data: {
              statementId: existingStatement.id,
              versionNumber: nextVersionNumber,
              regenerationReason: `Reissued monthly statement run (${billingYearMonth})`,
              triggerSource,
              generatedById: triggeredById,
              ...buildStatementVersionDecimalFields(reissuedSnapshot),
            },
          });

          await tx.patientStatement.update({
            where: { id: existingStatement.id },
            data: {
              currentVersion: nextVersionNumber,
              ...(targetEpisode && !existingStatement.episodeId
                ? { episodeId: targetEpisode.id }
                : {}),
            },
          });

          await tx.invoiceJob.create({
            data: {
              jobType: 'GENERATE_STATEMENT',
              batchId: targetBatch.id,
              statementId: existingStatement.id,
              statementVersionId: newVersion.id,
              idempotencyKey: `JOB:STATEMENT:${newVersion.id}`,
            },
          });
        });

        newlyQueuedCount += 1;
        reissuedCount += 1;
        continue;
      }

      try {
        await persistStatementAndJob(prisma, {
          batchId: targetBatch.id,
          jobType: 'GENERATE_STATEMENT',
          statementPeriodType: StatementPeriodType.MONTHLY,
          stmtIdempotencyKey,
          episodeId: targetEpisode?.id ?? null,
          patientAccountId: patient.patientAccountId ?? null,
          snapshot,
          triggerSource,
          generatedById: triggeredById,
        });
        newlyQueuedCount += 1;
      } catch (err) {
        if (!isPrismaUniqueViolation(err)) {
          throw err;
        }
        skippedAlreadyStatemented += 1;
      }
    }
  }

  let latestBatch = targetBatch;
  if (batchCreated) {
    const finalStatus =
      newlyQueuedCount === 0
        ? StatementBatchStatus.COMPLETED
        : StatementBatchStatus.PENDING;
    latestBatch = await prisma.invoiceBatch.update({
      where: { id: targetBatch.id },
      data: {
        totalPatients: newlyQueuedCount,
        status: finalStatus,
        ...(newlyQueuedCount === 0 ? { completedAt: new Date() } : {}),
      },
    });
  } else if (newlyQueuedCount > 0) {
    const currentJobCount = await prisma.invoiceJob.count({
      where: { batchId: targetBatch.id },
    });
    latestBatch = await prisma.invoiceBatch.update({
      where: { id: targetBatch.id },
      data: {
        totalPatients: currentJobCount,
        status: StatementBatchStatus.PENDING,
        completedAt: null,
      },
    });
  }

  return {
    batchId: latestBatch.id,
    billingYearMonth,
    created: batchCreated,
    totalQueuedJobs: latestBatch.totalPatients,
    newlyQueuedJobs: newlyQueuedCount,
    reissuedExistingStatements: reissuedCount,
    status: latestBatch.status,
    diagnostics: {
      verifiedPatientsInDb,
      eligibleInPeriod,
      skippedPostPeriodAdmission,
      skippedAlreadyStatemented,
      skippedIneligibleCohort,
      skippedNoTransactions,
      reissuedExistingStatements: reissuedCount,
    },
  };
}

/**
 * Shared single-patient statement & discharge final settlement queue creator.
 */
export async function createSinglePatientStatementJobInDb(
  prisma: PrismaClient,
  input: {
    patientName: string;
    preset: StatementPeriodPreset;
    fromDate?: string;
    toDate?: string;
    isFinalSettlement?: boolean;
    triggerSource?: TriggerSource;
    triggeredById?: string | null;
    now?: Date;
  },
): Promise<SingleStatementQueueResult> {
  const now = input.now ?? new Date();
  const isFinalSettlement = input.isFinalSettlement ?? false;
  const triggerSource =
    input.triggerSource ??
    (isFinalSettlement ? TriggerSource.DISCHARGE : TriggerSource.MANUAL);
  const triggeredById = input.triggeredById ?? null;

  const patient = await prisma.patientAdmission.findUniqueOrThrow({
    where: { patientName: input.patientName },
    select: {
      patientName: true,
      patientId: true,
      patientAccountId: true,
      currentEpisodeId: true,
      admissionDate: true,
      admissionStatus: true,
      assignedRoomBedNo: true,
      dischargeDate: true,
      lastSettledCutoffAt: true,
      previousTreatmentPeriods: true,
      createdAt: true,
    },
  });

  const period: ResolvedStatementPeriod = resolveStatementPeriod({
    preset: isFinalSettlement ? 'discharge_final' : input.preset,
    fromDate: input.fromDate,
    toDate: input.toDate,
    admissionDate: patient.admissionDate,
    dischargeDate: patient.dischargeDate,
    lastSettledCutoffAt: patient.lastSettledCutoffAt,
    referenceDate: now,
  });

  const allEpisodes = await loadPatientEpisodesForStatements(prisma, patient);
  const rawTransactions = await prisma.patientFinancialTransaction.findMany({
    where: { patientName: patient.patientName },
    orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
  });

  const admissionDateOnly = patient.admissionDate.toISOString().slice(0, 10);
  const currentEpisodeStart = parseIstDateBoundary(admissionDateOnly, false);
  const previousPeriods = normalizePreviousTreatmentPeriods(
    patient.previousTreatmentPeriods,
  );
  const isReadmittedPatient =
    previousPeriods.length > 0 || allEpisodes.length > 1;

  // Multi-episode custom range split -> emit 1 statement per episode with tx in range.
  // "overall" intentionally targets ONLY the current/latest episode (+ carried-over Previous Advance summary).
  if (
    !isFinalSettlement &&
    input.preset === 'custom' &&
    allEpisodes.length > 0
  ) {
    const slices = findEpisodesWithTransactionsInPeriod(
      rawTransactions,
      allEpisodes,
      period,
    );
    if (slices.length === 0) {
      const periodStartDateOnly = formatIstYyyyMmDd(period.periodStart);
      const periodEndDateOnly = formatIstYyyyMmDd(period.periodEnd);
      throw new Error(
        `No financial transactions exist for patient "${patient.patientName}" in the selected period (${periodStartDateOnly} to ${periodEndDateOnly}). Queue PDF requires at least 1 transaction in the selected period.`,
      );
    }

    const createdResults: SingleStatementQueueResult[] = [];
    for (const slice of slices) {
      const {
        episode,
        clampedPeriod,
        episodeTransactions,
        priorEpisodeAdvancePaise,
        priorEpisodeDuePaise,
      } = slice;
      const existingPending = await prisma.invoiceJob.findFirst({
        where: {
          statement: {
            patientName: patient.patientName,
            episodeId: episode.id,
            periodStart: clampedPeriod.periodStart,
            periodEnd: clampedPeriod.periodEnd,
          },
          OR: [
            {
              status: {
                in: IN_FLIGHT_JOB_STATUSES,
              },
            },
            {
              statementVersion: {
                artifactStatus: {
                  in: IN_FLIGHT_ARTIFACT_STATUSES,
                },
              },
            },
          ],
        },
        include: {
          statement: { select: { statementNumber: true } },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (existingPending) {
        createdResults.push({
          batchId: existingPending.batchId,
          statementId: existingPending.statementId,
          statementVersionId: existingPending.statementVersionId,
          jobId: existingPending.id,
          statementNumber: existingPending.statement.statementNumber,
          episodeId: episode.id,
          episodeSequence: episode.episodeSequence,
          created: false,
          alreadyPending: true,
        });
        continue;
      }

      const slicePeriodType = STATEMENT_PERIOD_TYPE_MAP[clampedPeriod.preset];
      const existingStatement = await findExistingSinglePatientStatement(prisma, {
        patientName: patient.patientName,
        periodType: slicePeriodType,
        billingYearMonth: clampedPeriod.billingYearMonth,
        periodStart: clampedPeriod.periodStart,
        periodEnd: clampedPeriod.periodEnd,
        episodeId: episode.id,
      });
      if (existingStatement) {
        const reused = await queueNextVersionOnExistingStatement(prisma, {
          existing: existingStatement,
          patient,
          periodType: slicePeriodType,
          period: clampedPeriod,
          episode,
          transactions: episodeTransactions,
          priorEpisodeAdvancePaise,
          priorEpisodeDuePaise,
          triggerSource,
          triggeredById,
          now,
        });
        createdResults.push(reused);
        continue;
      }

      const stmtIdempotencyKey = `STMT:INDIVIDUAL:${patient.patientId}:EP${String(episode.episodeSequence)}:${clampedPeriod.preset}:${formatIstYyyyMmDd(clampedPeriod.periodStart)}:${formatIstYyyyMmDd(clampedPeriod.periodEnd)}:${randomUUID().slice(0, 8)}`;
      const snapshot = calculatePatientStatementSnapshot({
        statementNumber: buildStatementNumber(
          'STMT',
          clampedPeriod.billingYearMonth,
          patient.patientId,
        ),
        versionNumber: 1,
        generatedAt: now,
        isFinalSettlement: false,
        episode: toStatementEpisodeSnapshot(episode),
        priorEpisodeAdvancePaise,
        priorEpisodeDuePaise,
        patient,
        period: clampedPeriod,
        transactions: episodeTransactions,
      });

      const batch = await prisma.invoiceBatch.create({
        data: {
          idempotencyKey: `INDIVIDUAL:${patient.patientId}:EP${String(episode.episodeSequence)}:${randomUUID()}`,
          batchType: StatementBatchType.INDIVIDUAL_MANUAL,
          billingYearMonth: clampedPeriod.billingYearMonth,
          periodStart: clampedPeriod.periodStart,
          periodEnd: clampedPeriod.periodEnd,
          triggerSource,
          triggeredById,
          status: StatementBatchStatus.PENDING,
          totalPatients: 1,
        },
      });

      const created = await persistStatementAndJob(prisma, {
        batchId: batch.id,
        jobType: 'GENERATE_STATEMENT',
        statementPeriodType: slicePeriodType,
        stmtIdempotencyKey,
        episodeId: episode.id,
        patientAccountId: patient.patientAccountId ?? null,
        snapshot,
        triggerSource,
        generatedById: triggeredById,
      });

      createdResults.push({
        batchId: batch.id,
        ...created,
        versionNumber: 1,
        reusedExistingStatement: false,
        episodeId: episode.id,
        episodeSequence: episode.episodeSequence,
        created: true,
      });
    }

    const primary =
      createdResults.find((r) => r.created) ?? createdResults[0];
    return {
      ...primary,
      created: createdResults.some((r) => r.created),
      alreadyPending: createdResults.every((r) => Boolean(r.alreadyPending)),
      splitCount: createdResults.length,
      statements: createdResults,
    };
  }

  // Single-episode resolution (Final Discharge Settlement, overall, previous_month, current_month, or legacy mock without episodes)
  const periodStartRawIso = formatIstYyyyMmDd(period.periodStart);
  const periodEndRawIso = formatIstYyyyMmDd(period.periodEnd);
  const isCurrentEpisodeOnlyPreset =
    isFinalSettlement || input.preset === 'overall';
  const targetEpisode = isCurrentEpisodeOnlyPreset
    ? (allEpisodes[allEpisodes.length - 1] ?? null)
    : (() => {
      const overlapping = allEpisodes.filter((ep) => {
        const epAdm = ep.admissionDate.toISOString().slice(0, 10);
        const epDis = ep.dischargeDate
          ? ep.dischargeDate.toISOString().slice(0, 10)
          : '9999-12-31';
        return epAdm <= periodEndRawIso && periodStartRawIso <= epDis;
      });
      return overlapping[overlapping.length - 1] ?? null;
    })();

  const baseEffectivePeriod: ResolvedStatementPeriod =
    isFinalSettlement &&
      isReadmittedPatient &&
      period.periodStart.getTime() < currentEpisodeStart.getTime()
      ? {
        ...period,
        periodStart: currentEpisodeStart,
        periodLabel: `${formatIstDateMedium(currentEpisodeStart)} – ${formatIstDateMedium(period.periodEnd)}`,
      }
      : period;
  const effectivePeriod =
    targetEpisode && !isFinalSettlement
      ? clampPeriodToEpisode(baseEffectivePeriod, targetEpisode)
      : targetEpisode && isFinalSettlement
        ? {
          ...baseEffectivePeriod,
          periodStart: parseIstDateBoundary(
            targetEpisode.admissionDate.toISOString().slice(0, 10),
            false,
          ),
          periodLabel: `${formatIstDateMedium(parseIstDateBoundary(targetEpisode.admissionDate.toISOString().slice(0, 10), false))} – ${formatIstDateMedium(baseEffectivePeriod.periodEnd)}`,
        }
        : baseEffectivePeriod;

  const periodStartDateOnly = formatIstYyyyMmDd(effectivePeriod.periodStart);
  const periodEndDateOnly = formatIstYyyyMmDd(effectivePeriod.periodEnd);

  let transactions: typeof rawTransactions;
  let priorEpisodeAdvancePaise = 0n;
  let priorEpisodeDuePaise = 0n;
  if (targetEpisode) {
    const partitioned = partitionTransactionsForEpisode(
      rawTransactions,
      targetEpisode,
      allEpisodes,
    );
    transactions = partitioned.episodeTransactions;
    const carry = computePriorEpisodeCarryOverPaise(
      partitioned.priorEpisodeTransactions,
    );
    priorEpisodeAdvancePaise = carry.priorEpisodeAdvancePaise;
    priorEpisodeDuePaise = carry.priorEpisodeDuePaise;
  } else if (isFinalSettlement && isReadmittedPatient) {
    const priorRows = rawTransactions.filter(
      (tx) => tx.transactionDate.getTime() < currentEpisodeStart.getTime(),
    );
    const carry = computePriorEpisodeCarryOverPaise(priorRows);
    priorEpisodeAdvancePaise = carry.priorEpisodeAdvancePaise;
    priorEpisodeDuePaise = carry.priorEpisodeDuePaise;
    transactions = rawTransactions.filter(
      (tx) => tx.transactionDate.getTime() >= currentEpisodeStart.getTime(),
    );
  } else if (isFinalSettlement) {
    transactions = rawTransactions;
  } else {
    const cutoff = resolveSameMonthReadmissionCutoff(patient);
    if (cutoff && periodEndDateOnly >= cutoff.currentAdmissionIso) {
      const priorRows = rawTransactions.filter(
        (tx) => tx.transactionDate.getTime() < cutoff.currentAdmissionStart.getTime(),
      );
      const carry = computePriorEpisodeCarryOverPaise(priorRows);
      priorEpisodeAdvancePaise = carry.priorEpisodeAdvancePaise;
      priorEpisodeDuePaise = carry.priorEpisodeDuePaise;
    }
    transactions = filterTransactionsForStatement(
      rawTransactions,
      patient,
      effectivePeriod,
    );
  }

  if (!isFinalSettlement) {
    const txCountInPeriod = transactions.filter(
      (tx) =>
        tx.transactionDate >= effectivePeriod.periodStart &&
        tx.transactionDate <= effectivePeriod.periodEnd,
    ).length;
    if (txCountInPeriod === 0) {
      if (admissionDateOnly > periodEndDateOnly) {
        throw new Error(
          `Patient "${patient.patientName}" was admitted on ${admissionDateOnly}, which is after the statement period ending ${periodEndDateOnly}, and has no financial transactions in that period. Only patients admitted on or before the selected month/period (or with prior transactions in that period) can be included.`,
        );
      }
      throw new Error(
        `No financial transactions exist for patient "${patient.patientName}" in the selected period (${periodStartDateOnly} to ${periodEndDateOnly}). Queue PDF requires at least 1 transaction in the selected period.`,
      );
    }
  }

  const epKeySuffix = targetEpisode
    ? `:EP${String(targetEpisode.episodeSequence)}`
    : '';
  const stmtIdempotencyKey = isFinalSettlement
    ? `STMT:DISCHARGE:${patient.patientId}${epKeySuffix}:${formatIstYyyyMmDd(effectivePeriod.periodEnd)}`
    : `STMT:INDIVIDUAL:${patient.patientId}${epKeySuffix}:${effectivePeriod.preset}:${formatIstYyyyMmDd(effectivePeriod.periodStart)}:${formatIstYyyyMmDd(effectivePeriod.periodEnd)}:${randomUUID().slice(0, 8)}`;

  if (!isFinalSettlement) {
    const existingPending = await prisma.invoiceJob.findFirst({
      where: {
        statement: {
          patientName: patient.patientName,
          ...(targetEpisode ? { episodeId: targetEpisode.id } : {}),
          periodStart: effectivePeriod.periodStart,
          periodEnd: effectivePeriod.periodEnd,
        },
        OR: [
          {
            status: {
              in: [
                JobQueueStatus.PENDING,
                JobQueueStatus.PROCESSING,
                JobQueueStatus.RETRY,
              ],
            },
          },
          {
            statementVersion: {
              artifactStatus: {
                in: [
                  StatementArtifactStatus.PENDING,
                  StatementArtifactStatus.GENERATING,
                  StatementArtifactStatus.UPLOADING,
                ],
              },
            },
          },
        ],
      },
      include: {
        statement: { select: { statementNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existingPending) {
      return {
        batchId: existingPending.batchId,
        statementId: existingPending.statementId,
        statementVersionId: existingPending.statementVersionId,
        jobId: existingPending.id,
        statementNumber: existingPending.statement.statementNumber,
        episodeId: targetEpisode?.id ?? null,
        episodeSequence: targetEpisode?.episodeSequence ?? null,
        created: false,
        alreadyPending: true,
        splitCount: 1,
      };
    }
  }

  if (isFinalSettlement) {
    const existing = await prisma.patientStatement.findUnique({
      where: { idempotencyKey: stmtIdempotencyKey },
      include: {
        versions: { orderBy: { versionNumber: 'desc' }, take: 1 },
        invoiceJobs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (existing && existing.versions[0] && existing.invoiceJobs[0]) {
      return {
        batchId: existing.invoiceJobs[0].batchId,
        statementId: existing.id,
        statementVersionId: existing.versions[0].id,
        jobId: existing.invoiceJobs[0].id,
        statementNumber: existing.statementNumber,
        episodeId: targetEpisode?.id ?? null,
        episodeSequence: targetEpisode?.episodeSequence ?? null,
        created: false,
        splitCount: 1,
      };
    }
  }

  if (
    isFinalSettlement &&
    transactions.length === 0 &&
    priorEpisodeAdvancePaise === 0n &&
    priorEpisodeDuePaise === 0n
  ) {
    throw new Error(
      isReadmittedPatient
        ? `No financial transactions exist for "${patient.patientName}" in the current treatment period (from ${admissionDateOnly}). Final Discharge Settlement requires at least 1 transaction in the current treatment episode.`
        : `No financial transactions exist for "${patient.patientName}". Final Discharge Settlement requires at least 1 transaction stored in the database.`,
    );
  }

  const statementPeriodType = STATEMENT_PERIOD_TYPE_MAP[effectivePeriod.preset];
  if (!isFinalSettlement) {
    const existingStatement = await findExistingSinglePatientStatement(prisma, {
      patientName: patient.patientName,
      periodType: statementPeriodType,
      billingYearMonth: effectivePeriod.billingYearMonth,
      periodStart: effectivePeriod.periodStart,
      periodEnd: effectivePeriod.periodEnd,
      episodeId: targetEpisode?.id ?? null,
    });
    if (existingStatement) {
      return queueNextVersionOnExistingStatement(prisma, {
        existing: existingStatement,
        patient,
        periodType: statementPeriodType,
        period: effectivePeriod,
        episode: targetEpisode,
        transactions,
        priorEpisodeAdvancePaise,
        priorEpisodeDuePaise,
        triggerSource,
        triggeredById,
        now,
      });
    }
  }

  const snapshot = calculatePatientStatementSnapshot({
    statementNumber: buildStatementNumber(
      isFinalSettlement ? 'FNL' : 'STMT',
      effectivePeriod.billingYearMonth,
      patient.patientId,
    ),
    versionNumber: 1,
    generatedAt: now,
    isFinalSettlement,
    episode: targetEpisode ? toStatementEpisodeSnapshot(targetEpisode) : null,
    priorEpisodeAdvancePaise,
    priorEpisodeDuePaise,
    patient,
    period: effectivePeriod,
    transactions,
  });

  const batchIdempotencyKey = isFinalSettlement
    ? `DISCHARGE:${patient.patientId}${epKeySuffix}:${formatIstYyyyMmDd(effectivePeriod.periodEnd)}`
    : `INDIVIDUAL:${patient.patientId}${epKeySuffix}:${randomUUID()}`;

  const batch = await prisma.invoiceBatch.create({
    data: {
      idempotencyKey: batchIdempotencyKey,
      batchType: isFinalSettlement
        ? StatementBatchType.DISCHARGE_SETTLEMENT
        : StatementBatchType.INDIVIDUAL_MANUAL,
      billingYearMonth: effectivePeriod.billingYearMonth,
      periodStart: effectivePeriod.periodStart,
      periodEnd: effectivePeriod.periodEnd,
      triggerSource,
      triggeredById,
      status: StatementBatchStatus.PENDING,
      totalPatients: 1,
    },
  });

  const created = await persistStatementAndJob(prisma, {
    batchId: batch.id,
    jobType: isFinalSettlement ? 'DISCHARGE_SETTLEMENT' : 'GENERATE_STATEMENT',
    statementPeriodType,
    stmtIdempotencyKey,
    episodeId: targetEpisode?.id ?? null,
    patientAccountId: patient.patientAccountId ?? null,
    snapshot,
    triggerSource,
    generatedById: triggeredById,
  });

  return {
    batchId: batch.id,
    ...created,
    versionNumber: 1,
    reusedExistingStatement: false,
    episodeId: targetEpisode?.id ?? null,
    episodeSequence: targetEpisode?.episodeSequence ?? null,
    created: true,
    splitCount: 1,
  };
}
