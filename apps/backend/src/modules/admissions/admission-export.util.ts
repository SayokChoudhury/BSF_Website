import { createZipBuffer, escapeXml } from '../../common/utils/ooxml-zip.util.js';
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
        { label: 'Patient Mobile Number', value: fmt(record.patientMobileNumber) },
        { label: 'Full Address', value: fmt(record.fullAddress) },
        { label: 'Occupation', value: fmt(record.occupation) },
        { label: 'Marital Status', value: fmt(record.maritalStatus) },
        { label: 'Guardian Name', value: fmt(record.guardianName) },
        { label: 'Guardian Phone Number', value: fmt(record.guardianPhoneNumber) },
        { label: 'Guardian Email Address', value: fmt(record.guardianEmail) },
      ],
    },
    {
      title: '2. Admission Information',
      fields: [
        { label: 'Admission Date', value: fmt(record.admissionDate) },
        { label: 'Admission Time', value: fmt(record.admissionTime) },
        { label: 'Referred By', value: fmt(record.referredBy) },
        { label: 'Admission Type', value: fmt(record.admissionType) },
        { label: 'Admission Status', value: fmt(record.admissionStatus) },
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
        { label: 'Reason for Discharge', value: fmt(record.reasonForDischarge) },
        { label: "Counsellor's Final Remarks", value: fmt(record.counsellorFinalRemarks) },
        { label: "Doctor's Final Remarks", value: fmt(record.doctorFinalRemarks) },
        { label: 'Follow-up Appointment Date', value: fmt(record.followUpAppointmentDate) },
        { label: 'Aftercare Plan', value: fmt(record.aftercarePlan) },
        { label: 'Family Handover Details', value: fmt(record.familyHandoverDetails) },
        ...(record.previousTreatmentPeriods &&
        record.previousTreatmentPeriods.length > 0
          ? [
              {
                label: 'Previous Treatment Periods',
                value: record.previousTreatmentPeriods
                  .map((p) => {
                    const extras: string[] = [];
                    if (
                      p.totalTreatmentDays !== null &&
                      p.totalTreatmentDays !== undefined
                    ) {
                      extras.push(`${p.totalTreatmentDays} days`);
                    }
                    if (p.reasonForDischarge) {
                      extras.push(`Reason: ${p.reasonForDischarge}`);
                    }
                    const suffix =
                      extras.length > 0 ? ` (${extras.join(', ')})` : '';
                    return `${p.admissionDate} to ${p.dischargeDate}${suffix}`;
                  })
                  .join('; '),
              },
            ]
          : []),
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
