import { createZipBuffer, escapeXml } from '../../common/utils/ooxml-zip.util.js';
import type {
  FinanceTransactionView,
  PatientFinanceSummaryView,
} from './dto/finance.dto.js';

export interface FinanceWorkbookPatientInfo {
  patientName: string;
  patientId: string;
  admissionDate: string;
  admissionStatus: string;
  assignedRoomBedNo: string | null;
}

export interface FinanceWorkbookEpisodeCarryOver {
  episodeSequence: number;
  admissionDate: string;
  dischargeDate: string | null;
  admissionStatus: string;
  roomBedNo?: string | null;
  priorEpisodeCount: number;
  priorEpisodeLabel: string;
  priorTotalTransactions: number;
  /** Signed net balance carried forward in INR: > 0 means DUE, < 0 means ADVANCE CREDIT, 0 means SETTLED. */
  priorRawNetDueInr: number;
  priorBalanceDueInr: number;
  priorAdvanceInr: number;
  currentSummary: PatientFinanceSummaryView;
  combinedSummary: PatientFinanceSummaryView;
}

export interface BuildFinanceWorkbookInput {
  patient: FinanceWorkbookPatientInfo;
  summary: PatientFinanceSummaryView;
  transactions: FinanceTransactionView[];
  statementDate: string;
  /** Present when exporting a single (current) episode with prior-episode carry-over summary. */
  episodeContext?: FinanceWorkbookEpisodeCarryOver;
}

const STYLE_TITLE_BANNER = 1;
const STYLE_SUBTITLE_BANNER = 2;
const STYLE_SECTION_HEADER = 3;
const STYLE_COLUMN_HEADER_LEFT = 4;
const STYLE_COLUMN_HEADER_CENTER = 5;
const STYLE_COLUMN_HEADER_RIGHT = 6;
const STYLE_ROW_HEADER_BOLD = 7;
const STYLE_VALUE_LEFT = 8;
const STYLE_VALUE_LEFT_ALT = 9;
const STYLE_VALUE_CENTER = 10;
const STYLE_VALUE_CENTER_ALT = 11;
const STYLE_INR_NORMAL = 12;
const STYLE_INR_ALT = 13;
const STYLE_SUMMARY_TOTAL_LABEL = 14;
const STYLE_SUMMARY_TOTAL_COUNT = 15;
const STYLE_SUMMARY_TOTAL_INR = 16;
const STYLE_MUTED_NOTE = 17;
const STYLE_CARRYOVER_DUE_LABEL = 18;
const STYLE_CARRYOVER_DUE_CENTER = 19;
const STYLE_CARRYOVER_DUE_INR = 20;
const STYLE_CARRYOVER_ADVANCE_LABEL = 21;
const STYLE_CARRYOVER_ADVANCE_CENTER = 22;
const STYLE_CARRYOVER_ADVANCE_INR = 23;
const STYLE_CARRYOVER_SETTLED_LABEL = 24;
const STYLE_CARRYOVER_SETTLED_CENTER = 25;
const STYLE_CARRYOVER_SETTLED_INR = 26;

const TYPE_LABELS: Record<string, string> = {
  BILL: 'Bill / Charge',
  PAYMENT: 'Payment Received',
  REFUND: 'Payment Refunded',
  ADJUSTMENT: 'Adjustment / Discount',
  ADVANCE: 'Admission Advance',
  EXPENSE: 'Internal Expense',
};

const CATEGORY_LABELS: Record<string, string> = {
  TREATMENT_FEE: 'Treatment Fee',
  MEDICINE: 'Medicines',
  DOCTOR_VISIT: 'Doctor Visit',
  ROOM_BOARD: 'Room / Board',
  DIAGNOSTICS: 'Diagnostics',
  ADMISSION_ADVANCE: 'Admission Advance',
  OTHER: 'Other',
};

const METHOD_LABELS: Record<string, string> = {
  UPI: 'UPI',
  BANK_TRANSFER: 'NEFT / Bank Transfer',
  CASH: 'Cash',
  CARD: 'Card',
  CHEQUE: 'Cheque',
  N_A: 'N/A',
};

