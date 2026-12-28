import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatInrPlain,
  formatInrWithSymbol,
  type CalculatedStatementSnapshot,
} from './financial-statement-calculator.util.js';
import { formatIstDateMedium } from './statement-period.util.js';

const FONT_WEIGHTS = [400, 500, 600, 700, 800] as const;
const SAFE_DATA_IMAGE_REGEX =
  /^data:image\/(?:jpeg|jpg|png|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i;

let cachedEmbeddedFontCss: string | null = null;
let cachedDefaultFaviconDataUri: string | null = null;

export function getDefaultFaviconDataUri(): string {
  if (cachedDefaultFaviconDataUri !== null) {
    return cachedDefaultFaviconDataUri;
  }
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(currentDir, '../../assets/default-favicon.ico'),
    resolve(currentDir, '../../../assets/default-favicon.ico'),
    resolve(currentDir, '../../../../assets/default-favicon.ico'),
    resolve(process.cwd(), 'assets/default-favicon.ico'),
    resolve(process.cwd(), 'apps/backend/assets/default-favicon.ico'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const bytes = readFileSync(candidate);
      cachedDefaultFaviconDataUri = `data:image/x-icon;base64,${bytes.toString('base64')}`;
      return cachedDefaultFaviconDataUri;
    }
  }
  cachedDefaultFaviconDataUri = '';
  return cachedDefaultFaviconDataUri;
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function resolveFontsDir(): string | null {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(currentDir, '../../assets/fonts'),
    resolve(currentDir, '../../../assets/fonts'),
    resolve(currentDir, '../../../../assets/fonts'),
    resolve(process.cwd(), 'assets/fonts'),
    resolve(process.cwd(), 'node_modules/@fontsource/inter/files'),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'inter-latin-400-normal.woff2'))) {
      return dir;
    }
  }
  return null;
}

/**
 * Loads bundled offline Inter WOFF2 subsets (including Latin-Ext U+20B9 Rupee glyph)
 * into @font-face data URIs so headless Chromium renders identically with zero network access.
 */
export function getEmbeddedInterFontCss(): string {
  if (cachedEmbeddedFontCss !== null) {
    return cachedEmbeddedFontCss;
  }

  const fontsDir = resolveFontsDir();
  if (!fontsDir) {
    cachedEmbeddedFontCss = '';
    return cachedEmbeddedFontCss;
  }

  const rules: string[] = [];
  for (const weight of FONT_WEIGHTS) {
    const latinPath = resolve(fontsDir, `inter-latin-${weight}-normal.woff2`);
    const latinExtPath = resolve(
      fontsDir,
      `inter-latin-ext-${weight}-normal.woff2`,
    );

    if (existsSync(latinExtPath)) {
      const b64 = readFileSync(latinExtPath).toString('base64');
      rules.push(`@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: ${weight};
  src: url('data:font/woff2;base64,${b64}') format('woff2');
  unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF;
}`);
    }

    if (existsSync(latinPath)) {
      const b64 = readFileSync(latinPath).toString('base64');
      rules.push(`@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: ${weight};
  src: url('data:font/woff2;base64,${b64}') format('woff2');
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}`);
    }
  }

  cachedEmbeddedFontCss = rules.join('\n');
  return cachedEmbeddedFontCss;
}

function resolveSafePhotoSrc(
  patientPhotoDataUri: string | null | undefined,
): { src: string; caption: string } | null {
  if (patientPhotoDataUri && SAFE_DATA_IMAGE_REGEX.test(patientPhotoDataUri)) {
    return {
      src: patientPhotoDataUri,
      caption: 'Patient Photograph',
    };
  }
  return null;
}

function resolveSafeFaviconSrc(
  faviconLogoDataUri: string | null | undefined,
): string {
  if (faviconLogoDataUri && SAFE_DATA_IMAGE_REGEX.test(faviconLogoDataUri)) {
    return faviconLogoDataUri;
  }
  const bundled = getDefaultFaviconDataUri();
  return bundled && SAFE_DATA_IMAGE_REGEX.test(bundled) ? bundled : '';
}

export interface CompiledStatementTemplates {
  html: string;
  headerTemplate: string;
  footerTemplate: string;
}

/**
 * Compiles the approved Stitch SF-REP-04 template with hermetic offline Inter fonts,
 * strict XSS HTML escaping, multi-page @page rules, favicon logo, and optional patient photo data URI.
 */
