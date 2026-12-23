import { createZipBuffer, escapeXml } from '../../common/utils/ooxml-zip.util.js';

export interface EnquiryExportRow {
  referenceCode: string;
  status: string;
  category: string;
  enquirerName: string;
  relationship: string;
  phone: string;
  email: string | null;
  preferredContactMethod: string;
  assignedToLabel: string;
  sourcePage: string | null;
  consentGiven: boolean;
  consentAt: Date | string | null;
  createdAt: Date | string;
  message: string;
}

const STYLE_TITLE_BANNER = 1;
const STYLE_SUBTITLE_BANNER = 2;
const STYLE_COLUMN_HEADER = 3;
const STYLE_CELL_TEXT = 4;
const STYLE_CELL_TEXT_ALT = 5;
const STYLE_CELL_CENTER = 6;
const STYLE_CELL_CENTER_ALT = 7;
const STYLE_CELL_WRAP = 8;
const STYLE_CELL_WRAP_ALT = 9;
const STYLE_CELL_MONO_REF = 10;
const STYLE_CELL_MONO_REF_ALT = 11;

const HEADERS = [
  'Reference Code',
  'Status',
  'Category',
  'Enquirer Name',
  'Relationship',
  'Phone',
  'Email',
  'Preferred Contact',
  'Assigned To',
  'Source Page',
  'Consent Given',
  'Consent At (IST)',
  'Created At (IST)',
  'Message',
] as const;

const COLUMN_WIDTHS = [
  18, // Reference Code
  20, // Status
  16, // Category
  24, // Enquirer Name
  16, // Relationship
  18, // Phone
  28, // Email
  18, // Preferred Contact
  30, // Assigned To
  22, // Source Page
  15, // Consent Given
  22, // Consent At
  22, // Created At
  54, // Message
] as const;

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

function formatIstDateTime(value: Date | string | null): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mi = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi} IST`;
}

function inlineStringCell(ref: string, value: string, style: number): string {
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
    value,
  )}</t></is></c>`;
}

function blankCell(ref: string, style: number): string {
  return `<c r="${ref}" s="${style}"/>`;
}

function estimateRowHeight(message: string): number {
  if (!message) return 22;
  const paragraphs = message.split(/\r?\n/);
  let lines = 0;
  for (const para of paragraphs) {
    lines += Math.max(1, Math.ceil(para.length / 50));
  }
  return Math.min(180, Math.max(22, lines * 14.5 + 8));
}

