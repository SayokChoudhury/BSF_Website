import { BadGatewayException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
  StatementArtifactStatus,
} from '../../src/generated/prisma/client.js';
import {
  computeSha256Hex,
  decryptArchiveBuffer,
  encryptArchiveBuffer,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import {
  buildInvoiceStatementObjectKey,
  buildInvoiceStatementPdfFilename,
} from '../../src/infrastructure/storage/invoice-s3.util.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import {
  calculatePatientStatementSnapshot,
  computePriorEpisodeAdvancePaise,
  computePriorEpisodeCarryOverPaise,
} from '../../src/modules/finance/financial-statement-calculator.util.js';
import { resolveStatementPeriod } from '../../src/modules/finance/statement-period.util.js';
import {
  findEpisodesWithTransactionsInPeriod,
  partitionTransactionsForEpisode,
} from '../../src/modules/finance/statement-queue.util.js';
import { compileStatementHtml } from '../../src/modules/finance/statement-template.util.js';
import {
  deserializeStatementSnapshotJson,
  serializeStatementSnapshotJson,
} from '../../src/workers/statement-snapshot-json.util.js';

const ACTOR = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@bsf.local',
  fullName: 'Admin',
  roles: ['SUPER_ADMIN'],
  permissions: ['admission:write', 'finance:statements:generate'],
  lastLoginAt: null,
};
const CLIENT = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('episode-scoped S3 invoice keys & filenames', () => {
  it('includes /ep{N}/ segment and distinguishes monthly, discharge, and custom ranges', () => {
    const monthly = buildInvoiceStatementObjectKey({
      environment: 'preprod',
      billingYearMonth: '2026-12',
      statementId: 'stmt-1',
      patientName: 'Rohan Sen',
      patientId: 'BSF-PAT-2026-0001',
      episodeSequence: 2,
      versionNumber: 1,
      isFinalSettlement: false,
    });
    expect(monthly).toBe(
      'invoices/preprod/2026/12/Rohan_Sen_BSF-PAT-2026-0001/ep2/monthly-statement_v1.pdf',
    );

    const discharge = buildInvoiceStatementObjectKey({
      environment: 'preprod',
      billingYearMonth: '2026-12',
      statementId: 'stmt-2',
      patientName: 'Rohan Sen',
      patientId: 'BSF-PAT-2026-0001',
      episodeSequence: 1,
      versionNumber: 1,
      isFinalSettlement: true,
    });
    expect(discharge).toBe(
      'invoices/preprod/2026/12/Rohan_Sen_BSF-PAT-2026-0001/ep1/discharge-settlement_v1.pdf',
    );

    const custom = buildInvoiceStatementObjectKey({
      environment: 'preprod',
      billingYearMonth: null,
      periodType: 'CUSTOM',
      periodStart: new Date('2026-01-01T00:00:00Z'),
      periodEnd: new Date('2026-01-15T00:00:00Z'),
      statementId: 'stmt-3',
      patientName: 'Rohan Sen',
      patientId: 'BSF-PAT-2026-0001',
      episodeSequence: 1,
      versionNumber: 1,
    });
    expect(custom).toBe(
      'invoices/preprod/2026/01/Rohan_Sen_BSF-PAT-2026-0001/ep1/custom-2026-01-01_2026-01-15_v1.pdf',
    );

    expect(
      buildInvoiceStatementPdfFilename({
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2026-0001',
        episodeSequence: 2,
        billingYearMonth: '2026-12',
        versionNumber: 3,
      }),
    ).toBe('Rohan_Sen_BSF-PAT-2026-0001_ep2_2026-12_v3.pdf');
  });
});