export function compileStatementHtml(input: {
  snapshot: CalculatedStatementSnapshot;
  patientPhotoDataUri?: string | null;
  faviconLogoDataUri?: string | null;
  authorityName?: string | null;
  authorityDesignation?: string | null;
  authoritySignatureDataUri?: string | null;
  documentWatermarkDataUri?: string | null;
  documentWatermarkOpacity?: number;
  mode?: 'pdf' | 'preview';
}): CompiledStatementTemplates {
  const {
    snapshot,
    patientPhotoDataUri,
    faviconLogoDataUri,
    authorityName: authorityName,
    authorityDesignation: authorityDesignation,
    authoritySignatureDataUri: authoritySignatureDataUri,
    documentWatermarkDataUri,
    documentWatermarkOpacity = 8,
    mode = 'pdf',
  } = input;
  const { totals, patient, period } = snapshot;

  const fontCss = getEmbeddedInterFontCss();
  const photo = resolveSafePhotoSrc(patientPhotoDataUri);
  const faviconSrc = resolveSafeFaviconSrc(faviconLogoDataUri);
  const safeAuthorityName =
    typeof authorityName === 'string' && authorityName.trim().length > 0
      ? authorityName.trim()
      : null;
  const safeAuthorityDesignation =
    typeof authorityDesignation === 'string' &&
      authorityDesignation.trim().length > 0
      ? authorityDesignation.trim()
      : null;
  const safeAuthoritySig =
    authoritySignatureDataUri &&
      SAFE_DATA_IMAGE_REGEX.test(authoritySignatureDataUri)
      ? authoritySignatureDataUri
      : null;
  const safeDocumentWatermark =
    documentWatermarkDataUri &&
    SAFE_DATA_IMAGE_REGEX.test(documentWatermarkDataUri)
      ? documentWatermarkDataUri
      : null;
  const safeWatermarkOpacity = Math.min(
    60,
    Math.max(
      0,
      Number.isFinite(documentWatermarkOpacity)
        ? Math.round(documentWatermarkOpacity)
        : 8,
    ),
  );
  const watermarkMarkup =
    safeDocumentWatermark && safeWatermarkOpacity > 0
      ? `<img class="document-watermark" src="${safeDocumentWatermark}" alt="">`
      : '';

  const generatedMedium = formatIstDateMedium(new Date(snapshot.generatedAtIso));
  const titleText = snapshot.isFinalSettlement
    ? 'Final Discharge Settlement Statement'
    : 'Patient Expense Report';

  const hasAdvance = totals.advanceCreditPaise > 0n;
  const hasOutstanding = totals.outstandingAmountPaise > 0n;
  const priorEpisodeAdvancePaise =
    totals.priorEpisodeAdvancePaise && totals.priorEpisodeAdvancePaise > 0n
      ? totals.priorEpisodeAdvancePaise
      : 0n;
  const hasPriorEpisodeAdvance = priorEpisodeAdvancePaise > 0n;
  const showPriorEpisodeAdvance =
    hasPriorEpisodeAdvance && totals.openingBalancePaise > 0n;
  const displayedPriorAdvancePaise =
    showPriorEpisodeAdvance ? totals.openingBalancePaise : 0n;
  const priorAdvanceHint =
    totals.openingBalancePaise === priorEpisodeAdvancePaise
      ? 'Carried forward from prior episode(s)'
      : 'Includes carry-over from prior episode(s)';
  const priorEpisodeDuePaise =
    totals.priorEpisodeDuePaise && totals.priorEpisodeDuePaise > 0n
      ? totals.priorEpisodeDuePaise
      : 0n;
  const hasPriorEpisodeDue = priorEpisodeDuePaise > 0n;
  const showPriorEpisodeDue =
    hasPriorEpisodeDue && totals.previousOutstandingPaise > 0n;
  const priorDueHint =
    totals.previousOutstandingPaise === priorEpisodeDuePaise
      ? 'Carried forward from prior episode(s)'
      : 'Includes carry-over from prior episode(s)';
  const episodeLabel = snapshot.episode
    ? `Episode #${snapshot.episode.episodeSequence} (${snapshot.episode.admissionDateIso} – ${snapshot.episode.dischargeDateIso ?? 'Ongoing'})`
    : null;
  const closingLabel = hasAdvance
    ? 'Closing Balance (Advance Credit ₹)'
    : hasOutstanding
      ? 'Closing Outstanding Due (₹)'
      : 'Closing Balance (₹)';
  const closingDisplay = hasAdvance
    ? formatInrPlain(totals.advanceCreditPaise)
    : hasOutstanding
      ? formatInrPlain(totals.outstandingAmountPaise)
      : '0.00';

  const receivedRowsHtml =
    snapshot.receivedEntries.length > 0
      ? snapshot.receivedEntries
        .map(
          (entry) => `
              <tr>
                <td>${escapeHtml(entry.dateDisplay)}</td>
                <td>${escapeHtml(entry.headLabel)}</td>
                <td>${escapeHtml(entry.details)}</td>
                <td class="num-col">${escapeHtml(entry.amountFormatted)}</td>
              </tr>`,
        )
        .join('')
      : `
              <tr>
                <td colspan="4" class="empty-cell">No completed payments, advances, or adjustments recorded during this period.</td>
              </tr>`;

  const expenseRowsHtml =
    snapshot.expenseEntries.length > 0
      ? snapshot.expenseEntries
        .map(
          (entry) => `
              <tr>
                <td>${escapeHtml(entry.dateDisplay)}</td>
                <td>${escapeHtml(entry.headLabel)}</td>
                <td>${escapeHtml(entry.details)}</td>
                <td class="num-col">${escapeHtml(entry.amountFormatted)}</td>
              </tr>`,
        )
        .join('')
      : `
              <tr>
                <td colspan="4" class="empty-cell">No charges, expenses, or refunds recorded during this period.</td>
              </tr>`;

  const safeStatementNumber = escapeHtml(snapshot.statementNumber);
  const safePatientName = escapeHtml(patient.patientName);
  const safePatientId = escapeHtml(patient.patientId);

  const headerTemplate = `
    <div style="width:100%;padding:0 10mm;font-family:'Inter',Arial,sans-serif;">
      <div style="height:4px;width:100%;background:linear-gradient(90deg,#0f766e 0%,#0d9488 45%,#2563eb 75%,#d97706 100%);"></div>
    </div>`;

  const footerTemplate = `
    <div style="width:100%;padding:0 10mm;font-family:'Inter',Arial,sans-serif;font-size:8.5px;color:#64748b;display:flex;justify-content:space-between;align-items:center;border-top:1px solid #cbd5e1;padding-top:4px;">
      <span>Bolpur Shanti Foundation &nbsp;|&nbsp; Form: SF-REP-04 &nbsp;|&nbsp; ${safeStatementNumber} (v${String(snapshot.versionNumber)})</span>
      <span>Confidential Record &nbsp;|&nbsp; Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
    </div>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(titleText)} — ${safePatientName} (${safeStatementNumber})</title>
  <style>
    ${fontCss}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page {
      size: A4 portrait;
      margin: ${mode === 'pdf' ? '14mm 10mm 16mm 10mm' : '12mm'};
    }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
      background: #ffffff;
      color: #1e293b;
      -webkit-font-smoothing: antialiased;
      ${mode === 'preview' ? 'padding: 16px; max-width: 820px; margin: 0 auto;' : ''}
    }
    .document-watermark {
      position: fixed;
      z-index: 0;
      left: 50%;
      top: 50%;
      width: min(73vw, 165mm);
      height: min(64vh, 210mm);
      object-fit: contain;
      object-position: center;
      transform: translate(-50%, -50%);
      opacity: ${String(safeWatermarkOpacity / 100)};
      pointer-events: none;
    }
    .page-root {
      position: relative;
      z-index: 1;
      width: 100%;
      background: transparent;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: linear-gradient(135deg, #f0fdfa 0%, #eff6ff 100%);
      border: 1px solid #99f6e4;
      border-radius: 10px;
      padding: 12px 16px;
      margin-bottom: 14px;
    }
    .brand-left { display: flex; align-items: center; gap: 12px; }
    .logo-circle {
      width: 50px;
      height: 50px;
      border-radius: 50%;
      background: #ffffff;
      border: 1.5px solid #0f766e;
      color: #0f766e;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.04em;
      overflow: hidden;
      flex-shrink: 0;
    }
    .logo-img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
      padding: 4px;
    }
    .brand-text h1 {
      font-size: 17px;
      font-weight: 800;
      color: #0f766e;
      letter-spacing: 0.03em;
      line-height: 1.2;
    }
    .brand-text .subtitle { font-size: 10.5px; color: #1e293b; margin-top: 2px; font-weight: 600; }
    .brand-text .location { font-size: 9.5px; color: #475569; margin-top: 2px; }${photo
      ? `
    .centre-media-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      background: #ffffff;
      border: 1.5px dashed #0d9488;
      border-radius: 8px;
      padding: 4px;
      flex-shrink: 0;
    }
    .campus-photo {
      width: 136px;
      height: 66px;
      object-fit: cover;
      display: block;
      border-radius: 5px;
    }
    .media-caption {
      font-size: 8px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #0f766e;
      margin-top: 3px;
    }`
      : ''
    }
    .report-title-block {
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 8px;
    }
    .report-title-block h2 { font-size: 19px; font-weight: 800; color: #0f172a; line-height: 1.2; }
    .report-meta { font-size: 10px; color: #475569; margin-top: 4px; }
    .period-pill {
      background: #fef3c7;
      color: #b45309;
      border: 1px solid #fcd34d;
      font-size: 9.5px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 999px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      white-space: nowrap;
    }
    .section-block { margin-bottom: 12px; }
    .section-keep { break-inside: avoid; page-break-inside: avoid; }
    .section-bar {
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      padding: 5px 10px;
      border-radius: 5px 5px 0 0;
    }
    .bar-teal { background: linear-gradient(90deg, #0f766e, #0d9488); }
    .bar-emerald { background: linear-gradient(90deg, #15803d, #16a34a); }
    .bar-blue { background: linear-gradient(90deg, #1e40af, #2563eb); }
    .bar-amber { background: linear-gradient(90deg, #b45309, #d97706); }
    .info-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .info-table td {
      border: 1px solid #99f6e4;
      background-color: #f0fdfa;
      padding: 7px 9px;
      vertical-align: top;
    }
    .info-table-sub { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .info-table-sub td {
      width: 33.333%;
      border: 1px solid #99f6e4;
      border-top: none;
      background-color: #f0fdfa;
      padding: 7px 9px;
      vertical-align: top;
    }
    .field-label {
      display: block;
      font-size: 9px;
      color: #0f766e;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-bottom: 2px;
    }
    .field-value { display: block; font-size: 11px; color: #0f172a; font-weight: 700; word-break: break-word; }
    .advance-cell { background-color: #ecfdf5 !important; border-color: #6ee7b7 !important; }
    .advance-value { color: #047857 !important; }
    .due-cell { background-color: #fef2f2 !important; border-color: #fecaca !important; }
    .due-value { color: #b91c1c !important; }
    .field-hint { display: block; font-size: 8.5px; font-weight: 500; color: #475569; margin-top: 2px; }
    .entries-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .entries-table thead { display: table-header-group; }
    .entries-table tbody tr { break-inside: avoid; page-break-inside: avoid; }
    .entries-table thead th { font-size: 10px; font-weight: 700; text-align: left; padding: 5px 8px; }
    .entries-table thead th.num-col,
    .entries-table tbody td.num-col { text-align: right; font-variant-numeric: tabular-nums; }
    .entries-table tbody td {
      padding: 5px 8px;
      font-size: 10px;
      color: #0f172a;
      vertical-align: middle;
      word-break: break-word;
    }
    .empty-cell { color: #64748b !important; font-style: italic; text-align: center; padding: 8px !important; }
    .received-table thead th { background-color: #dcfce7; color: #14532d; border: 1px solid #86efac; }
    .received-table tbody td { border: 1px solid #bbf7d0; }
    .received-table tbody tr:nth-child(even) { background-color: #f0fdf4; }
    .received-table tbody td.num-col { font-weight: 700; color: #15803d; }
    .expense-table thead th { background-color: #dbeafe; color: #1e3a8a; border: 1px solid #93c5fd; }
    .expense-table tbody td { border: 1px solid #bfdbfe; }
    .expense-table tbody tr:nth-child(even) { background-color: #eff6ff; }
    .expense-table tbody td.num-col { font-weight: 700; color: #1e40af; }
    .col-date { width: 14%; }
    .col-head { width: 26%; }
    .col-details { width: 44%; }
    .col-amount { width: 16%; }
    .totals-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .totals-table td { width: 25%; border: 1px solid #fcd34d; padding: 9px 10px; vertical-align: middle; }
    .total-cell-received { background-color: #f0fdf4; }
    .total-cell-expense { background-color: #eff6ff; }
    .total-cell-refund { background-color: #fff1f2; }
    .total-cell-balance { background-color: #fef3c7; }
    .total-label {
      display: block;
      font-size: 9.5px;
      color: #475569;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-bottom: 3px;
    }
    .total-value { display: block; font-size: 14px; font-weight: 800; font-variant-numeric: tabular-nums; }
    .val-received { color: #15803d; }
    .val-expense { color: #1e40af; }
    .val-refund { color: #be123c; }
    .val-balance { color: #b45309; }
    .balance-hint { display: block; font-size: 8.5px; color: #92400e; margin-top: 2px; }
    .footer-area { margin-top: 14px; break-inside: avoid; page-break-inside: avoid; }
    .sign-divider { border: none; border-top: 1.5px solid #cbd5e1; margin-bottom: 12px; }${safeAuthoritySig || safeAuthorityName || safeAuthorityDesignation
      ? `
    .authority-sign-block {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      margin-top: 18px;
      margin-bottom: 10px;
    }${safeAuthoritySig
        ? `
    .authority-sig-img {
      max-width: 170px;
      max-height: 54px;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
      margin-bottom: 4px;
    }`
        : ''
      }${safeAuthorityName
        ? `
    .authority-name {
      font-size: 11px;
      font-weight: 700;
      color: #0f172a;
      letter-spacing: 0.02em;
    }`
        : ''
      }${safeAuthorityDesignation
        ? `
    .authority-designation {
      font-size: 10px;
      font-weight: 600;
      color: #475569;
      margin-top: 1px;
      letter-spacing: 0.01em;
    }`
        : ''
      }`
      : ''
    }
    .auth-block { display: flex; flex-direction: column; align-items: center; text-align: center; margin-bottom: 10px; }
    .sig-role { font-size: 11px; font-weight: 700; color: #0f766e; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 3px; }
    .org-address { font-size: 10.5px; font-weight: 600; color: #0f172a; }
    .confidential { font-size: 9px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  ${watermarkMarkup}
  <div class="page-root">
    <header class="header section-keep">
      <div class="brand-left">
        <div class="logo-circle">${faviconSrc
      ? `<img class="logo-img" src="${faviconSrc}" alt="BSF">`
      : 'BSF'
    }</div>
        <div class="brand-text">
          <h1>BOLPUR SHANTI FOUNDATION</h1>
          <div class="subtitle">De-addiction &amp; Rehabilitation Centre &nbsp;|&nbsp; Estd. 2018</div>
          <div class="location">Bolpur, Birbhum, West Bengal, India</div>
        </div>
      </div>${photo
      ? `
      <div class="centre-media-box">
        <img class="campus-photo" src="${photo.src}" alt="${escapeHtml(photo.caption)}">
        <span class="media-caption">${escapeHtml(photo.caption)}</span>
      </div>`
      : ''
    }
    </header>

    <section class="report-title-block section-keep">
      <div>
        <h2>${escapeHtml(titleText)}</h2>
        <div class="report-meta">
          Statement No: <strong>${safeStatementNumber}</strong> &nbsp;|&nbsp; Version: v${String(snapshot.versionNumber)} &nbsp;|&nbsp; Issued: ${escapeHtml(generatedMedium)} (IST) &nbsp;|&nbsp; Form code: SF-REP-04
        </div>
      </div>
      <span class="period-pill">${escapeHtml(period.pillLabel)}</span>
    </section>

    <section class="section-block section-keep">
      <div class="section-bar bar-teal">Patient / Account Information</div>
      <table class="info-table">
        <tbody>
          <tr>
            <td>
              <span class="field-label">Report period (From – To)</span>
              <span class="field-value">${escapeHtml(period.periodLabel)}</span>
            </td>
            <td>
              <span class="field-label">Patient name</span>
              <span class="field-value">${safePatientName}</span>
            </td>
            <td>
              <span class="field-label">Patient ID</span>
              <span class="field-value">${safePatientId}</span>
            </td>
            <td>
              <span class="field-label">Admission Status</span>
              <span class="field-value">${escapeHtml(patient.admissionStatus)}</span>
            </td>
          </tr>${episodeLabel
      ? `
          <tr>
            <td colspan="4" style="background-color:#f0fdfa;">
              <span class="field-label">Treatment Episode</span>
              <span class="field-value" style="color:#0f766e;">${escapeHtml(episodeLabel)}</span>
            </td>
          </tr>`
      : ''
    }
        </tbody>
      </table>
      <table class="info-table-sub">
        <tbody>
          <tr>
            <td class="${showPriorEpisodeDue ? 'due-cell' : ''}">
              <span class="field-label">Previous Outstanding (₹)</span>
              <span class="field-value ${showPriorEpisodeDue ? 'due-value' : ''}">${escapeHtml(formatInrWithSymbol(totals.previousOutstandingPaise))}</span>${showPriorEpisodeDue
      ? `<span class="field-hint">${escapeHtml(priorDueHint)}</span>`
      : ''
    }
            </td>
            <td>
              <span class="field-label">Current Total Expenses (₹)</span>
              <span class="field-value">${escapeHtml(formatInrWithSymbol(totals.pendingAmountPaise))}</span>
            </td>
            <td class="${showPriorEpisodeAdvance || hasAdvance ? 'advance-cell' : ''}">
              <span class="field-label">${showPriorEpisodeAdvance
      ? 'Previous Advance (₹)'
      : hasAdvance
        ? 'Advance Available (₹)'
        : 'Room / Bed No.'
    }</span>
              <span class="field-value ${showPriorEpisodeAdvance || hasAdvance ? 'advance-value' : ''}">${showPriorEpisodeAdvance
      ? escapeHtml(formatInrWithSymbol(displayedPriorAdvancePaise))
      : hasAdvance
        ? escapeHtml(formatInrWithSymbol(totals.advanceCreditPaise))
        : escapeHtml(patient.assignedRoomBedNo || 'Not Assigned')
    }</span>${showPriorEpisodeAdvance
      ? `<span class="field-hint">${escapeHtml(priorAdvanceHint)}</span>`
      : ''
    }
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="section-block">
      <div class="section-bar bar-emerald">Received Transaction Entries</div>
      <table class="entries-table received-table">
        <thead>
          <tr>
            <th class="col-date">Date</th>
            <th class="col-head">Payment Mode / Type</th>
            <th class="col-details">Details / Receipt No.</th>
            <th class="col-amount num-col">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>${receivedRowsHtml}</tbody>
      </table>
    </section>

    <section class="section-block">
      <div class="section-bar bar-blue">Expense &amp; Charge Report Entries</div>
      <table class="entries-table expense-table">
        <thead>
          <tr>
            <th class="col-date">Date</th>
            <th class="col-head">Expense / Charge Head</th>
            <th class="col-details">Details / Bill No.</th>
            <th class="col-amount num-col">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>${expenseRowsHtml}</tbody>
      </table>
    </section>

    <section class="section-block section-keep">
      <div class="section-bar bar-amber">Totals and Reconciliation</div>
      <table class="totals-table">
        <tbody>
          <tr>
            <td class="total-cell-received">
              <span class="total-label">Total Received (₹)</span>
              <span class="total-value val-received">${escapeHtml(formatInrPlain(totals.totalPaymentsPaise))}</span>
            </td>
            <td class="total-cell-expense">
              <span class="total-label">Total Period Charges (₹)</span>
              <span class="total-value val-expense">${escapeHtml(formatInrPlain(totals.totalChargesPaise))}</span>
            </td>
            <td class="total-cell-refund">
              <span class="total-label">REFUNDED (₹)</span>
              <span class="total-value val-refund">${escapeHtml(formatInrPlain(totals.refundsPaise))}</span>
            </td>
            <td class="total-cell-balance">
              <span class="total-label">${escapeHtml(closingLabel)}</span>
              <span class="total-value val-balance">${escapeHtml(closingDisplay)}</span>
              <span class="balance-hint">Opening + Received − Charges − Refunded</span>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <div class="footer-area">
      <hr class="sign-divider">${safeAuthoritySig || safeAuthorityName || safeAuthorityDesignation
      ? `
      <div class="authority-sign-block">${safeAuthoritySig
        ? `
        <img class="authority-sig-img" src="${safeAuthoritySig}" alt="Authority Signature">`
        : ''
      }${safeAuthorityName
        ? `
        <div class="authority-name">${escapeHtml(safeAuthorityName)}</div>`
        : ''
      }${safeAuthorityDesignation
        ? `
        <div class="authority-designation">${escapeHtml(safeAuthorityDesignation)}</div>`
        : ''
      }
      </div>`
      : ''
    }
      <div class="auth-block">
        <div class="sig-role">Authorised by</div>
        <div class="org-address">Bolpur Shanti Foundation, Bolpur, Birbhum - 731204, West Bengal</div>
      </div>
      <p class="confidential">
        Confidential financial statement – generated automatically for authorised guardians and staff only.
      </p>
    </div>
  </div>
</body>
</html>`;

  return { html, headerTemplate, footerTemplate };
}
