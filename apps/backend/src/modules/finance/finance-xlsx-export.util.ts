import { createZipBuffer, escapeXml } from '../../common/utils/ooxml-zip.util.js';
import type {
  FinanceTransactionView,
  PatientFinanceSummaryView,
} from './dto/finance.dto.js';

export interface FinanceWorkbookPatientInfo {
  patientName: string;
  patientId: string;
  admissionDate: string;
  dischargeStatus: string | null;
  assignedRoomBedNo: string | null;
}

export interface BuildFinanceWorkbookInput {
  patient: FinanceWorkbookPatientInfo;
  summary: PatientFinanceSummaryView;
  transactions: FinanceTransactionView[];
  statementDate: string;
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

const TYPE_LABELS: Record<string, string> = {
  BILL: 'Bill / Charge',
  PAYMENT: 'Payment Received',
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
  <fonts count="7">
    <font><sz val="11"/><color rgb="FF1A2423"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><i/><sz val="10"/><color rgb="FF4A5D5B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E5F5B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1A2423"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E5F5B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E5F5B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE6F2F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF4F8F7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEEF4F3"/></patternFill></fill>
  </fills>
  <borders count="3">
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
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="18">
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
    <xf numFmtId="0" fontId="6" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="6" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="6" fillId="5" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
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
  const { patient, summary, transactions, statementDate } = input;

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
    13,
    'BOLPUR SHANTI FOUNDATION — PATIENT FINANCIAL STATEMENT',
    STYLE_TITLE_BANNER,
    30,
  );
  pushMergedRow(
    2,
    13,
    `Confidential Patient Accounts Ledger  |  Currency: INR (Indian Rupees)  |  Statement Date (IST): ${statementDate}`,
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

  const profileRows: Array<[string, string, string, string]> = [
    ['Patient Full Name', patient.patientName, 'Patient ID', patient.patientId],
    [
      'Admission Date',
      patient.admissionDate,
      'Room / Bed No.',
      patient.assignedRoomBedNo || 'Not Assigned',
    ],
    [
      'Admission Status',
      patient.dischargeStatus || 'Admitted',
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
    rows.push({ rowNum: r, height: 22, cells });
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
  const completedBillCount = transactions.filter(
    (tx) => tx.status === 'COMPLETED' && tx.transactionType === 'BILL',
  ).length;
  const completedAdjCount = transactions.filter(
    (tx) => tx.status === 'COMPLETED' && tx.transactionType === 'ADJUSTMENT',
  ).length;

  const summaryRows: Array<{
    label: string;
    count: number | null;
    amount: number;
    isHighlight?: boolean;
  }> = [
    { label: 'Advance (Credit Balance)', count: null, amount: summary.advanceInr },
    {
      label: 'Total Payments Received',
      count: settledPaidCount,
      amount: summary.completedPaidInr,
    },
    {
      label: 'Completed Bills & Charges',
      count: completedBillCount,
      amount: summary.completedBilledInr,
    },
    {
      label: 'Adjustments / Discounts',
      count: completedAdjCount,
      amount: summary.completedAdjustmentsInr,
    },
    {
      label: 'Pending Dues',
      count: summary.pendingCount,
      amount: summary.pendingTotalInr,
    },
    {
      label: 'Refunded',
      count: summary.refundedCount,
      amount: summary.refundedTotalInr,
    },
    {
      label: 'Cancelled',
      count: summary.cancelledCount,
      amount: summary.cancelledTotalInr,
    },
    {
      label: 'Net Balance Due',
      count: null,
      amount: summary.balanceDueInr,
      isHighlight: true,
    },
  ];

  for (const item of summaryRows) {
    const r = rowNum;
    const labelStyle = item.isHighlight
      ? STYLE_SUMMARY_TOTAL_LABEL
      : STYLE_ROW_HEADER_BOLD;
    const countStyle = item.isHighlight
      ? STYLE_SUMMARY_TOTAL_COUNT
      : STYLE_VALUE_CENTER;
    const amountStyle = item.isHighlight
      ? STYLE_SUMMARY_TOTAL_INR
      : STYLE_INR_NORMAL;

    rows.push({
      rowNum: r,
      height: item.isHighlight ? 24 : 21,
      cells: [
        stringCell(`C${r}`, item.label, labelStyle),
        blankStyledCell(`D${r}`, labelStyle),
        item.count === null
          ? stringCell(`E${r}`, '—', countStyle)
          : numberCell(`E${r}`, item.count, countStyle),
        numberCell(`F${r}`, item.amount, amountStyle),
      ],
    });
    merges.push(`C${r}:D${r}`);
    rowNum += 1;
  }

  pushBlankRow(18);

  // Section 3: Itemized Transaction Ledger (Columns B..M)
  pushMergedRow(
    2,
    13,
    '3. ITEMIZED TRANSACTION LEDGER',
    STYLE_SECTION_HEADER,
    24,
  );

  const ledgerHeaders: Array<{ col: number; label: string; style: number }> = [
    { col: 2, label: 'S.No.', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 3, label: 'Date', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 4, label: 'Receipt / Ref No.', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 5, label: 'Transaction Type', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 6, label: 'Category', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 7, label: 'Description / Reason', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 8, label: 'Payment Method', style: STYLE_COLUMN_HEADER_LEFT },
    { col: 9, label: 'Status', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 10, label: 'Settled', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 11, label: 'Amount (INR)', style: STYLE_COLUMN_HEADER_RIGHT },
    { col: 12, label: 'Settled On', style: STYLE_COLUMN_HEADER_CENTER },
    { col: 13, label: 'Remarks / Note', style: STYLE_COLUMN_HEADER_LEFT },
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

  const chronological = [...transactions].sort((a, b) =>
    a.transactionDate.localeCompare(b.transactionDate),
  );

  if (chronological.length === 0) {
    pushMergedRow(
      2,
      13,
      'No financial transactions have been recorded for this patient yet.',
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

      rows.push({
        rowNum: r,
        height: rowHeight,
        cells: [
          numberCell(`B${r}`, index + 1, centerStyle),
          stringCell(`C${r}`, tx.transactionDate.slice(0, 10), centerStyle),
          stringCell(
            `D${r}`,
            tx.referenceNo || tx.id.slice(0, 8).toUpperCase(),
            textStyle,
          ),
          stringCell(
            `E${r}`,
            TYPE_LABELS[tx.transactionType] ?? tx.transactionType,
            textStyle,
          ),
          stringCell(
            `F${r}`,
            CATEGORY_LABELS[tx.category] ?? tx.category,
            textStyle,
          ),
          stringCell(`G${r}`, tx.transactionReason, textStyle),
          stringCell(
            `H${r}`,
            tx.paymentMethod
              ? (METHOD_LABELS[tx.paymentMethod] ?? tx.paymentMethod)
              : 'N/A',
            textStyle,
          ),
          stringCell(`I${r}`, STATUS_LABELS[tx.status] ?? tx.status, centerStyle),
          stringCell(`J${r}`, tx.isSettled ? 'Yes' : 'No', centerStyle),
          numberCell(`K${r}`, tx.transactionAmountInr, inrStyle),
          stringCell(
            `L${r}`,
            tx.settledAt ? tx.settledAt.slice(0, 10) : '—',
            centerStyle,
          ),
          stringCell(`M${r}`, noteText, textStyle),
        ],
      });
      rowNum += 1;
    });
  }

  pushBlankRow(14);
  pushMergedRow(
    2,
    13,
    'Generated by Bolpur Shanti Foundation Admin Portal (Amounts in INR; negative-formula injection neutralized).',
    STYLE_MUTED_NOTE,
    20,
  );

  const colWidths: Array<{ min: number; max: number; width: number }> = [
    { min: 1, max: 1, width: 4 },
    { min: 2, max: 2, width: 10 },
    { min: 3, max: 3, width: 16 },
    { min: 4, max: 4, width: 22 },
    { min: 5, max: 5, width: 24 },
    { min: 6, max: 6, width: 26 },
    { min: 7, max: 7, width: 42 },
    { min: 8, max: 8, width: 22 },
    { min: 9, max: 9, width: 15 },
    { min: 10, max: 10, width: 12 },
    { min: 11, max: 11, width: 19 },
    { min: 12, max: 12, width: 15 },
    { min: 13, max: 13, width: 34 },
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

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Patient Finance Ledger" sheetId="1" r:id="rId1"/>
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