describe('prior advance carry-forward & episode partitioning', () => {
  const ep1 = {
    id: 'ep-1',
    episodeSequence: 1,
    admissionDate: new Date('2026-12-01'),
    dischargeDate: new Date('2026-12-10'),
  };
  const ep2 = {
    id: 'ep-2',
    episodeSequence: 2,
    admissionDate: new Date('2026-12-20'),
    dischargeDate: null,
  };

  const txs = [
    {
      id: 'tx-1-adv',
      episodeId: 'ep-1',
      transactionType: FinanceTransactionType.ADVANCE,
      category: FinanceCategory.ADMISSION_ADVANCE,
      transactionAmountInr: '15000.00',
      transactionDate: new Date('2026-12-02T05:00:00Z'),
      transactionReason: 'Ep1 Advance',
      paymentMethod: FinancePaymentMethod.UPI,
      referenceNo: null,
      status: FinanceTransactionStatus.COMPLETED,
    },
    {
      id: 'tx-1-bill',
      episodeId: 'ep-1',
      transactionType: FinanceTransactionType.BILL,
      category: FinanceCategory.ROOM_BOARD,
      transactionAmountInr: '10000.00',
      transactionDate: new Date('2026-12-09T05:00:00Z'),
      transactionReason: 'Ep1 Stay Bill',
      paymentMethod: FinancePaymentMethod.N_A,
      referenceNo: null,
      status: FinanceTransactionStatus.COMPLETED,
    },
    {
      id: 'tx-1-pending',
      episodeId: 'ep-1',
      transactionType: FinanceTransactionType.BILL,
      category: FinanceCategory.MEDICINE,
      transactionAmountInr: '2000.00',
      transactionDate: new Date('2026-12-10T05:00:00Z'),
      transactionReason: 'Ep1 Pending Meds',
      paymentMethod: FinancePaymentMethod.N_A,
      referenceNo: null,
      status: FinanceTransactionStatus.PENDING,
    },
    {
      id: 'tx-2-bill',
      episodeId: 'ep-2',
      transactionType: FinanceTransactionType.BILL,
      category: FinanceCategory.TREATMENT_FEE,
      transactionAmountInr: '8000.00',
      transactionDate: new Date('2026-12-22T05:00:00Z'),
      transactionReason: 'Ep2 Treatment',
      paymentMethod: FinancePaymentMethod.N_A,
      referenceNo: null,
      status: FinanceTransactionStatus.COMPLETED,
    },
  ];

  it('excludes ALL prior-episode transactions (pending + completed) and carries over completed net advance only', () => {
    const partitioned = partitionTransactionsForEpisode(txs, ep2, [ep1, ep2]);
    expect(partitioned.episodeTransactions.map((t) => t.id)).toEqual(['tx-2-bill']);
    expect(partitioned.priorEpisodeTransactions.map((t) => t.id)).toEqual([
      'tx-1-adv',
      'tx-1-bill',
      'tx-1-pending',
    ]);

    // Net completed advance = 15000 - 10000 = 5000 (pending 2000 ignored)
    const priorAdv = computePriorEpisodeAdvancePaise(
      partitioned.priorEpisodeTransactions,
    );
    expect(priorAdv).toBe(500000n);

    // Negative prior balance must return 0n
    expect(
      computePriorEpisodeAdvancePaise([
        {
          ...txs[1],
          transactionAmountInr: '20000.00',
        },
      ]),
    ).toBe(0n);
  });

  it('carries over prior-episode pending dues and settles accurately in Final Discharge Settlement', () => {
    // Ep #1 pending bill (6000) -> priorEpisodeDuePaise = 600000n, advance = 0n
    const pendingCarry = computePriorEpisodeCarryOverPaise([
      {
        id: 'tx-ep1-due',
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '6000.00',
        transactionDate: new Date('2026-10-10T00:00:00.000Z'),
        transactionReason: 'Ep1 Unpaid Bill',
        paymentMethod: null,
        referenceNo: null,
        status: 'PENDING',
      },
      {
        id: 'tx-ep1-cancelled',
        transactionType: 'BILL',
        category: 'MEDICINE',
        transactionAmountInr: '9999.00',
        transactionDate: new Date('2026-10-11T00:00:00.000Z'),
        transactionReason: 'Cancelled Charge',
        paymentMethod: null,
        referenceNo: null,
        status: 'CANCELLED',
      },
    ]);
    expect(pendingCarry).toEqual({
      priorEpisodeAdvancePaise: 0n,
      priorEpisodeDuePaise: 600000n,
    });

    // Ep #1 completed advance (15000) - completed bill (10000) - pending bill (2000) = 3000 advance
    expect(
      computePriorEpisodeCarryOverPaise([
        {
          id: 'tx-a',
          transactionType: 'ADVANCE',
          category: 'ADMISSION_ADVANCE',
          transactionAmountInr: '15000.00',
          transactionDate: new Date('2026-10-01T00:00:00.000Z'),
          transactionReason: 'Adv',
          paymentMethod: 'UPI',
          referenceNo: null,
          status: 'COMPLETED',
        },
        {
          id: 'tx-b',
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '10000.00',
          transactionDate: new Date('2026-10-05T00:00:00.000Z'),
          transactionReason: 'Bill',
          paymentMethod: null,
          referenceNo: null,
          status: 'COMPLETED',
        },
        {
          id: 'tx-c',
          transactionType: 'BILL',
          category: 'MEDICINE',
          transactionAmountInr: '2000.00',
          transactionDate: new Date('2026-10-08T00:00:00.000Z'),
          transactionReason: 'Meds',
          paymentMethod: null,
          referenceNo: null,
          status: 'PENDING',
        },
      ]),
    ).toEqual({
      priorEpisodeAdvancePaise: 300000n,
      priorEpisodeDuePaise: 0n,
    });

    // Ep #2: bill 10000 + payment 16000 (covers Ep #1 due 6000 + Ep #2 bill 10000) -> closing 0
    const period = resolveStatementPeriod({
      preset: 'custom',
      fromDate: '2026-12-01',
      toDate: '2026-12-26',
      admissionDate: ep2.admissionDate,
    });
    const finalSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-FNL-202612-0001',
      isFinalSettlement: true,
      episode: {
        id: ep2.id,
        episodeSequence: 2,
        admissionDateIso: '2026-12-01',
        dischargeDateIso: '2026-12-26',
      },
      priorEpisodeAdvancePaise: pendingCarry.priorEpisodeAdvancePaise,
      priorEpisodeDuePaise: pendingCarry.priorEpisodeDuePaise,
      patient: {
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: new Date('2026-12-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        assignedRoomBedNo: 'B-202',
        dischargeDate: new Date('2026-12-26T00:00:00.000Z'),
      },
      period,
      transactions: [
        {
          id: 'tx-ep2-bill',
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '10000.00',
          transactionDate: new Date('2026-12-05T00:00:00.000Z'),
          transactionReason: 'Ep2 Stay Bill',
          paymentMethod: null,
          referenceNo: null,
          status: 'COMPLETED',
        },
        {
          id: 'tx-ep2-pay',
          transactionType: 'PAYMENT',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '16000.00',
          transactionDate: new Date('2026-12-20T00:00:00.000Z'),
          transactionReason: 'Ep2 Final Settlement Payment',
          paymentMethod: 'UPI',
          referenceNo: 'UPI-99',
          status: 'COMPLETED',
        },
      ],
    });

    expect(finalSnap.totals.openingBalancePaise).toBe(-600000n);
    expect(finalSnap.totals.previousOutstandingPaise).toBe(600000n);
    expect(finalSnap.totals.closingBalancePaise).toBe(0n);
    expect(finalSnap.totals.advanceCreditPaise).toBe(0n);
    expect(finalSnap.totals.outstandingAmountPaise).toBe(0n);

    // JSON round-trip preserves priorEpisodeDuePaise
    const roundTripped = deserializeStatementSnapshotJson(
      serializeStatementSnapshotJson(finalSnap),
    );
    expect(roundTripped.totals.priorEpisodeDuePaise).toBe(600000n);

    const { html } = compileStatementHtml({ snapshot: roundTripped });
    expect(html).toContain('Previous Outstanding (₹)');
    expect(html).toContain('Carried forward from prior episode(s)');
    expect(html).toContain('due-cell');
    expect(html).toContain('6,000.00');
    expect(html).toContain('Ep2 Stay Bill');
    expect(html).toContain('Ep2 Final Settlement Payment');
    expect(html).not.toContain('Previous Pending Due');
    expect(html).not.toContain('Previous Advance');
    expect(html).not.toContain('Ep1 Unpaid Bill');
  });

  it('renders Previous Advance summary section + Episode label only when > 0, never listing prior entries', () => {
    const period = resolveStatementPeriod({
      preset: 'custom',
      fromDate: '2026-12-20',
      toDate: '2026-12-26',
      admissionDate: ep2.admissionDate,
    });
    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202612-0001',
      episode: {
        id: ep2.id,
        episodeSequence: 2,
        admissionDateIso: '2026-12-20',
        dischargeDateIso: null,
      },
      priorEpisodeAdvancePaise: 500000n,
      patient: {
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: ep2.admissionDate,
        admissionStatus: 'Admitted',
        assignedRoomBedNo: 'B-202',
        dischargeDate: null,
      },
      period,
      transactions: [txs[3]],
    });

    // Closing = Opening (5000) + Received (0) - Charges (8000) = -3000 (3000 due)
    expect(snapshot.totals.openingBalancePaise).toBe(500000n);
    expect(snapshot.totals.outstandingAmountPaise).toBe(300000n);
    expect(snapshot.receivedEntries).toHaveLength(0);
    expect(snapshot.expenseEntries).toHaveLength(1);

    // JSON round-trip preserves episode & priorEpisodeAdvancePaise
    const roundTripped = deserializeStatementSnapshotJson(
      serializeStatementSnapshotJson(snapshot),
    );
    expect(roundTripped.episode?.episodeSequence).toBe(2);
    expect(roundTripped.totals.priorEpisodeAdvancePaise).toBe(500000n);

    const { html } = compileStatementHtml({ snapshot: roundTripped });
    expect(html).toContain('Episode #2 (2026-12-20 – Ongoing)');
    expect(html).toContain('Previous Advance');
    expect(html).toContain('5,000.00');
    expect(html).not.toContain('Ep1 Advance');
    expect(html).not.toContain('Ep1 Stay Bill');
    expect(html).not.toContain('Ep1 Pending Meds');

    // When priorEpisodeAdvancePaise is 0, Previous Advance section MUST NOT appear
    const noAdvSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202612-0002',
      patient: {
        patientName: 'Rohan Sen',
        patientId: 'BSF-PAT-2026-0001',
        admissionDate: ep2.admissionDate,
        admissionStatus: 'Admitted',
        assignedRoomBedNo: 'B-202',
        dischargeDate: null,
      },
      period,
      transactions: [txs[3]],
    });
    const { html: htmlNoAdv } = compileStatementHtml({ snapshot: noAdvSnap });
    expect(htmlNoAdv).not.toContain('Advance Credit Carried Forward from Prior Episode(s)');
  });

  it('reconciles multi-month carry-over display without misleading red due or contradictory green advance cells', () => {
    const junePeriod = resolveStatementPeriod({
      preset: 'custom',
      fromDate: '2026-06-01',
      toDate: '2026-06-30',
      admissionDate: new Date('2026-05-01T00:00:00.000Z'),
    });
    const basePatient = {
      patientName: 'Carry Display Pt',
      patientId: 'BSF-PAT-2026-0099',
      admissionDate: new Date('2026-05-01T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      assignedRoomBedNo: 'B-205',
      dischargeDate: null,
    };
    const epSnap = {
      id: 'ep-2',
      episodeSequence: 2,
      admissionDateIso: '2026-05-01',
      dischargeDateIso: null,
    };

    // 1. Prior due ₹6,000 cleared by EP2 May payment ₹10,000 -> opening +₹4,000, prevOutstanding ₹0 (no red cell)
    const dueClearedSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-DUE-CLR',
      episode: epSnap,
      priorEpisodeDuePaise: 600000n,
      patient: basePatient,
      period: junePeriod,
      transactions: [
        {
          id: 'tx-may-pay',
          transactionType: FinanceTransactionType.PAYMENT,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '10000.00',
          transactionDate: new Date('2026-05-10T05:00:00Z'),
          transactionReason: 'May Payment',
          paymentMethod: FinancePaymentMethod.UPI,
          referenceNo: null,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });
    expect(dueClearedSnap.totals.previousOutstandingPaise).toBe(0n);
    const dueClearedHtml = compileStatementHtml({ snapshot: dueClearedSnap }).html;
    expect(dueClearedHtml).not.toContain('class="due-cell"');
    expect(dueClearedHtml).not.toContain('Carried forward from prior episode(s)');

    // 2. Prior due ₹6,000 partially paid by EP2 May payment ₹2,000 -> opening -₹4,000, red cell ₹4,000
    const duePartialSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-DUE-PRT',
      episode: epSnap,
      priorEpisodeDuePaise: 600000n,
      patient: basePatient,
      period: junePeriod,
      transactions: [
        {
          id: 'tx-may-pay-2',
          transactionType: FinanceTransactionType.PAYMENT,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '2000.00',
          transactionDate: new Date('2026-05-10T05:00:00Z'),
          transactionReason: 'May Partial Payment',
          paymentMethod: FinancePaymentMethod.UPI,
          referenceNo: null,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });
    expect(duePartialSnap.totals.previousOutstandingPaise).toBe(400000n);
    const duePartialHtml = compileStatementHtml({ snapshot: duePartialSnap }).html;
    expect(duePartialHtml).toContain('due-cell');
    expect(duePartialHtml).toContain('4,000.00');
    expect(duePartialHtml).toContain('Includes carry-over from prior episode(s)');

    // 3. Prior advance ₹5,000 partially used by EP2 May bill ₹2,000 -> opening +₹3,000, shows ₹3,000 (not ₹5,000)
    const advPartialSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-ADV-PRT',
      episode: epSnap,
      priorEpisodeAdvancePaise: 500000n,
      patient: basePatient,
      period: junePeriod,
      transactions: [
        {
          id: 'tx-may-bill',
          transactionType: FinanceTransactionType.BILL,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '2000.00',
          transactionDate: new Date('2026-05-12T05:00:00Z'),
          transactionReason: 'May Bill',
          paymentMethod: FinancePaymentMethod.N_A,
          referenceNo: null,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });
    expect(advPartialSnap.totals.openingBalancePaise).toBe(300000n);
    const advPartialHtml = compileStatementHtml({ snapshot: advPartialSnap }).html;
    expect(advPartialHtml).toContain('Previous Advance (₹)');
    expect(advPartialHtml).toContain('3,000.00');
    expect(advPartialHtml).not.toContain('5,000.00');
    expect(advPartialHtml).toContain('Includes carry-over from prior episode(s)');

    // 4. Prior advance ₹5,000 exhausted by EP2 May bill ₹8,000 -> opening -₹3,000 (NO contradictory Previous Advance)
    const advExhaustedSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-ADV-EXH',
      episode: epSnap,
      priorEpisodeAdvancePaise: 500000n,
      patient: basePatient,
      period: junePeriod,
      transactions: [
        {
          id: 'tx-may-bill-8k',
          transactionType: FinanceTransactionType.BILL,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '8000.00',
          transactionDate: new Date('2026-05-12T05:00:00Z'),
          transactionReason: 'May Big Bill',
          paymentMethod: FinancePaymentMethod.N_A,
          referenceNo: null,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });
    expect(advExhaustedSnap.totals.previousOutstandingPaise).toBe(300000n);
    const advExhaustedHtml = compileStatementHtml({ snapshot: advExhaustedSnap }).html;
    expect(advExhaustedHtml).not.toContain('Previous Advance (₹)');
    expect(advExhaustedHtml).toContain('3,000.00');

    // 5. Prior advance ₹5,000 exactly zeroed by EP2 May bill ₹5,000 -> opening ₹0 (neither red due nor green advance)
    const advZeroedSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-ADV-ZERO',
      episode: epSnap,
      priorEpisodeAdvancePaise: 500000n,
      patient: basePatient,
      period: junePeriod,
      transactions: [
        {
          id: 'tx-may-bill-5k',
          transactionType: FinanceTransactionType.BILL,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '5000.00',
          transactionDate: new Date('2026-05-12T05:00:00Z'),
          transactionReason: 'May Exact Bill',
          paymentMethod: FinancePaymentMethod.N_A,
          referenceNo: null,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });
    expect(advZeroedSnap.totals.openingBalancePaise).toBe(0n);
    const advZeroedHtml = compileStatementHtml({ snapshot: advZeroedSnap }).html;
    expect(advZeroedHtml).not.toContain('Previous Advance (₹)');
    expect(advZeroedHtml).not.toContain('class="due-cell"');
  });

  it('splits a multi-episode custom date range into one slice per episode with carried-over advance', () => {
    const period = resolveStatementPeriod({
      preset: 'custom',
      fromDate: '2026-12-01',
      toDate: '2026-12-26',
      admissionDate: ep2.admissionDate,
    });
    const slices = findEpisodesWithTransactionsInPeriod(txs, [ep1, ep2], period);
    expect(slices).toHaveLength(2);
    expect(slices[0].episode.id).toBe('ep-1');
    expect(slices[0].priorEpisodeAdvancePaise).toBe(0n);
    expect(slices[0].episodeTransactions.map((t) => t.id)).toEqual([
      'tx-1-adv',
      'tx-1-bill',
      'tx-1-pending',
    ]);
    expect(slices[1].episode.id).toBe('ep-2');
    // Net carry-over = 15000 completed advance - 10000 completed bill - 2000 pending meds = 3000 advance
    expect(slices[1].priorEpisodeAdvancePaise).toBe(300000n);
    expect(slices[1].priorEpisodeDuePaise).toBe(0n);
    expect(slices[1].episodeTransactions.map((t) => t.id)).toEqual(['tx-2-bill']);
  });
});

