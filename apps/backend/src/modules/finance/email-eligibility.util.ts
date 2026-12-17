import { z } from 'zod';
import {
  StatementArtifactStatus,
  StatementPeriodType,
} from '../../generated/prisma/client.js';

export type EmailEligibilityExclusionCode =
  | 'NOT_READY'
  | 'INACTIVE_SETTLED'
  | 'MISSING_OR_INVALID_EMAIL'
  | 'UNVERIFIED'
  | 'EXCLUDED';

export interface EmailEligibilityCandidate {
  admissionStatus: string;
  guardianName: string | null;
  patientName: string;
  guardianEmail: string | null;
  guardianEmailVerified: boolean;
  guardianEmailVerifiedAt: Date | null;
  statementEmailExcluded: boolean;
  isFinalSettlement: boolean;
  periodType: StatementPeriodType;
  outstandingInr: number | string | { toString(): string };
  artifactStatus: StatementArtifactStatus | null;
  storageBucket: string | null;
  storageKey: string | null;
}

export type EmailEligibilityDecision =
  | {
      eligible: true;
      recipientName: string;
      recipientEmail: string;
      verifiedAt: Date;
    }
  | {
      eligible: false;
      reasonCode: EmailEligibilityExclusionCode;
      reasonLabel: string;
    };

export interface BatchJobEmailCandidateInput {
  statementId: string;
  statementVersionId: string;
  statement: {
    statementNumber: string;
    isFinalSettlement: boolean;
    periodType: StatementPeriodType;
    patient: {
      patientName: string;
      patientId: string;
      admissionStatus: string;
      guardianName: string | null;
      guardianEmail: string | null;
      guardianEmailVerified: boolean;
      guardianEmailVerifiedAt: Date | null;
      statementEmailExcluded: boolean;
    };
  };
  statementVersion: {
    id: string;
    artifactStatus: StatementArtifactStatus;
    storageBucket: string | null;
    storageKey: string | null;
    outstandingAmountInr: number | string | { toString(): string };
  };
}

export interface EvaluatedBatchJobRecipient {
  statementId: string;
  statementVersionId: string;
  statementNumber: string;
  patientId: string;
  patientName: string;
  guardianEmail: string | null;
  decision: EmailEligibilityDecision;
}

const ACTIVE_EMAIL_ADMISSION_STATUSES = new Set([
  'Admitted',
  'Active',
  'Follow-Up',
]);

/**
 * Strict fail-closed guardian statement email eligibility check.
 * Never assumes a non-empty guardianEmail is verified or permitted.
 */
export function evaluateStatementEmailEligibility(
  candidate: EmailEligibilityCandidate,
): EmailEligibilityDecision {
  if (
    candidate.artifactStatus !== StatementArtifactStatus.READY ||
    !candidate.storageBucket ||
    !candidate.storageKey
  ) {
    return {
      eligible: false,
      reasonCode: 'NOT_READY',
      reasonLabel: 'Statement PDF artifact is not READY in private storage.',
    };
  }

  const outstanding = Number(candidate.outstandingInr.toString());
  const isActivePatient = ACTIVE_EMAIL_ADMISSION_STATUSES.has(
    candidate.admissionStatus,
  );
  const hasPostDischargeDue =
    candidate.isFinalSettlement ||
    candidate.periodType !== StatementPeriodType.MONTHLY ||
    (Number.isFinite(outstanding) && outstanding > 0);

  if (!isActivePatient && !hasPostDischargeDue) {
    return {
      eligible: false,
      reasonCode: 'INACTIVE_SETTLED',
      reasonLabel:
        'Patient is not active/admitted/follow-up and has no final settlement or unpaid balance.',
    };
  }

  if (candidate.statementEmailExcluded) {
    return {
      eligible: false,
      reasonCode: 'EXCLUDED',
      reasonLabel: 'Guardian opted out / excluded by Administrator.',
    };
  }

  const trimmedEmail = candidate.guardianEmail?.trim() ?? '';
  if (!trimmedEmail || !z.email().safeParse(trimmedEmail).success) {
    return {
      eligible: false,
      reasonCode: 'MISSING_OR_INVALID_EMAIL',
      reasonLabel: 'Guardian email address is missing or syntactically invalid.',
    };
  }

  if (!candidate.guardianEmailVerified) {
    return {
      eligible: false,
      reasonCode: 'UNVERIFIED',
      reasonLabel: 'Guardian email has not been verified by an Administrator.',
    };
  }

  const trimmedGuardian = candidate.guardianName?.trim() ?? '';
  const recipientName =
    trimmedGuardian &&
    trimmedGuardian.toLowerCase() !== candidate.patientName.trim().toLowerCase()
      ? trimmedGuardian
      : trimmedGuardian || 'Parent / Guardian';

  return {
    eligible: true,
    recipientName,
    recipientEmail: trimmedEmail.toLowerCase(),
    verifiedAt: candidate.guardianEmailVerifiedAt ?? new Date(),
  };
}

