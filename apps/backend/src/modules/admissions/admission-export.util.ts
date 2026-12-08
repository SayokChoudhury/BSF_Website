import { deflateRawSync } from 'node:zlib';
import { escapeCsvCell, UTF8_BOM } from '../../common/utils/csv-export.util.js';
import type { PatientAdmissionDetailView } from './dto/admissions.dto.js';

interface ExportFieldEntry {
  label: string;
  value: string;
}

interface ExportSectionBlock {
  title: string;
  fields: ExportFieldEntry[];
}

function fmt(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return 'Not Provided';
  const text = String(value).trim();
  return text.length > 0 ? text : 'Not Provided';
}

export function buildAdmissionExportSections(
  record: PatientAdmissionDetailView,
): ExportSectionBlock[] {
  return [
    {
      title: '1. Patient Personal Information',
      fields: [
        { label: 'Patient ID', value: fmt(record.patientId) },
        { label: 'Patient Full Name', value: fmt(record.patientName) },
        { label: "Father's Name", value: fmt(record.fatherName) },
        { label: 'Age', value: fmt(record.age) },
        { label: 'Gender', value: fmt(record.gender) },
        { label: 'Date of Birth', value: fmt(record.dateOfBirth) },
        { label: 'Mobile Number', value: fmt(record.mobileNumber) },
        { label: 'Full Address', value: fmt(record.fullAddress) },
        { label: 'Occupation', value: fmt(record.occupation) },
        { label: 'Marital Status', value: fmt(record.maritalStatus) },
        { label: 'Emergency Contact Number', value: fmt(record.emergencyContactNumber) },
      ],
    },
    {
      title: '2. Admission Information',
      fields: [
        { label: 'Admission Date', value: fmt(record.admissionDate) },
        { label: 'Admission Time', value: fmt(record.admissionTime) },
        { label: 'Referred By', value: fmt(record.referredBy) },
        { label: 'Admission Type', value: fmt(record.admissionType) },
        { label: 'Main Addiction', value: fmt(record.mainAddiction) },
        { label: 'Duration of Addiction', value: fmt(record.durationOfAddiction) },
        { label: 'Previous Rehabilitation History', value: fmt(record.previousRehabHistory) },
        { label: 'Reason for Admission', value: fmt(record.reasonForAdmission) },
        { label: 'Assigned Counsellor', value: fmt(record.assignedCounsellor) },
        { label: 'Assigned Room / Bed No.', value: fmt(record.assignedRoomBedNo) },
      ],
    },
    {
      title: '3. Addiction History',
      fields: [
        { label: 'Alcohol consumption history', value: fmt(record.alcoholConsumptionHistory) },
        { label: 'Drug consumption history', value: fmt(record.drugConsumptionHistory) },
        { label: 'Type of substance used', value: fmt(record.substanceType) },
        { label: 'Daily consumption quantity (if known)', value: fmt(record.dailyConsumptionQuantity) },
        { label: 'Frequency of consumption', value: fmt(record.consumptionFrequency) },
        { label: 'Age at first use', value: fmt(record.ageAtFirstUse) },
        { label: 'Last consumption date', value: fmt(record.lastConsumptionDate) },
        { label: 'Withdrawal symptoms', value: fmt(record.withdrawalSymptoms) },
        { label: 'Previous relapse history', value: fmt(record.previousRelapseHistory) },
        { label: 'Family history of addiction', value: fmt(record.familyAddictionHistory) },
      ],
    },
    {
      title: '4. Medical and Psychological History',
      fields: [
        { label: 'Previous medical illness', value: fmt(record.previousMedicalIllness) },
        { label: 'Current medical problems', value: fmt(record.currentMedicalProblems) },
        { label: 'Previous surgery', value: fmt(record.previousSurgery) },
        { label: 'Current medications', value: fmt(record.currentMedications) },
        { label: 'Allergies', value: fmt(record.allergies) },
        { label: 'Psychiatric history', value: fmt(record.psychiatricHistory) },
        { label: 'Sleep pattern', value: fmt(record.sleepPattern) },
        { label: 'Appetite', value: fmt(record.appetite) },
        { label: 'Mental health assessment', value: fmt(record.mentalHealthAssessment) },
        { label: "Doctor's observations", value: fmt(record.doctorObservations) },
        { label: 'Emergency medical notes', value: fmt(record.emergencyMedicalNotes) },
      ],
    },
    {
      title: '5. Treatment and Counselling Records',
      fields: [
        { label: 'Initial assessment date', value: fmt(record.initialAssessmentDate) },
        { label: 'Individual counselling sessions', value: fmt(record.individualCounsellingSessions) },
        { label: 'Family counselling sessions', value: fmt(record.familyCounsellingSessions) },
        { label: 'Psychiatrist consultation', value: fmt(record.psychiatristConsultation) },
        { label: 'General physician consultation', value: fmt(record.generalPhysicianConsultation) },
        { label: 'Daily progress report', value: fmt(record.dailyProgressReport) },
        { label: 'Behavioural observations', value: fmt(record.behaviouralObservations) },
        { label: 'Treatment plan', value: fmt(record.treatmentPlan) },
        { label: 'Medication records', value: fmt(record.medicationRecords) },
        { label: 'Recovery progress', value: fmt(record.recoveryProgress) },
      ],
    },
    {
      title: '6. Discharge Information',
      fields: [
        { label: 'Discharge Date', value: fmt(record.dischargeDate) },
        { label: 'Total Treatment Days', value: fmt(record.totalTreatmentDays) },
        { label: 'Discharge Status', value: fmt(record.dischargeStatus) },
        { label: 'Reason for Discharge', value: fmt(record.reasonForDischarge) },
        { label: "Counsellor's Final Remarks", value: fmt(record.counsellorFinalRemarks) },
        { label: "Doctor's Final Remarks", value: fmt(record.doctorFinalRemarks) },
        { label: 'Follow-up Appointment Date', value: fmt(record.followUpAppointmentDate) },
        { label: 'Aftercare Plan', value: fmt(record.aftercarePlan) },
        { label: 'Family Handover Details', value: fmt(record.familyHandoverDetails) },
      ],
    },
  ];
}

