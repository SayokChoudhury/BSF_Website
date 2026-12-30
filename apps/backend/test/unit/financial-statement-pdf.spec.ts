import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import type { Browser } from 'playwright';
import { describe, expect, it, vi } from 'vitest';
import {
  calculatePatientStatementSnapshot,
  formatInrWithSymbol,
  paiseToInrDecimalString,
  parseInrToPaise,
  type StatementLedgerEntryInput,
} from '../../src/modules/finance/financial-statement-calculator.util.js';
import { PlaywrightPdfRendererService } from '../../src/modules/finance/playwright-pdf-renderer.service.js';
import {
  formatIstDateDdMmYyyy,
  getCurrentCalendarMonthPeriod,
  getPreviousCalendarMonthPeriod,
  resolveStatementPeriod,
} from '../../src/modules/finance/statement-period.util.js';
import { compileStatementHtml } from '../../src/modules/finance/statement-template.util.js';

describe('Step 64 Milestone 4 — Decimal-Safe BigInt Calculator, IST Periods & SF-REP-04 HTML-to-PDF', () => {
  it('parses decimal INR strings to exact BigInt paise without IEEE-754 float drift', () => {
    const a = parseInrToPaise('0.10');
    const b = parseInrToPaise('0.20');
    expect(a + b).toBe(30n);
    expect(paiseToInrDecimalString(a + b)).toBe('0.30');

    expect(parseInrToPaise('123456.78')).toBe(12345678n);
    expect(parseInrToPaise('-4500.5')).toBe(-450050n);
    expect(parseInrToPaise('10.125')).toBe(1013n);
    expect(formatInrWithSymbol(12345678n)).toBe('₹ 1,23,456.78');
    expect(formatInrWithSymbol(-450050n)).toBe('-₹ 4,500.50');
  });

  it('resolves Asia/Kolkata (IST) previous month, leap year, custom & discharge boundaries accurately', () => {
    // Execution on 1 Jan 2027 08:00 IST (02:30 UTC) -> Previous month is Dec 2026
    const decPrev = getPreviousCalendarMonthPeriod(
      new Date('2027-01-01T02:30:00.000Z'),
    );
    expect(decPrev.billingYearMonth).toBe('2026-12');
    expect(decPrev.periodStart.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(decPrev.periodEnd.toISOString()).toBe('2026-12-31T18:29:59.999Z');

    // Execution on 1 Mar 2028 08:00 IST -> Leap Feb 2028 (29 days)
    const leapFeb = getPreviousCalendarMonthPeriod(
      new Date('2028-03-01T02:30:00.000Z'),
    );
    expect(leapFeb.billingYearMonth).toBe('2028-02');
    expect(leapFeb.periodEnd.toISOString()).toBe('2028-02-29T18:29:59.999Z');

    const currentFeb = getCurrentCalendarMonthPeriod(
      new Date('2028-02-15T18:45:00.000Z'),
    );
    expect(currentFeb.billingYearMonth).toBe('2028-02');
    expect(formatIstDateDdMmYyyy(new Date('2026-11-01T19:00:00.000Z'))).toBe(
      '02/11/2026',
    );

    const dischargePeriod = resolveStatementPeriod({
      preset: 'discharge_final',
      admissionDate: new Date('2026-11-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-11-28T00:00:00.000Z'),
      lastSettledCutoffAt: new Date('2026-11-20T18:29:59.999Z'),
    });
    expect(dischargePeriod.periodStart.toISOString()).toBe(
      '2026-11-20T18:30:00.000Z',
    );
    expect(dischargePeriod.periodEnd.toISOString()).toBe(
      '2026-11-28T18:29:59.999Z',
    );
  });

  it('calculates Opening, Received, Expenses, Advance & Closing Continuity identically across periods (Option A Wallet)', () => {
    const transactions: StatementLedgerEntryInput[] = [
      // Prior month (Oct 2026) -> Opening for Nov 2026 = 20000 - 5000 = +15000 INR
      {
        id: 't1',
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: '20000.00',
        transactionDate: new Date('2026-10-10T05:00:00.000Z'),
        transactionReason: 'Admission Deposit',
        paymentMethod: 'UPI',
        referenceNo: 'UPI-1',
        status: 'COMPLETED',
      },
      {
        id: 't2',
        transactionType: 'BILL',
        category: 'ROOM_BOARD',
        transactionAmountInr: '5000.00',
        transactionDate: new Date('2026-10-20T05:00:00.000Z'),
        transactionReason: 'October Boarding',
        paymentMethod: 'N_A',
        referenceNo: 'BL-1',
        status: 'COMPLETED',
      },
      // In period (Nov 2026)
      {
        id: 't3',
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '10000.00',
        transactionDate: new Date('2026-11-05T05:00:00.000Z'),
        transactionReason: 'Family Remittance',
        paymentMethod: 'BANK_TRANSFER',
        referenceNo: 'NEFT-2',
        status: 'COMPLETED',
      },
      {
        id: 't4',
        transactionType: 'EXPENSE',
        category: 'MEDICINE',
        transactionAmountInr: '3500.25',
        transactionDate: new Date('2026-11-12T05:00:00.000Z'),
        transactionReason: 'Pharmacy Bill',
        paymentMethod: 'N_A',
        referenceNo: 'PH-10',
        status: 'COMPLETED',
      },
      {
        id: 't5',
        transactionType: 'BILL',
        category: 'DOCTOR_VISIT',
        transactionAmountInr: '1500.00',
        transactionDate: new Date('2026-11-20T05:00:00.000Z'),
        transactionReason: 'Pending Psychiatric Review',
        paymentMethod: null,
        referenceNo: 'DR-20',
        status: 'PENDING',
      },
      // Cancelled must not affect balances
      {
        id: 't6',
        transactionType: 'BILL',
        category: 'OTHER',
        transactionAmountInr: '99999.00',
        transactionDate: new Date('2026-11-22T05:00:00.000Z'),
        transactionReason: 'Duplicate cancelled bill',
        paymentMethod: null,
        referenceNo: null,
        status: 'CANCELLED',
      },
    ];

    const novPeriod = resolveStatementPeriod({
      preset: 'previous_month',
      admissionDate: new Date('2026-10-10T00:00:00.000Z'),
      referenceDate: new Date('2026-12-01T02:30:00.000Z'),
    });

    const novSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202611-0001',
      patient: {
        patientName: 'Rohan Chatterjee',
        patientId: 'BSF-PAT-2026-0412',
        admissionDate: new Date('2026-10-10T00:00:00.000Z'),
        admissionStatus: 'Active',
        assignedRoomBedNo: 'Room 04',
        dischargeDate: null,
      },
      period: novPeriod,
      transactions,
    });

    expect(novSnap.totals.openingBalancePaise).toBe(1500000n);
    expect(novSnap.totals.totalPaymentsPaise).toBe(1000000n);
    expect(novSnap.totals.totalChargesPaise).toBe(500025n);
    // 15000 + 10000 - 5000.25 = +19999.75 INR credit
    expect(novSnap.totals.closingBalancePaise).toBe(1999975n);
    expect(novSnap.totals.advanceCreditPaise).toBe(1999975n);
    expect(novSnap.totals.outstandingAmountPaise).toBe(0n);
    expect(novSnap.totals.pendingAmountPaise).toBe(150000n);
    expect(novSnap.hasActivityInPeriodOrUnsettled).toBe(true);

    // Next month (Dec 2026) Opening must equal Nov Closing exactly & flag zero activity
    const decPeriod = resolveStatementPeriod({
      preset: 'current_month',
      admissionDate: new Date('2026-10-10T00:00:00.000Z'),
      referenceDate: new Date('2026-12-05T02:30:00.000Z'),
    });
    const decSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202612-0001',
      patient: {
        patientName: 'Rohan Chatterjee',
        patientId: 'BSF-PAT-2026-0412',
        admissionDate: new Date('2026-10-10T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        assignedRoomBedNo: 'Room 04',
        dischargeDate: new Date('2026-11-30T00:00:00.000Z'),
      },
      period: decPeriod,
      transactions,
    });
    expect(decSnap.totals.openingBalancePaise).toBe(
      novSnap.totals.closingBalancePaise,
    );
    expect(decSnap.hasActivityInPeriodOrUnsettled).toBe(false);
  });

  it('compiles SF-REP-04 HTML with embedded Rupee font, escaped XSS strings, conditional Advance tile & zero network URLs', () => {
    const period = getPreviousCalendarMonthPeriod(
      new Date('2026-12-01T02:30:00.000Z'),
    );
    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202611-0099',
      patient: {
        patientName: 'Aarav <script>alert(1)</script> Sen',
        patientId: 'BSF-PAT-2026-0099',
        admissionDate: new Date('2026-11-01T00:00:00.000Z'),
        admissionStatus: 'Active',
        assignedRoomBedNo: null,
        dischargeDate: null,
      },
      period,
      transactions: [
        {
          id: 'tx-1',
          transactionType: 'ADVANCE',
          category: 'ADMISSION_ADVANCE',
          transactionAmountInr: '12000.00',
          transactionDate: new Date('2026-11-02T05:00:00.000Z'),
          transactionReason: 'Initial <img src=x onerror=alert(1)>',
          paymentMethod: 'CASH',
          referenceNo: 'RC-01',
          status: 'COMPLETED',
        },
      ],
    });

    const compiled = compileStatementHtml({
      snapshot,
      // Attempt external unsafe URL -> must reject cleanly and omit patient photograph section
      patientPhotoDataUri: 'https://evil.example/ssrf.png',
      mode: 'pdf',
    });

    expect(compiled.html).toContain('Form code: SF-REP-04');
    expect(compiled.html).toContain('info-table-sub');
    expect(compiled.html).toContain('Current Total Expenses (₹)');
    expect(compiled.html).not.toContain('Pending Items (₹)');
    expect(compiled.html).toContain('REFUNDED (₹)');
    expect(compiled.html).toContain('Advance Available (₹)');
    expect(compiled.html).toContain('12,000.00');
    expect(compiled.html).toContain('data:font/woff2;base64,');
    expect(compiled.html).toContain('alt="BSF"');
    expect(compiled.html).not.toContain('centre-media-box');
    expect(compiled.html).not.toContain('Patient Photograph');
    expect(compiled.html).not.toContain('<script>alert(1)</script>');
    expect(compiled.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(compiled.html).not.toContain('https://evil.example');
    expect(compiled.footerTemplate).toContain('class="pageNumber"');
    expect(compiled.footerTemplate).toContain('class="totalPages"');
  });

  it('renders totals.totalChargesPaise (not pendingAmountPaise) under Current Total Expenses (HIGH-F7)', () => {
    const period = getPreviousCalendarMonthPeriod(
      new Date('2026-12-01T02:30:00.000Z'),
    );
    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202611-0099',
      patient: {
        patientName: 'Status Mismatch Check',
        patientId: 'BSF-PAT-2026-0099',
        admissionDate: new Date('2026-11-01T00:00:00.000Z'),
        dischargeDate: null,
        admissionStatus: 'Active',
        assignedRoomBedNo: null,
      },
      period,
      transactions: [
        {
          id: 'tx-bill-completed',
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '20000.00',
          transactionDate: new Date('2026-11-05T05:00:00.000Z'),
          transactionReason: 'Completed bill',
          paymentMethod: 'N_A',
          referenceNo: null,
          status: 'COMPLETED',
        },
        {
          id: 'tx-pay-pending',
          transactionType: 'PAYMENT',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '5000.00',
          transactionDate: new Date('2026-11-10T05:00:00.000Z'),
          transactionReason: 'Pending payment',
          paymentMethod: 'UPI',
          referenceNo: null,
          status: 'PENDING',
        },
      ],
    });
    const compiled = compileStatementHtml({ snapshot, mode: 'pdf' });
    const expensesMatch =
      /Current Total Expenses \(₹\)<\/span>\s*<span class="field-value">([^<]+)<\/span>/.exec(
        compiled.html,
      );
    expect(expensesMatch?.[1]).toContain('20,000.00');
    expect(expensesMatch?.[1]).not.toContain('5,000.00');
  });

  it('excludes REFUND transactions from Total Period Charges and displays them in REFUNDED (₹) under Totals and Reconciliation', () => {
    const period = getPreviousCalendarMonthPeriod(
      new Date('2026-12-01T02:30:00.000Z'),
    );
    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202611-0888',
      patient: {
        patientName: 'Refund Verification Patient',
        patientId: 'BSF-PAT-2026-0888',
        admissionDate: new Date('2026-11-01T00:00:00.000Z'),
        admissionStatus: 'Admitted',
        assignedRoomBedNo: 'B-02',
        dischargeDate: null,
      },
      period,
      transactions: [
        {
          id: 'tx-pay',
          transactionType: 'PAYMENT',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '10000.00',
          transactionDate: new Date('2026-11-03T05:00:00.000Z'),
          transactionReason: 'Initial Fee',
          paymentMethod: 'UPI',
          referenceNo: 'UPI-01',
          status: 'COMPLETED',
        },
        {
          id: 'tx-bill',
          transactionType: 'BILL',
          category: 'ROOM_BOARD',
          transactionAmountInr: '4000.00',
          transactionDate: new Date('2026-11-05T05:00:00.000Z'),
          transactionReason: 'Room Charge',
          paymentMethod: 'N_A',
          referenceNo: 'BL-01',
          status: 'COMPLETED',
        },
        {
          id: 'tx-refund',
          transactionType: 'REFUND',
          category: 'OTHER',
          transactionAmountInr: '1500.00',
          transactionDate: new Date('2026-11-10T05:00:00.000Z'),
          transactionReason: 'Excess Deposit Refund',
          paymentMethod: 'BANK_TRANSFER',
          referenceNo: 'REF-01',
          status: 'REFUNDED',
        },
      ],
    });

    expect(snapshot.totals.totalPaymentsPaise).toBe(1000000n);
    expect(snapshot.totals.totalChargesPaise).toBe(400000n);
    expect(snapshot.totals.refundsPaise).toBe(150000n);
    expect(snapshot.totals.closingBalancePaise).toBe(450000n);

    const compiled = compileStatementHtml({ snapshot, mode: 'preview' });
    expect(compiled.html).toContain('Total Period Charges (₹)');
    expect(compiled.html).toContain('4,000.00');
    expect(compiled.html).toContain('REFUNDED (₹)');
    expect(compiled.html).toContain('1,500.00');
    expect(compiled.html).toContain('Opening + Received − Charges − Refunded');
    expect(compiled.html).not.toContain('colspan="2"');
    expect(compiled.html).not.toContain('sub-breakdown');
    expect(compiled.html).not.toContain('Breakdown:');
    expect(compiled.html).not.toContain('authority-sign-block');

    const withAuthority = compileStatementHtml({
      snapshot,
      authorityName: 'Dr. Anirban Sen',
      authorityDesignation: 'Authority & Managing Trustee',
      authoritySignatureDataUri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      mode: 'preview',
    });
    expect(withAuthority.html).toContain('authority-sign-block');
    expect(withAuthority.html).toContain('authority-sig-img');
    expect(withAuthority.html).toContain('Dr. Anirban Sen');
    expect(withAuthority.html).toContain('authority-designation');
    expect(withAuthority.html).toContain('Authority &amp; Managing Trustee');
    expect(withAuthority.html.indexOf('authority-sig-img')).toBeLessThan(
      withAuthority.html.indexOf('Dr. Anirban Sen'),
    );
    expect(withAuthority.html.indexOf('Dr. Anirban Sen')).toBeLessThan(
      withAuthority.html.indexOf('Authority &amp; Managing Trustee'),
    );
    expect(
      withAuthority.html.indexOf('Authority &amp; Managing Trustee'),
    ).toBeLessThan(withAuthority.html.indexOf('Authorised by'));

    const withWatermark = compileStatementHtml({
      snapshot,
      documentWatermarkDataUri:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      documentWatermarkOpacity: 60,
      mode: 'preview',
    });
    expect(withWatermark.html).toContain('class="document-watermark"');
    expect(withWatermark.html).toContain('opacity: 0.6');
    expect(withWatermark.html).toContain('position: fixed');

    const withoutWatermark = compileStatementHtml({
      snapshot,
      documentWatermarkDataUri: null,
      mode: 'preview',
    });
    expect(withoutWatermark.html).not.toContain('class="document-watermark"');

    const onlyName = compileStatementHtml({
      snapshot,
      authorityName: 'Dr. Anirban Sen',
      authorityDesignation: null,
      authoritySignatureDataUri: null,
      mode: 'preview',
    });
    expect(onlyName.html).toContain('Dr. Anirban Sen');
    expect(onlyName.html).not.toContain('authority-sig-img');
    expect(onlyName.html).not.toContain('authority-designation');

    const onlyDesignation = compileStatementHtml({
      snapshot,
      authorityName: null,
      authorityDesignation: 'Secretary',
      authoritySignatureDataUri: null,
      mode: 'preview',
    });
    expect(onlyDesignation.html).toContain('authority-sign-block');
    expect(onlyDesignation.html).toContain('Secretary');
    expect(onlyDesignation.html).not.toContain('authority-name');
  });

  it('serializes Playwright PDF generation (CONCURRENCY=1), enforces SSRF route abort & cleans temp files', async () => {
    const period = getPreviousCalendarMonthPeriod(
      new Date('2026-12-01T02:30:00.000Z'),
    );
    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202611-0777',
      patient: {
        patientName: 'Synthetic Patient',
        patientId: 'BSF-PAT-2026-0777',
        admissionDate: new Date('2026-11-01T00:00:00.000Z'),
        admissionStatus: 'Active',
        assignedRoomBedNo: null,
        dischargeDate: null,
      },
      period,
      transactions: [],
    });

    const routeHandlers: Array<
      (route: {
        request(): { url(): string };
        continue(): Promise<void>;
        abort(reason?: string): Promise<void>;
      }) => Promise<void>
    > = [];
    let activeRenders = 0;
    let maxConcurrent = 0;

    const fakePdfPayload = Buffer.from('%PDF-1.4\nSynthetic PDF Body\n%%EOF');
    const mockBrowser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => ({
          route: vi.fn(async (_pattern, handler) => {
            routeHandlers.push(handler);
          }),
          setContent: vi.fn(async () => {
            activeRenders += 1;
            maxConcurrent = Math.max(maxConcurrent, activeRenders);
            await new Promise((r) => setTimeout(r, 15));
          }),
          pdf: vi.fn(async ({ path }: { path: string }) => {
            await writeFile(path, fakePdfPayload);
            activeRenders -= 1;
          }),
        })),
        close: vi.fn(async () => undefined),
      })),
      close: vi.fn(async () => undefined),
    } as unknown as Browser;

    const renderer = new PlaywrightPdfRendererService(async () => mockBrowser);

    const [a1, a2] = await Promise.all([
      renderer.renderStatementPdfToTempFile({ snapshot }),
      renderer.renderStatementPdfToTempFile({ snapshot }),
    ]);

    expect(maxConcurrent).toBe(1);
    const expectedHash = createHash('sha256')
      .update(fakePdfPayload)
      .digest('hex');
    expect(a1.sha256Checksum).toBe(expectedHash);
    expect(a1.fileSizeBytes).toBe(fakePdfPayload.length);
    expect(existsSync(a1.pdfPath)).toBe(true);

    // Verify SSRF route filter blocks http/https while permitting data: URIs
    const continueFn = vi.fn(async () => undefined);
    const abortFn = vi.fn(async () => undefined);
    await routeHandlers[0]({
      request: () => ({ url: () => 'http://169.254.169.254/latest/meta-data/' }),
      continue: continueFn,
      abort: abortFn,
    });
    expect(abortFn).toHaveBeenCalledWith('blockedbyclient');
    await routeHandlers[0]({
      request: () => ({ url: () => 'data:font/woff2;base64,AAAA' }),
      continue: continueFn,
      abort: abortFn,
    });
    expect(continueFn).toHaveBeenCalledTimes(1);

    await a1.cleanup();
    await a2.cleanup();
    expect(existsSync(a1.pdfPath)).toBe(false);
    expect(existsSync(a2.pdfPath)).toBe(false);
  });

  it('recomputes final SHA-256 and byte length after PDF optimization and rejects corrupt PDF payloads', async () => {
    const period = getPreviousCalendarMonthPeriod(
      new Date('2026-12-01T02:30:00.000Z'),
    );
    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202611-0888',
      patient: {
        patientName: 'Opt Test Patient',
        patientId: 'BSF-PAT-2026-0888',
        admissionDate: new Date('2026-11-01T00:00:00.000Z'),
        admissionStatus: 'Active',
        assignedRoomBedNo: null,
        dischargeDate: null,
      },
      period,
      transactions: [],
    });

    const rawPdf = Buffer.from(
      '%PDF-1.4\n% Unoptimized padding stream payload\n00000000000000000000\n%%EOF',
    );
    const optimizedPdf = Buffer.from('%PDF-1.4\n%Compact\n%%EOF');

    const mockBrowser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => ({
          route: vi.fn(async () => undefined),
          setContent: vi.fn(async () => undefined),
          pdf: vi.fn(async ({ path }: { path: string }) => {
            await writeFile(path, rawPdf);
          }),
        })),
        close: vi.fn(async () => undefined),
      })),
      close: vi.fn(async () => undefined),
    } as unknown as Browser;

    const optimizer = vi.fn(async (_inPath: string, outPath: string) => {
      await writeFile(outPath, optimizedPdf);
      return true;
    });

    const renderer = new PlaywrightPdfRendererService(
      async () => mockBrowser,
      optimizer,
    );
    const artifact = await renderer.renderStatementPdfToTempFile({ snapshot });
    try {
      expect(optimizer).toHaveBeenCalledTimes(1);
      expect(artifact.optimizedBy).toBe('custom');
      expect(artifact.fileSizeBytes).toBe(optimizedPdf.length);
      expect(artifact.sha256Checksum).toBe(
        createHash('sha256').update(optimizedPdf).digest('hex'),
      );
    } finally {
      await artifact.cleanup();
    }

    const corruptBrowser = {
      newContext: vi.fn(async () => ({
        newPage: vi.fn(async () => ({
          route: vi.fn(async () => undefined),
          setContent: vi.fn(async () => undefined),
          pdf: vi.fn(async ({ path }: { path: string }) => {
            await writeFile(path, Buffer.from('NOT_A_VALID_PDF_PAYLOAD_12345'));
          }),
        })),
        close: vi.fn(async () => undefined),
      })),
      close: vi.fn(async () => undefined),
    } as unknown as Browser;

    const corruptRenderer = new PlaywrightPdfRendererService(
      async () => corruptBrowser,
    );
    await expect(
      corruptRenderer.renderStatementPdfToTempFile({ snapshot }),
    ).rejects.toThrow(/missing %PDF- header/);
  });
});
