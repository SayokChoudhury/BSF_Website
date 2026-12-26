import type { CalculatedStatementSnapshot } from '../modules/finance/financial-statement-calculator.util.js';

export interface SerializedStatementTotalsJson {
  currency: 'INR';
  openingBalancePaise: string;
  priorEpisodeAdvancePaise?: string;
  priorEpisodeDuePaise?: string;
  previousOutstandingPaise: string;
  paymentsReceivedPaise: string;
  advancesPaise: string;
  adjustmentsPaise: string;
  totalPaymentsPaise: string;
  billsChargesPaise: string;
  expensesPaise: string;
  refundsPaise: string;
  totalChargesPaise: string;
  closingBalancePaise: string;
  advanceCreditPaise: string;
  outstandingAmountPaise: string;
  pendingAmountPaise: string;
}

export interface SerializedStatementSnapshotJson {
  statementNumber: string;
  versionNumber: number;
  generatedAtIso: string;
  isFinalSettlement: boolean;
  episode?: CalculatedStatementSnapshot['episode'];
  patient: CalculatedStatementSnapshot['patient'];
  period: CalculatedStatementSnapshot['period'];
  totals: SerializedStatementTotalsJson;
  receivedEntries: CalculatedStatementSnapshot['receivedEntries'];
  expenseEntries: CalculatedStatementSnapshot['expenseEntries'];
  hasActivityInPeriodOrUnsettled: boolean;
}

export function serializeStatementSnapshotJson(
  snapshot: CalculatedStatementSnapshot,
): SerializedStatementSnapshotJson {
  return {
    statementNumber: snapshot.statementNumber,
    versionNumber: snapshot.versionNumber,
    generatedAtIso: snapshot.generatedAtIso,
    isFinalSettlement: snapshot.isFinalSettlement,
    ...(snapshot.episode ? { episode: snapshot.episode } : {}),
    patient: snapshot.patient,
    period: snapshot.period,
    totals: {
      currency: 'INR',
      openingBalancePaise: snapshot.totals.openingBalancePaise.toString(),
      ...(snapshot.totals.priorEpisodeAdvancePaise &&
      snapshot.totals.priorEpisodeAdvancePaise > 0n
        ? {
            priorEpisodeAdvancePaise:
              snapshot.totals.priorEpisodeAdvancePaise.toString(),
          }
        : {}),
      ...(snapshot.totals.priorEpisodeDuePaise &&
      snapshot.totals.priorEpisodeDuePaise > 0n
        ? {
            priorEpisodeDuePaise:
              snapshot.totals.priorEpisodeDuePaise.toString(),
          }
        : {}),
      previousOutstandingPaise:
        snapshot.totals.previousOutstandingPaise.toString(),
      paymentsReceivedPaise: snapshot.totals.paymentsReceivedPaise.toString(),
      advancesPaise: snapshot.totals.advancesPaise.toString(),
      adjustmentsPaise: snapshot.totals.adjustmentsPaise.toString(),
      totalPaymentsPaise: snapshot.totals.totalPaymentsPaise.toString(),
      billsChargesPaise: snapshot.totals.billsChargesPaise.toString(),
      expensesPaise: snapshot.totals.expensesPaise.toString(),
      refundsPaise: snapshot.totals.refundsPaise.toString(),
      totalChargesPaise: snapshot.totals.totalChargesPaise.toString(),
      closingBalancePaise: snapshot.totals.closingBalancePaise.toString(),
      advanceCreditPaise: snapshot.totals.advanceCreditPaise.toString(),
      outstandingAmountPaise: snapshot.totals.outstandingAmountPaise.toString(),
      pendingAmountPaise: snapshot.totals.pendingAmountPaise.toString(),
    },
    receivedEntries: snapshot.receivedEntries,
    expenseEntries: snapshot.expenseEntries,
    hasActivityInPeriodOrUnsettled: snapshot.hasActivityInPeriodOrUnsettled,
  };
}

export function deserializeStatementSnapshotJson(
  raw: unknown,
): CalculatedStatementSnapshot {
  const payload = raw as SerializedStatementSnapshotJson;
  return {
    statementNumber: payload.statementNumber,
    versionNumber: payload.versionNumber,
    generatedAtIso: payload.generatedAtIso,
    isFinalSettlement: payload.isFinalSettlement,
    ...(payload.episode ? { episode: payload.episode } : {}),
    patient: payload.patient,
    period: payload.period,
    totals: {
      currency: 'INR',
      openingBalancePaise: BigInt(payload.totals.openingBalancePaise),
      ...(payload.totals.priorEpisodeAdvancePaise &&
      BigInt(payload.totals.priorEpisodeAdvancePaise) > 0n
        ? {
            priorEpisodeAdvancePaise: BigInt(
              payload.totals.priorEpisodeAdvancePaise,
            ),
          }
        : {}),
      ...(payload.totals.priorEpisodeDuePaise &&
      BigInt(payload.totals.priorEpisodeDuePaise) > 0n
        ? {
            priorEpisodeDuePaise: BigInt(payload.totals.priorEpisodeDuePaise),
          }
        : {}),
      previousOutstandingPaise: BigInt(payload.totals.previousOutstandingPaise),
      paymentsReceivedPaise: BigInt(payload.totals.paymentsReceivedPaise),
      advancesPaise: BigInt(payload.totals.advancesPaise),
      adjustmentsPaise: BigInt(payload.totals.adjustmentsPaise),
      totalPaymentsPaise: BigInt(payload.totals.totalPaymentsPaise),
      billsChargesPaise: BigInt(payload.totals.billsChargesPaise),
      expensesPaise: BigInt(payload.totals.expensesPaise),
      refundsPaise: BigInt(payload.totals.refundsPaise),
      totalChargesPaise: BigInt(payload.totals.totalChargesPaise),
      closingBalancePaise: BigInt(payload.totals.closingBalancePaise),
      advanceCreditPaise: BigInt(payload.totals.advanceCreditPaise),
      outstandingAmountPaise: BigInt(payload.totals.outstandingAmountPaise),
      pendingAmountPaise: BigInt(payload.totals.pendingAmountPaise),
    },
    receivedEntries: payload.receivedEntries,
    expenseEntries: payload.expenseEntries,
    hasActivityInPeriodOrUnsettled: payload.hasActivityInPeriodOrUnsettled,
  };
}