export function buildAdmissionTextDocument(
  record: PatientAdmissionDetailView,
): Buffer {
  const sections = buildAdmissionExportSections(record);
  const lines: string[] = [
    '====================================================================',
    'BOLPUR SHANTI FOUNDATION — CONFIDENTIAL PATIENT ADMISSION RECORD',
    '====================================================================',
    `Patient Full Name : ${record.patientName}`,
    `Patient ID        : ${record.patientId}`,
    `Admission Date    : ${record.admissionDate}`,
    `Exported At (UTC) : ${new Date().toISOString()}`,
    '',
  ];

  for (const section of sections) {
    lines.push('--------------------------------------------------------------------');
    lines.push(section.title.toUpperCase());
    lines.push('--------------------------------------------------------------------');
    for (const field of section.fields) {
      lines.push(`${field.label}: ${field.value}`);
    }
    lines.push('');
  }

  return Buffer.from(lines.join('\r\n'), 'utf8');
}

export function buildAdmissionCsvDocument(
  record: PatientAdmissionDetailView,
): Buffer {
  const sections = buildAdmissionExportSections(record);
  const header = ['Section', 'Field', 'Value'].map(escapeCsvCell).join(',');
  const rows: string[] = [header];
  for (const section of sections) {
    for (const field of section.fields) {
      rows.push(
        [section.title, field.label, field.value].map(escapeCsvCell).join(','),
      );
    }
  }
  return Buffer.from(`${UTF8_BOM}${rows.join('\r\n')}\r\n`, 'utf8');
}

function stripXmlControlChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      out += raw[i];
    }
  }
  return out;
}

function escapeXml(raw: string): string {
  return stripXmlControlChars(raw)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function makeWordParagraph(
  text: string,
  options?: { bold?: boolean; sizeHalfPt?: number; spacingAfter?: number },
): string {
  const rPr = `<w:rPr>${options?.bold ? '<w:b/>' : ''}${
    options?.sizeHalfPt ? `<w:sz w:val="${options.sizeHalfPt}"/>` : '<w:sz w:val="21"/>'
  }</w:rPr>`;
  const pPr = `<w:pPr><w:spacing w:after="${options?.spacingAfter ?? 80}"/></w:pPr>`;
  const lines = text.split(/\r?\n/);
  const runs = lines
    .map(
      (line, idx) =>
        `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escapeXml(line)}</w:t>`,
    )
    .join('');
  return `<w:p>${pPr}<w:r>${rPr}${runs}</w:r></w:p>`;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const compressed = deflateRawSync(entry.content);
    const sum = crc32(entry.content);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(sum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(sum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, compressed);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

/**
 * Generates a valid OpenXML Word (.docx) document containing all 6 admission sections.
 */
export function buildAdmissionDocxDocument(
  record: PatientAdmissionDetailView,
): Buffer {
  const sections = buildAdmissionExportSections(record);
  const paragraphs: string[] = [
    makeWordParagraph(
      'Bolpur Shanti Foundation — Confidential Patient Admission Record',
      { bold: true, sizeHalfPt: 30, spacingAfter: 120 },
    ),
    makeWordParagraph(
      `Patient Full Name: ${record.patientName}   |   Patient ID: ${record.patientId}   |   Admission Date: ${record.admissionDate}`,
      { bold: true, sizeHalfPt: 22, spacingAfter: 180 },
    ),
  ];

  for (const section of sections) {
    paragraphs.push(
      makeWordParagraph(section.title, {
        bold: true,
        sizeHalfPt: 25,
        spacingAfter: 100,
      }),
    );
    for (const field of section.fields) {
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:after="70"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          `${field.label}: `,
        )}</w:t></w:r><w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          field.value,
        )}</w:t></w:r></w:p>`,
      );
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr/>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return createZipBuffer([
    { name: '[Content_Types].xml', content: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(relsXml, 'utf8') },
    { name: 'word/document.xml', content: Buffer.from(documentXml, 'utf8') },
  ]);
}