const STATUS_LABELS: Record<string, string> = {
  COMPLETED: 'Completed',
  PENDING: 'Pending',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
};

function colLetter(colNumber: number): string {
  let n = colNumber;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function stringCell(ref: string, value: string, style: number): string {
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
    value,
  )}</t></is></c>`;
}

function numberCell(ref: string, value: number, style: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `<c r="${ref}" s="${style}" t="n"><v>${safe}</v></c>`;
}

function blankStyledCell(ref: string, style: number): string {
  return `<c r="${ref}" s="${style}"/>`;
}

interface SheetRowBuilder {
  rowNum: number;
  height: number;
  cells: string[];
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="&quot;₹ &quot;#,##0.00"/>
  </numFmts>
  <fonts count="10">
    <font><sz val="11"/><color rgb="FF1A2423"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><i/><sz val="10"/><color rgb="FF4A5D5B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E5F5B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1A2423"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E5F5B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF065F46"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF3F4947"/><name val="Calibri"/></font>
  </fonts>
  <fills count="9">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E5F5B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE6F2F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF4F8F7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEEF4F3"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F4"/></patternFill></fill>
  </fills>
  <borders count="5">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD8E3E1"/></left>
      <right style="thin"><color rgb="FFD8E3E1"/></right>
      <top style="thin"><color rgb="FFD8E3E1"/></top>
      <bottom style="thin"><color rgb="FFD8E3E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFD8E3E1"/></left>
      <right style="thin"><color rgb="FFD8E3E1"/></right>
      <top style="thin"><color rgb="FF1E5F5B"/></top>
      <bottom style="medium"><color rgb="FF1E5F5B"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFFECACA"/></left>
      <right style="thin"><color rgb="FFFECACA"/></right>
      <top style="thin"><color rgb="FFDC2626"/></top>
      <bottom style="thin"><color rgb="FFDC2626"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFA7F3D0"/></left>
      <right style="thin"><color rgb="FFA7F3D0"/></right>
      <top style="thin"><color rgb="FF059669"/></top>
      <bottom style="thin"><color rgb="FF059669"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="27">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="6" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="6" fillId="5" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="7" fillId="6" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="7" fillId="6" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="7" fillId="6" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="8" fillId="7" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="7" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="8" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1" indent="1"/></xf>
    <xf numFmtId="0" fontId="9" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="9" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

/**
 * Generates a neatly formatted OpenXML Excel (.xlsx) workbook for a patient's
 * INR financial statement and itemized transaction ledger.
 */
export function buildFinanceWorkbookXlsx(
  input: BuildFinanceWorkbookInput,
): Buffer {
  const { patient, summary, transactions, statementDate, episodeContext } =
    input;
  const isEpisodeExport = Boolean(episodeContext);
  const lastLedgerCol = 14; // Column N (with Episode column at Column D)

  const rows: SheetRowBuilder[] = [];
  const merges: string[] = [];
  let rowNum = 1;

  const pushBlankRow = (height = 14) => {
    rows.push({ rowNum, height, cells: [] });
    rowNum += 1;
  };

  const pushMergedRow = (
    startCol: number,
    endCol: number,
    value: string,
    style: number,
    height: number,
  ) => {
    const cells: string[] = [];
    for (let c = startCol; c <= endCol; c += 1) {
      const ref = `${colLetter(c)}${rowNum}`;
      cells.push(c === startCol ? stringCell(ref, value, style) : blankStyledCell(ref, style));
    }
    merges.push(`${colLetter(startCol)}${rowNum}:${colLetter(endCol)}${rowNum}`);
    rows.push({ rowNum, height, cells });
    rowNum += 1;
  };

  // Top breathing margin
  pushBlankRow(12);

  // Title & subtitle banners (indented starting at Column B)
  pushMergedRow(
    2,
    lastLedgerCol,
    episodeContext
      ? `BOLPUR SHANTI FOUNDATION — EPISODE #${episodeContext.episodeSequence} FINANCIAL STATEMENT`
      : 'BOLPUR SHANTI FOUNDATION — PATIENT FINANCIAL STATEMENT',
    STYLE_TITLE_BANNER,
    30,
  );
  pushMergedRow(
    2,
    lastLedgerCol,
    episodeContext
      ? `Confidential Patient Accounts Ledger  |  Episode #${episodeContext.episodeSequence}: ${episodeContext.admissionDate} to ${episodeContext.dischargeDate ?? 'Ongoing'}  |  Prior Episodes Summarized as Carry-Over  |  Currency: INR  |  Statement Date (IST): ${statementDate}`
      : `Confidential Patient Accounts Ledger  |  Currency: INR (Indian Rupees)  |  Statement Date (IST): ${statementDate}`,
    STYLE_SUBTITLE_BANNER,
    22,
  );

  pushBlankRow(16);

  // Section 1: Patient Account Details (Columns B..G)
  pushMergedRow(
    2,
    7,
    '1. PATIENT ACCOUNT DETAILS',
    STYLE_SECTION_HEADER,
    24,
  );

  const profileRows: Array<[string, string, string, string]> = episodeContext
    ? [
        ['Patient Full Name', patient.patientName, 'Patient ID', patient.patientId],
        [
          'Current Episode',
          `Episode #${episodeContext.episodeSequence} (${episodeContext.admissionDate} to ${episodeContext.dischargeDate ?? 'Ongoing'})`,
          'Room / Bed No.',
          episodeContext.roomBedNo || patient.assignedRoomBedNo || 'Not Assigned',
        ],
        [
          'Episode Status',
          episodeContext.admissionStatus || patient.admissionStatus || 'Admitted',
          'Episode Entries',
          String(episodeContext.currentSummary.totalTransactions),
        ],
        [
          'Previous Episodes',
          `${episodeContext.priorEpisodeCount} (${episodeContext.priorEpisodeLabel})`,
          'All-Time Entries',
          String(episodeContext.combinedSummary.totalTransactions),
        ],
      ]
    : [
        ['Patient Full Name', patient.patientName, 'Patient ID', patient.patientId],
        [
          'Admission Date',
          patient.admissionDate,
          'Room / Bed No.',
          patient.assignedRoomBedNo || 'Not Assigned',
        ],
        [
          'Admission Status',
          patient.admissionStatus || 'Admitted',
          'Total Recorded Entries',
          String(summary.totalTransactions),
        ],
      ];

  for (const [label1, val1, label2, val2] of profileRows) {
    const r = rowNum;
    const cells = [
      stringCell(`B${r}`, label1, STYLE_ROW_HEADER_BOLD),
      blankStyledCell(`C${r}`, STYLE_ROW_HEADER_BOLD),
      stringCell(`D${r}`, val1, STYLE_VALUE_LEFT),
      blankStyledCell(`E${r}`, STYLE_VALUE_LEFT),
      stringCell(`F${r}`, label2, STYLE_ROW_HEADER_BOLD),
      stringCell(`G${r}`, val2, STYLE_VALUE_LEFT),
    ];
    merges.push(`B${r}:C${r}`, `D${r}:E${r}`);
    rows.push({ rowNum: r, height: val1.length > 32 ? 28 : 22, cells });
    rowNum += 1;
  }

  pushBlankRow(18);

  // Section 2: Financial Summary (section header at Col B, indented table at Cols C..F)
  pushMergedRow(
    2,
    6,
    '2. FINANCIAL SUMMARY (INR)',
    STYLE_SECTION_HEADER,
    24,
  );

  {
    const r = rowNum;
    rows.push({
      rowNum: r,
      height: 24,
      cells: [
        stringCell(`C${r}`, 'Summary Metric', STYLE_COLUMN_HEADER_LEFT),
        blankStyledCell(`D${r}`, STYLE_COLUMN_HEADER_LEFT),
        stringCell(`E${r}`, 'Entries', STYLE_COLUMN_HEADER_CENTER),
        stringCell(`F${r}`, 'Amount (INR)', STYLE_COLUMN_HEADER_RIGHT),
      ],
    });
    merges.push(`C${r}:D${r}`);
    rowNum += 1;
  }

  const settledPaidCount = transactions.filter(
    (tx) =>
      tx.status === 'COMPLETED' &&
      (tx.transactionType === 'PAYMENT' || tx.transactionType === 'ADVANCE'),
  ).length;

  type SummaryRowSpec = {
    label: string;
    count: number | null;
    amount: number;
    labelStyle: number;
    countStyle: number;
    amountStyle: number;
    height: number;
  };

  const summaryRows: SummaryRowSpec[] = [];

  if (episodeContext) {
    const hasPriorDue = episodeContext.priorBalanceDueInr > 0;
    const hasPriorAdvance = episodeContext.priorAdvanceInr > 0;
    const priorCarryLabel = hasPriorDue
      ? `Brought Forward (${episodeContext.priorEpisodeLabel}) — Due`
      : hasPriorAdvance
        ? `Brought Forward (${episodeContext.priorEpisodeLabel}) — Advance Credit`
        : `Brought Forward (${episodeContext.priorEpisodeLabel}) — Settled`;
    const priorAmount = hasPriorDue
      ? episodeContext.priorBalanceDueInr
      : hasPriorAdvance
        ? episodeContext.priorAdvanceInr
        : 0;
    summaryRows.push({
      label: priorCarryLabel,
      count: null,
      amount: priorAmount,
      labelStyle: hasPriorDue
        ? STYLE_CARRYOVER_DUE_LABEL
        : hasPriorAdvance
          ? STYLE_CARRYOVER_ADVANCE_LABEL
          : STYLE_CARRYOVER_SETTLED_LABEL,
      countStyle: hasPriorDue
        ? STYLE_CARRYOVER_DUE_CENTER
        : hasPriorAdvance
          ? STYLE_CARRYOVER_ADVANCE_CENTER
          : STYLE_CARRYOVER_SETTLED_CENTER,
      amountStyle: hasPriorDue
        ? STYLE_CARRYOVER_DUE_INR
        : hasPriorAdvance
          ? STYLE_CARRYOVER_ADVANCE_INR
          : STYLE_CARRYOVER_SETTLED_INR,
      height: 26,
    });

    const epPrefix = `Ep #${episodeContext.episodeSequence}`;
    summaryRows.push(
      {
        label: `${epPrefix} Payments Received`,
        count: settledPaidCount,
        amount: episodeContext.currentSummary.completedPaidInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: `${epPrefix} Pending Dues`,
        count: episodeContext.currentSummary.pendingCount,
        amount: episodeContext.currentSummary.pendingTotalInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: `${epPrefix} Refunded`,
        count: episodeContext.currentSummary.refundedCount,
        amount: episodeContext.currentSummary.refundedTotalInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: `${epPrefix} Advance`,
        count: null,
        amount: episodeContext.currentSummary.advanceInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: `${epPrefix} Net Balance Due`,
        count: null,
        amount: episodeContext.currentSummary.balanceDueInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
    );

    const hasCombinedDue = episodeContext.combinedSummary.balanceDueInr > 0;
    const hasCombinedAdvance = episodeContext.combinedSummary.advanceInr > 0;
    summaryRows.push({
      label: hasCombinedDue
        ? 'Combined Net Balance Due'
        : hasCombinedAdvance
          ? 'Combined Advance Credit'
          : 'Combined Net Balance (Settled)',
      count: null,
      amount: hasCombinedDue
        ? episodeContext.combinedSummary.balanceDueInr
        : hasCombinedAdvance
          ? episodeContext.combinedSummary.advanceInr
          : 0,
      labelStyle: hasCombinedAdvance
        ? STYLE_CARRYOVER_ADVANCE_LABEL
        : STYLE_SUMMARY_TOTAL_LABEL,
      countStyle: hasCombinedAdvance
        ? STYLE_CARRYOVER_ADVANCE_CENTER
        : STYLE_SUMMARY_TOTAL_COUNT,
      amountStyle: hasCombinedAdvance
        ? STYLE_CARRYOVER_ADVANCE_INR
        : STYLE_SUMMARY_TOTAL_INR,
      height: 25,
    });
  } else {
    summaryRows.push(
      {
        label: 'Total Payments Received',
        count: settledPaidCount,
        amount: summary.completedPaidInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: 'Pending Dues',
        count: summary.pendingCount,
        amount: summary.pendingTotalInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: 'Refunded',
        count: summary.refundedCount,
        amount: summary.refundedTotalInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: 'Advance',
        count: null,
        amount: summary.advanceInr,
        labelStyle: STYLE_ROW_HEADER_BOLD,
        countStyle: STYLE_VALUE_CENTER,
        amountStyle: STYLE_INR_NORMAL,
        height: 21,
      },
      {
        label: 'Net Balance Due',
        count: null,
        amount: summary.balanceDueInr,
        labelStyle: STYLE_SUMMARY_TOTAL_LABEL,
        countStyle: STYLE_SUMMARY_TOTAL_COUNT,
        amountStyle: STYLE_SUMMARY_TOTAL_INR,
        height: 24,
      },
    );
  }

  for (const item of summaryRows) {
    const r = rowNum;
    rows.push({
      rowNum: r,
      height: item.height,
      cells: [
        stringCell(`C${r}`, item.label, item.labelStyle),
        blankStyledCell(`D${r}`, item.labelStyle),
        item.count === null
          ? stringCell(`E${r}`, '—', item.countStyle)
          : numberCell(`E${r}`, item.count, item.countStyle),
        numberCell(`F${r}`, item.amount, item.amountStyle),
      ],
    });
    merges.push(`C${r}:D${r}`);
    rowNum += 1;
  }

  if (episodeContext) {
    pushMergedRow(
      3,
      6,
      `Note: Carry-forward summarizes ${episodeContext.priorTotalTransactions} entry/entries from ${episodeContext.priorEpisodeLabel} using the Patient Ledger formula. Download Full History for individual prior-episode transactions.`,
      STYLE_MUTED_NOTE,
      30,
    );
  }

  pushBlankRow(18);

  // Section 3: Itemized Transaction Ledger (Columns B..N)
  pushMergedRow(
    2,
    lastLedgerCol,
    episodeContext
      ? `3. ITEMIZED TRANSACTION LEDGER — EPISODE #${episodeContext.episodeSequence}`
      : '3. ITEMIZED TRANSACTION LEDGER',
    STYLE_SECTION_HEADER,
    24,
  );

  const ledgerHeaders: Array<{ col: number; label: string; style: number }> = [
    { col: 2, label: 'S.No.', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 3, label: 'Date', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 4, label: 'Episode', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 5, label: 'Receipt / Ref No.', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 6, label: 'Transaction Type', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 7, label: 'Category', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 8, label: 'Description / Reason', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 9, label: 'Payment Method', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 10, label: 'Status', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 11, label: 'Settled', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 12, label: 'Amount (INR)', style: STYLE_COLUMN_HEADER_RIGHT },
    { col: 13, label: 'Settled On', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 14, label: 'Remarks / Note', style: STYLE_COLUMN_HEADER_LEFT },
  ];

  {
    const r = rowNum;
    rows.push({
      rowNum: r,
      height: 26,
      cells: ledgerHeaders.map((h) =>
        stringCell(`${colLetter(h.col)}${r}`, h.label, h.style),
      ),
    });
    rowNum += 1;
  }

  // Opening Balance (B/F) row for single-episode exports
  if (episodeContext) {
    const r = rowNum;
    const hasPriorDue = episodeContext.priorBalanceDueInr > 0;
    const hasPriorAdvance = episodeContext.priorAdvanceInr > 0;
    const bfLabelStyle = hasPriorDue
      ? STYLE_CARRYOVER_DUE_LABEL
      : hasPriorAdvance
        ? STYLE_CARRYOVER_ADVANCE_LABEL
        : STYLE_CARRYOVER_SETTLED_LABEL;
    const bfCenterStyle = hasPriorDue
      ? STYLE_CARRYOVER_DUE_CENTER
      : hasPriorAdvance
        ? STYLE_CARRYOVER_ADVANCE_CENTER
        : STYLE_CARRYOVER_SETTLED_CENTER;
    const bfInrStyle = hasPriorDue
      ? STYLE_CARRYOVER_DUE_INR
      : hasPriorAdvance
        ? STYLE_CARRYOVER_ADVANCE_INR
        : STYLE_CARRYOVER_SETTLED_INR;
    const bfAmount = hasPriorDue
      ? episodeContext.priorBalanceDueInr
      : hasPriorAdvance
        ? episodeContext.priorAdvanceInr
        : 0;
    const bfDescription = hasPriorDue
      ? `Net unpaid due brought forward from ${episodeContext.priorEpisodeLabel}`
      : hasPriorAdvance
        ? `Net advance credit brought forward from ${episodeContext.priorEpisodeLabel}`
        : `Prior episode(s) (${episodeContext.priorEpisodeLabel}) settled — zero carry-over`;
    const bfStatus = hasPriorDue
      ? 'Carry-Over Due'
      : hasPriorAdvance
        ? 'Advance Credit'
        : 'Settled';
    const bfRemark = `Summary of ${episodeContext.priorTotalTransactions} transaction(s) from ${episodeContext.priorEpisodeLabel}. See Full History export for line-item details.`;

    rows.push({
      rowNum: r,
      height: 32,
      cells: [
        stringCell(`B${r}`, 'B/F', bfCenterStyle),
        stringCell(`C${r}`, episodeContext.admissionDate, bfCenterStyle),
        stringCell(`D${r}`, episodeContext.priorEpisodeLabel, bfCenterStyle),
        stringCell(`E${r}`, 'CARRY-OVER', bfLabelStyle),
        stringCell(`F${r}`, 'Opening Balance', bfLabelStyle),
        stringCell(`G${r}`, 'Carry-Over', bfLabelStyle),
        stringCell(`H${r}`, bfDescription, bfLabelStyle),
        stringCell(`I${r}`, '—', bfCenterStyle),
        stringCell(`J${r}`, bfStatus, bfCenterStyle),
        stringCell(`K${r}`, hasPriorDue ? 'No' : 'Yes', bfCenterStyle),
        numberCell(`L${r}`, bfAmount, bfInrStyle),
        stringCell(`M${r}`, '—', bfCenterStyle),
        stringCell(`N${r}`, bfRemark, bfLabelStyle),
      ],
    });
    rowNum += 1;
  }

  const chronological = [...transactions].sort((a, b) =>
    a.transactionDate.localeCompare(b.transactionDate),
  );

  if (chronological.length === 0) {
    pushMergedRow(
      2,
      lastLedgerCol,
      episodeContext
        ? `No financial transactions have been recorded for Episode #${episodeContext.episodeSequence} yet.`
        : 'No financial transactions have been recorded for this patient yet.',
      STYLE_MUTED_NOTE,
      24,
    );
  } else {
    chronological.forEach((tx, index) => {
      const r = rowNum;
      const alt = index % 2 === 1;
      const textStyle = alt ? STYLE_VALUE_LEFT_ALT : STYLE_VALUE_LEFT;
      const centerStyle = alt ? STYLE_VALUE_CENTER_ALT : STYLE_VALUE_CENTER;
      const inrStyle = alt ? STYLE_INR_ALT : STYLE_INR_NORMAL;

      const reasonLines = Math.max(1, Math.ceil(tx.transactionReason.length / 36));
      const noteText = tx.statusNote ?? '';
      const noteLines = Math.max(1, Math.ceil(noteText.length / 30));
      const rowHeight = Math.max(22, Math.max(reasonLines, noteLines) * 16 + 6);
      const episodeLabel = tx.episodeSequence
        ? `Ep #${tx.episodeSequence}`
        : episodeContext
          ? `Ep #${episodeContext.episodeSequence}`
          : '—';

      rows.push({
        rowNum: r,
        height: rowHeight,
        cells: [
          numberCell(`B${r}`, index + 1, centerStyle),
          stringCell(`C${r}`, tx.transactionDate.slice(0, 10), centerStyle),
          stringCell(`D${r}`, episodeLabel, centerStyle),
          stringCell(
            `E${r}`,
            tx.referenceNo || tx.id.slice(0, 8).toUpperCase(),
            textStyle,
          ),
          stringCell(
            `F${r}`,
            TYPE_LABELS[tx.transactionType] ?? tx.transactionType,
            textStyle,
          ),
          stringCell(
            `G${r}`,
            CATEGORY_LABELS[tx.category] ?? tx.category,
            textStyle,
          ),
          stringCell(`H${r}`, tx.transactionReason, textStyle),
          stringCell(
            `I${r}`,
            tx.paymentMethod
              ? (METHOD_LABELS[tx.paymentMethod] ?? tx.paymentMethod)
              : 'N/A',
            textStyle,
          ),
          stringCell(`J${r}`, STATUS_LABELS[tx.status] ?? tx.status, centerStyle),
          stringCell(`K${r}`, tx.isSettled ? 'Yes' : 'No', centerStyle),
          numberCell(`L${r}`, tx.transactionAmountInr, inrStyle),
          stringCell(
            `M${r}`,
            tx.settledAt ? tx.settledAt.slice(0, 10) : '—',
            centerStyle,
          ),
          stringCell(`N${r}`, noteText, textStyle),
        ],
      });
      rowNum += 1;
    });
  }

  pushBlankRow(14);
  pushMergedRow(
    2,
    lastLedgerCol,
    'Generated by Bolpur Shanti Foundation Admin Portal (Amounts in INR; negative-formula injection neutralized).',
    STYLE_MUTED_NOTE,
    20,
  );

  const colWidths: Array<{ min: number; max: number; width: number }> = [
    { min: 1, max: 1, width: 4 },
    { min: 2, max: 2, width: 10 },
    { min: 3, max: 3, width: 16 },
    { min: 4, max: 4, width: 14 },
    { min: 5, max: 5, width: 22 },
    { min: 6, max: 6, width: 24 },
    { min: 7, max: 7, width: 26 },
    { min: 8, max: 8, width: 42 },
    { min: 9, max: 9, width: 22 },
    { min: 10, max: 10, width: 17 },
    { min: 11, max: 11, width: 12 },
    { min: 12, max: 12, width: 19 },
    { min: 13, max: 13, width: 15 },
    { min: 14, max: 14, width: 34 },
  ];

  const colsXml = colWidths
    .map(
      (c) =>
        `<col min="${c.min}" max="${c.max}" width="${c.width}" customWidth="1"/>`,
    )
    .join('\n    ');

  const sheetDataXml = rows
    .map((r) => {
      if (r.cells.length === 0) {
        return `<row r="${r.rowNum}" ht="${r.height}" customHeight="1"/>`;
      }
      return `<row r="${r.rowNum}" ht="${r.height}" customHeight="1">${r.cells.join('')}</row>`;
    })
    .join('\n    ');

  const mergeXml =
    merges.length > 0
      ? `<mergeCells count="${merges.length}">\n    ${merges
          .map((ref) => `<mergeCell ref="${ref}"/>`)
          .join('\n    ')}\n  </mergeCells>`
      : '';

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0"/>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    ${colsXml}
  </cols>
  <sheetData>
    ${sheetDataXml}
  </sheetData>
  ${mergeXml}
  <pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
</worksheet>`;

  const sheetName = isEpisodeExport
    ? `Episode ${episodeContext!.episodeSequence} Ledger`
    : 'Patient Finance Ledger';

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  return createZipBuffer([
    { name: '[Content_Types].xml', content: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', content: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/styles.xml', content: Buffer.from(buildStylesXml(), 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', content: Buffer.from(sheetXml, 'utf8') },
  ]);
}