describe('AdmissionEpisodesService full episode deletion cascade', () => {
  const encKey = Buffer.alloc(32, 0x42);

  it('deletes episode PDFs first, rewrites B2 finance-ledger.json.enc, deletes linked statements/tx, and recomputes lastSettledCutoffAt', async () => {
    const financeKey =
      'finance-archives/preprod/2026/02/Cascade_Patient_BSF-PAT-2026-0500/finance-ledger.json.enc';
    const initialLedger = {
      archiveFormatVersion: 'v1',
      exportedAtIso: '2026-06-01T00:00:00Z',
      environment: 'preprod',
      profile: { id: 'acct-cas', patientId: 'BSF-PAT-2026-0500' },
      transactions: [
        { id: 'tx-ep1', episodeId: 'ep-1', transactionType: 'PAYMENT', transactionAmountInr: '1000', status: 'COMPLETED', transactionDate: '2026-01-10T05:00:00Z' },
        { id: 'tx-ep2', episodeId: 'ep-2', transactionType: 'PAYMENT', transactionAmountInr: '2000', status: 'COMPLETED', transactionDate: '2026-04-05T05:00:00Z' },
      ],
      statements: [{ id: 'stmt-ep1', episodeId: 'ep-1' }, { id: 'stmt-ep2', episodeId: 'ep-2' }],
      financeSummary: {},
    };
    const encryptedLedger = encryptArchiveBuffer(
      Buffer.from(JSON.stringify(initialLedger), 'utf8'),
      encKey,
    );

    const uploadSingleVerifiedObject = vi.fn().mockResolvedValue(undefined);
    const deleteAndVerifyPrivateInvoiceObject = vi.fn().mockResolvedValue(undefined);
    const deleteStatements = vi.fn().mockResolvedValue({ count: 1 });
    const updateAdmission = vi.fn().mockResolvedValue({});
    const updateProfile = vi.fn().mockResolvedValue({});
    const deleteTx = vi.fn().mockResolvedValue({ count: 2 });

    const txMock = {
      webhookEvent: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      emailDeliveryJob: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      invoiceJob: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      patientStatementVersion: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      patientStatement: {
        deleteMany: deleteStatements,
        findFirst: vi.fn().mockResolvedValue({
          periodEnd: new Date('2026-04-30T18:29:59Z'),
        }),
      },
      patientFinancialTransaction: { deleteMany: deleteTx },
      invoiceBatch: { delete: vi.fn().mockResolvedValue({}) },
      emailCampaign: { delete: vi.fn().mockResolvedValue({}) },
      admissionEpisode: {
        delete: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-2',
            admissionDate: new Date('2026-04-01'),
            dischargeDate: null,
            episodeSequence: 2,
            isHistorical: false,
            totalTreatmentDays: null,
            reasonForDischarge: null,
            createdAt: new Date('2026-04-01'),
          },
        ]),
        update: vi.fn().mockResolvedValue({}),
      },
      patientAdmission: { update: updateAdmission },
      patientFinanceProfile: { update: updateProfile },
    };

    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-1',
          patientAccountId: 'acct-cas',
          patientId: 'BSF-PAT-2026-0500',
          patientName: 'Cascade Patient',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: new Date('2026-02-15'),
          episodeSequence: 1,
          isHistorical: true,
          isCurrentActive: false,
          archiveRecord: null,
        }),
        count: vi.fn().mockResolvedValue(1),
        findMany: vi.fn().mockResolvedValue([
          { id: 'ep-1', admissionDate: new Date('2026-01-01'), dischargeDate: new Date('2026-02-15'), episodeSequence: 1 },
          { id: 'ep-2', admissionDate: new Date('2026-04-01'), dischargeDate: null, episodeSequence: 2 },
        ]),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Cascade Patient',
          currentEpisodeId: 'ep-2',
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'tx-ep1', episodeId: 'ep-1', transactionDate: new Date('2026-01-10T05:00:00Z') },
          { id: 'tx-legacy-null', episodeId: null, transactionDate: new Date('2026-01-20T05:00:00Z') },
        ]),
      },
      patientStatement: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'stmt-ep1',
            episodeId: 'ep-1',
            periodStart: new Date('2026-01-01T00:00:00Z'),
            periodEnd: new Date('2026-02-15T18:29:59Z'),
            isFinalSettlement: true,
            versions: [
              {
                artifactStatus: StatementArtifactStatus.READY,
                storageBucket: 'bsf-preprod-invoices',
                storageKey: 'invoices/preprod/2026/02/Cascade_Patient_BSF-PAT-2026-0500/ep1/discharge-settlement.pdf',
              },
            ],
          },
        ]),
      },
      invoiceJob: {
        findMany: vi.fn().mockResolvedValue([{ batchId: 'batch-1' }]),
      },
      emailDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([
          { campaignId: 'camp-1', providerMessageId: 'msg-1' },
        ]),
      },
      $transaction: vi.fn().mockImplementation((fn: (tx: typeof txMock) => unknown) => fn(txMock)),
    };

    const archiveStorage = {
      loadConfig: () => ({
        environment: 'preprod' as const,
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
      }),
      listArchiveKeysByPrefix: vi.fn().mockResolvedValue([financeKey]),
      downloadArchiveObject: vi.fn().mockResolvedValue(encryptedLedger),
      uploadSingleVerifiedObject,
      deleteAndVerifyExactKeys: vi.fn(),
    };
    const storage = {
      getInvoiceBucket: () => 'bsf-preprod-invoices',
      deleteAndVerifyPrivateInvoiceObject,
    };

    const service = new AdmissionEpisodesService(
      prisma as never,
      archiveStorage as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      storage as never,
      {} as never,
    );

    const res = await service.deleteEpisodeById('ep-1', ACTOR, CLIENT);

    expect(deleteAndVerifyPrivateInvoiceObject).toHaveBeenCalledWith(
      'invoices/preprod/2026/02/Cascade_Patient_BSF-PAT-2026-0500/ep1/discharge-settlement.pdf',
      'bsf-preprod-invoices',
    );
    expect(uploadSingleVerifiedObject).toHaveBeenCalledTimes(1);
    const uploadedBuf = uploadSingleVerifiedObject.mock.calls[0][1].buffer as Buffer;
    expect(uploadSingleVerifiedObject.mock.calls[0][1].sha256).toBe(
      computeSha256Hex(uploadedBuf),
    );
    const rewritten = JSON.parse(
      decryptArchiveBuffer(uploadedBuf, encKey).toString('utf8'),
    ) as { transactions: Array<{ id: string }>; statements: Array<{ id: string }> };
    expect(rewritten.transactions.map((t) => t.id)).toEqual(['tx-ep2']);
    expect(rewritten.statements.map((s) => s.id)).toEqual(['stmt-ep2']);

    expect(deleteStatements).toHaveBeenCalledWith({
      where: { id: { in: ['stmt-ep1'] } },
    });
    expect(updateProfile).toHaveBeenCalledWith({
      where: { id: 'acct-cas' },
      data: { lastSettledCutoffAt: new Date('2026-04-30T18:29:59Z') },
    });
    expect(res).toMatchObject({
      deleted: true,
      completed: true,
      cleanupPending: false,
      deletedTransactionsCount: 2,
      deletedStatementsCount: 1,
      deletedPdfObjectsCount: 1,
      prunedFinanceArchivesCount: 1,
    });
  });

  it('commits DB deletion first and flags cleanupPending=true with audit record if post-commit PDF deletion fails', async () => {
    const deleteTx = vi.fn().mockResolvedValue({ count: 1 });
    const deleteEpisode = vi.fn().mockResolvedValue({});
    const auditRecord = vi.fn();
    const txSpy = vi.fn().mockImplementation((fn: (tx: unknown) => unknown) =>
      fn({
        webhookEvent: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
        emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }), findMany: vi.fn().mockResolvedValue([]) },
        invoiceJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }), findMany: vi.fn().mockResolvedValue([]) },
        patientStatementVersion: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
        patientStatement: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }), findFirst: vi.fn().mockResolvedValue(null) },
        patientFinancialTransaction: { deleteMany: deleteTx },
        admissionEpisode: {
          delete: deleteEpisode,
          findMany: vi.fn().mockResolvedValue([]),
          update: vi.fn(),
          updateMany: vi.fn(),
        },
        patientAdmission: { update: vi.fn() },
        patientFinanceProfile: { update: vi.fn() },
      }),
    );
    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-fail',
          patientAccountId: 'acct-fail',
          patientId: 'BSF-PAT-2026-0501',
          patientName: 'Fail Closed Patient',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: new Date('2026-02-01'),
          episodeSequence: 1,
          isHistorical: true,
          archiveRecord: null,
        }),
        count: vi.fn().mockResolvedValue(1),
        findMany: vi.fn().mockResolvedValue([
          { id: 'ep-fail', admissionDate: new Date('2026-01-01'), dischargeDate: new Date('2026-02-01'), episodeSequence: 1 },
          { id: 'ep-keep', admissionDate: new Date('2026-04-01'), dischargeDate: null, episodeSequence: 2 },
        ]),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Fail Closed Patient',
          currentEpisodeId: 'ep-keep',
        }),
      },
      patientFinancialTransaction: { findMany: vi.fn().mockResolvedValue([]) },
      patientStatement: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'stmt-fail',
            episodeId: 'ep-fail',
            periodStart: new Date('2026-01-01'),
            periodEnd: new Date('2026-02-01'),
            isFinalSettlement: false,
            versions: [
              {
                artifactStatus: StatementArtifactStatus.READY,
                storageBucket: 'bsf-preprod-invoices',
                storageKey: 'invoices/preprod/2026/02/Fail_Closed/ep1/monthly-statement.pdf',
              },
            ],
          },
        ]),
      },
      invoiceJob: { findMany: vi.fn().mockResolvedValue([]) },
      emailDeliveryJob: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: txSpy,
    };

    const storage = {
      getInvoiceBucket: () => 'bsf-preprod-invoices',
      deleteAndVerifyPrivateInvoiceObject: vi
        .fn()
        .mockRejectedValue(new Error('S3 AccessDenied')),
    };

    const service = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: auditRecord } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      storage as never,
      {} as never,
    );

    const res = await service.deleteEpisodeById('ep-fail', ACTOR, CLIENT);
    expect(txSpy).toHaveBeenCalledTimes(1);
    expect(deleteTx).toHaveBeenCalled();
    expect(deleteEpisode).toHaveBeenCalled();
    expect(res).toMatchObject({
      deleted: true,
      completed: false,
      cleanupPending: true,
      deletedPdfObjectsCount: 0,
    });
    expect(res.cleanupWarnings?.length).toBeGreaterThan(0);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'EPISODE_DELETE_PDF_CLEANUP_PENDING' }),
    );
  });
});