/**
 * Deduplicates InvoiceJobs per statementId and evaluates recipient eligibility consistently
 * across both Admin preview endpoints and Worker EmailCampaignProcessor.
 */
export function evaluateBatchJobsEligibility(
  jobs: BatchJobEmailCandidateInput[],
): {
  totalRecipients: number;
  verifiedRecipients: number;
  excludedRecipients: number;
  evaluated: EvaluatedBatchJobRecipient[];
} {
  const seenStatementIds = new Set<string>();
  const evaluated: EvaluatedBatchJobRecipient[] = [];
  let verifiedRecipients = 0;
  let excludedRecipients = 0;

  for (const job of jobs) {
    if (seenStatementIds.has(job.statementId)) continue;
    seenStatementIds.add(job.statementId);

    const decision = evaluateStatementEmailEligibility({
      admissionStatus: job.statement.patient.admissionStatus,
      guardianName: job.statement.patient.guardianName,
      patientName: job.statement.patient.patientName,
      guardianEmail: job.statement.patient.guardianEmail,
      guardianEmailVerified: job.statement.patient.guardianEmailVerified,
      guardianEmailVerifiedAt: job.statement.patient.guardianEmailVerifiedAt,
      statementEmailExcluded: job.statement.patient.statementEmailExcluded,
      isFinalSettlement: job.statement.isFinalSettlement,
      periodType: job.statement.periodType,
      outstandingInr: job.statementVersion.outstandingAmountInr,
      artifactStatus: job.statementVersion.artifactStatus,
      storageBucket: job.statementVersion.storageBucket,
      storageKey: job.statementVersion.storageKey,
    });

    if (decision.eligible) verifiedRecipients += 1;
    else excludedRecipients += 1;

    evaluated.push({
      statementId: job.statementId,
      statementVersionId: job.statementVersionId,
      statementNumber: job.statement.statementNumber,
      patientId: job.statement.patient.patientId,
      patientName: job.statement.patient.patientName,
      guardianEmail: job.statement.patient.guardianEmail,
      decision,
    });
  }

  return {
    totalRecipients: evaluated.length,
    verifiedRecipients,
    excludedRecipients,
    evaluated,
  };
}

/**
 * When a batch or campaign holds multiple versions for the same statement,
 * keeps only the highest versionNumber (tie-broken by latest list order) so
 * email dispatch always sends the newest statement PDF without duplicating prior versions.
 */
export function selectLatestVersionJobsPerStatement<
  T extends {
    statementId: string;
    statementVersion: { versionNumber?: number | null };
  },
>(jobs: T[]): T[] {
  const byStatement = new Map<string, T>();
  for (const job of jobs) {
    const prev = byStatement.get(job.statementId);
    if (!prev) {
      byStatement.set(job.statementId, job);
      continue;
    }
    const nextVer = job.statementVersion.versionNumber ?? 0;
    const prevVer = prev.statementVersion.versionNumber ?? 0;
    if (nextVer >= prevVer) {
      byStatement.set(job.statementId, job);
    }
  }
  return [...byStatement.values()];
}