function formatReadableLabel(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="10"/><color rgb="FF1A2423"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><sz val="10"/><color rgb="FFE3F0EE"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E5F5B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF2A7570"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF4F8F7"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD8E3E1"/></left>
      <right style="thin"><color rgb="FFD8E3E1"/></right>
      <top style="thin"><color rgb="FFD8E3E1"/></top>
      <bottom style="thin"><color rgb="FFD8E3E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="12">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" wrapText="1" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="top" wrapText="1" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="top" wrapText="1" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="top" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="top" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="top" wrapText="1" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="top" wrapText="1" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="top" indent="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="top" indent="1"/>
    </xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

export function buildEnquiriesXlsxWorkbook(
  rows: readonly EnquiryExportRow[],
  options?: { exportedAt?: Date; filterSummary?: string },
): Buffer {
  const exportedAt = options?.exportedAt ?? new Date();
  const lastCol = colLetter(HEADERS.length);
  const headerRowNum = 4;

  const xmlRows: string[] = [];

  // Row 1: Title banner
  xmlRows.push(
    `<row r="1" ht="28" customHeight="1">${inlineStringCell(
      'A1',
      'Bolpur Shanti Foundation — Confidential Enquiries Export',
      STYLE_TITLE_BANNER,
    )}${Array.from({ length: HEADERS.length - 1 }, (_, i) =>
      blankCell(`${colLetter(i + 2)}1`, STYLE_TITLE_BANNER),
    ).join('')}</row>`,
  );

  // Row 2: Subtitle / export metadata
  const subtitleParts = [
    `Generated: ${formatIstDateTime(exportedAt)}`,
    `Records: ${rows.length}`,
  ];
  if (options?.filterSummary) {
    subtitleParts.push(`Filters: ${options.filterSummary}`);
  }
  xmlRows.push(
    `<row r="2" ht="20" customHeight="1">${inlineStringCell(
      'A2',
      subtitleParts.join('   |   '),
      STYLE_SUBTITLE_BANNER,
    )}${Array.from({ length: HEADERS.length - 1 }, (_, i) =>
      blankCell(`${colLetter(i + 2)}2`, STYLE_SUBTITLE_BANNER),
    ).join('')}</row>`,
  );

  // Row 3: Spacer
  xmlRows.push('<row r="3" ht="8" customHeight="1"/>');

  // Row 4: Table headers
  const headerCells = HEADERS.map((title, idx) =>
    inlineStringCell(
      `${colLetter(idx + 1)}${headerRowNum}`,
      title,
      STYLE_COLUMN_HEADER,
    ),
  ).join('');
  xmlRows.push(
    `<row r="${headerRowNum}" ht="26" customHeight="1">${headerCells}</row>`,
  );

  // Data rows
  rows.forEach((row, index) => {
    const rNum = headerRowNum + 1 + index;
    const isAlt = index % 2 === 1;
    const textStyle = isAlt ? STYLE_CELL_TEXT_ALT : STYLE_CELL_TEXT;
    const centerStyle = isAlt ? STYLE_CELL_CENTER_ALT : STYLE_CELL_CENTER;
    const wrapStyle = isAlt ? STYLE_CELL_WRAP_ALT : STYLE_CELL_WRAP;
    const refStyle = isAlt ? STYLE_CELL_MONO_REF_ALT : STYLE_CELL_MONO_REF;

    const values: Array<{ text: string; style: number }> = [
      { text: row.referenceCode, style: refStyle },
      { text: formatReadableLabel(row.status), style: centerStyle },
      { text: formatReadableLabel(row.category), style: centerStyle },
      { text: row.enquirerName, style: textStyle },
      { text: row.relationship, style: textStyle },
      { text: row.phone, style: refStyle },
      { text: row.email ?? '', style: textStyle },
      { text: formatReadableLabel(row.preferredContactMethod), style: centerStyle },
      { text: row.assignedToLabel, style: textStyle },
      { text: row.sourcePage ?? '', style: textStyle },
      { text: row.consentGiven ? 'Yes' : 'No', style: centerStyle },
      { text: formatIstDateTime(row.consentAt), style: centerStyle },
      { text: formatIstDateTime(row.createdAt), style: centerStyle },
      { text: row.message, style: wrapStyle },
    ];

    const cellsXml = values
      .map((cell, idx) =>
        inlineStringCell(`${colLetter(idx + 1)}${rNum}`, cell.text, cell.style),
      )
      .join('');
    const rowHeight = estimateRowHeight(row.message);
    xmlRows.push(
      `<row r="${rNum}" ht="${rowHeight}" customHeight="1">${cellsXml}</row>`,
    );
  });

  const lastDataRow = Math.max(headerRowNum, headerRowNum + rows.length);
  const colsXml = COLUMN_WIDTHS.map(
    (w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`,
  ).join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="${headerRowNum}" topLeftCell="A${headerRowNum + 1}" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <cols>${colsXml}</cols>
  <sheetData>${xmlRows.join('')}</sheetData>
  <autoFilter ref="A${headerRowNum}:${lastCol}${lastDataRow}"/>
  <mergeCells count="2">
    <mergeCell ref="A1:${lastCol}1"/>
    <mergeCell ref="A2:${lastCol}2"/>
  </mergeCells>
  <pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
</worksheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Enquiries" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return createZipBuffer([
    { name: '[Content_Types].xml', content: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', content: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/styles.xml', content: Buffer.from(buildStylesXml(), 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', content: Buffer.from(sheetXml, 'utf8') },
  ]);
}
