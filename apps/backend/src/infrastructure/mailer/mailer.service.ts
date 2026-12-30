import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { MailConfigService } from './mail-config.service.js';
import {
  MAIL_TRANSPORT_PROVIDER,
  type MailTransportProvider,
} from './mail-transport.interface.js';
import { ResendMailProvider } from './resend-mail.provider.js';
import { SmtpMailProvider } from './smtp-mail.provider.js';

export const MAX_STATEMENT_EMAIL_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export interface GuardianStatementEmailContentInput {
  recipientName: string;
  statementNumber: string;
  periodLabel: string;
  isFinalSettlement: boolean;
}

/**
 * Generates privacy-safe, neutral guardian statement copy (no clinical details, room numbers,
 * INR balances, or private storage URLs in the email body).
 */
export function buildGuardianStatementEmailContent(
  input: GuardianStatementEmailContentInput,
): { subject: string; text: string; html: string } {
  const guardianGreetingName = input.recipientName.trim() || 'Parent / Guardian';
  const safeRecipient = escapeHtml(guardianGreetingName);
  const safeStmt = escapeHtml(input.statementNumber);
  const safePeriod = escapeHtml(input.periodLabel);
  const kindLabel = input.isFinalSettlement
    ? 'Final Settlement Account Statement'
    : 'Monthly Account Statement';

  const subject = `${kindLabel} Available — Bolpur Shanti Foundation (Ref: ${input.statementNumber})`;
  const text = [
    `Dear ${guardianGreetingName},`,
    '',
    `Please find attached the ${kindLabel.toLowerCase()} for your ward's account at Bolpur Shanti Foundation covering ${input.periodLabel}.`,
    `Statement Reference: ${input.statementNumber}`,
    '',
    'For privacy and security, summary balances and itemized ledger lines are included solely inside the attached PDF document.',
    'If you have any billing queries, please contact our administrative office.',
    '',
    'Warm regards,',
    'Bolpur Shanti Foundation',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; line-height: 1.6; color: #1A2423; max-width: 600px;">
      <h2 style="color: #1E5F5B; margin-bottom: 12px;">Bolpur Shanti Foundation</h2>
      <p>Dear ${safeRecipient},</p>
      <p>
        Please find attached the <strong>${escapeHtml(kindLabel)}</strong> for your ward's account covering the billing period
        <strong>${safePeriod}</strong>.
      </p>
      <p style="background: #F4F7F6; border-left: 4px solid #1E5F5B; padding: 10px 14px; border-radius: 4px;">
        <strong>Statement Reference:</strong> ${safeStmt}
      </p>
      <p style="font-size: 13px; color: #4A5D5B;">
        For confidentiality, account balances and transaction breakdowns are provided strictly inside the attached PDF statement.
        If you have any billing questions, please reply to this email or reach out to our administrative office.
      </p>
      <p style="margin-top: 20px; font-size: 14px;">
        Warm regards,<br />
        <strong>Bolpur Shanti Foundation</strong>
      </p>
    </div>
  `;

  return { subject, text, html };
}

export interface SuperAdminFinanceOverviewRow {
  patientName: string;
  patientId: string;
  admissionStatus: string;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  outstandingInr: number;
  advanceInr: number;
  balanceState: 'DUE' | 'ADVANCE' | 'SETTLED';
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function createDefaultTransport(config: MailConfigService): MailTransportProvider {
  if (config.provider === 'resend') {
    return new ResendMailProvider(config);
  }
  return new SmtpMailProvider(config);
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly config: MailConfigService;
  private readonly transport: MailTransportProvider;

  constructor(
    @Optional() config?: MailConfigService,
    @Optional()
    @Inject(MAIL_TRANSPORT_PROVIDER)
    transport?: MailTransportProvider,
  ) {
    this.config = config ?? new MailConfigService();
    this.transport = transport ?? createDefaultTransport(this.config);
  }

  /**
   * Sends a single-use password reset link to an administrator.
   */
  async sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
    const safeUrl = escapeHtml(resetUrl);

    const result = await this.transport.send({
      from: this.config.mailFrom,
      to,
      ...(this.config.mailReplyTo ? { replyTo: this.config.mailReplyTo } : {}),
      subject: 'Password Reset Request — Bolpur Shanti Foundation Admin',
      tags: [{ name: 'category', value: 'auth' }],
      text: [
        'Bolpur Shanti Foundation — Administrative Portal',
        '',
        'A password reset was requested for your administrator account.',
        `Reset link (expires in 20 minutes, single use): ${resetUrl}`,
        '',
        'If you did not request this reset, you can safely ignore this email.',
      ].join('\n'),
      html: `
        <div style="font-family: sans-serif; line-height: 1.5; color: #1A2423;">
          <h2>Password Reset Request</h2>
          <p>A password reset was requested for your Bolpur Shanti Foundation administrator account.</p>
          <p>
            <a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#1E5F5B;color:#ffffff;text-decoration:none;border-radius:6px;">
              Reset Password
            </a>
          </p>
          <p style="font-size: 13px; color: #4A5D5B;">
            This link expires in 20 minutes and can only be used once.<br />
            If you did not request this reset, you can safely ignore this email.
          </p>
        </div>
      `,
    });

    this.logger.log(
      `Password reset email accepted by provider=${result.provider}${
        result.messageId ? ` id=${result.messageId}` : ''
      }`,
    );
  }

  /**
   * Alerts administrative staff that a new enquiry arrived without leaking
   * sensitive caller details (phone/message) in the email subject or body.
   */
  async sendNewEnquiryAlert(
    referenceCode: string,
    category: string,
    visitorReplyTo?: string,
  ): Promise<boolean> {
    const adminInboxUrl = `${this.config.appUrl.replace(/\/+$/, '')}/admin/enquiries`;
    const safeRef = escapeHtml(referenceCode);
    const safeCategory = escapeHtml(category);
    const safeAdminUrl = escapeHtml(adminInboxUrl);
    const effectiveReplyTo =
      visitorReplyTo && visitorReplyTo.trim().length > 0
        ? visitorReplyTo.trim()
        : this.config.mailReplyTo;

    try {
      const result = await this.transport.send({
        from: this.config.mailFrom,
        to: this.config.adminNotificationEmail,
        ...(effectiveReplyTo ? { replyTo: effectiveReplyTo } : {}),
        subject: `New ${category} Enquiry Received (${referenceCode})`,
        tags: [{ name: 'category', value: 'enquiry' }],
        text: [
          'Bolpur Shanti Foundation — Enquiry Notification',
          '',
          `Reference Code: ${referenceCode}`,
          `Category: ${category}`,
          '',
          `Please sign in to the Admin Portal to review and follow up confidentially: ${adminInboxUrl}`,
        ].join('\n'),
        html: `
          <div style="font-family: sans-serif; line-height: 1.5; color: #1A2423;">
            <h2>New Enquiry Received</h2>
            <p><strong>Reference Code:</strong> ${safeRef}</p>
            <p><strong>Category:</strong> ${safeCategory}</p>
            <p>
              For privacy protection, enquirer details are stored securely in the Admin Portal.
            </p>
            <p>
              <a href="${safeAdminUrl}" style="display:inline-block;padding:10px 18px;background:#1E5F5B;color:#ffffff;text-decoration:none;border-radius:6px;">
                Review in Admin Portal
              </a>
            </p>
          </div>
        `,
      });
      this.logger.log(
        `New enquiry alert accepted for ${referenceCode} via provider=${result.provider}${
          result.messageId ? ` id=${result.messageId}` : ''
        }`,
      );
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to send enquiry alert for ${referenceCode} via provider=${this.transport.providerName}: ${msg}`,
      );
      return false;
    }
  }

  /**
   * Notifies a staff user when an enquiry is assigned to them with the updated
   * status and a direct link to review the enquiry in the Admin Portal.
   * Never leaks caller phone/message details in email subject or body.
   */
  async sendEnquiryAssignedEmail(input: {
    to: string;
    assigneeName?: string | null;
    referenceCode: string;
    category: string;
    status: string;
    enquiryId: string;
  }): Promise<boolean> {
    const enquiryUrl = `${this.config.appUrl.replace(/\/+$/, '')}/admin/enquiries/${encodeURIComponent(input.enquiryId)}`;
    const readableStatus = input.status
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const greeting = input.assigneeName?.trim()
      ? `Hello ${input.assigneeName.trim()},`
      : 'Hello,';

    const safeGreeting = escapeHtml(greeting);
    const safeRef = escapeHtml(input.referenceCode);
    const safeCategory = escapeHtml(input.category);
    const safeStatus = escapeHtml(readableStatus);
    const safeUrl = escapeHtml(enquiryUrl);

    try {
      const result = await this.transport.send({
        from: this.config.mailFrom,
        to: input.to,
        ...(this.config.mailReplyTo ? { replyTo: this.config.mailReplyTo } : {}),
        subject: `Enquiry Assigned to You (${input.referenceCode}) — ${readableStatus}`,
        tags: [{ name: 'category', value: 'enquiry' }],
        text: [
          'Bolpur Shanti Foundation — Enquiry Assignment Notification',
          '',
          greeting,
          '',
          'An enquiry has been assigned to you for follow-up:',
          `Reference Code: ${input.referenceCode}`,
          `Category: ${input.category}`,
          `Current Status: ${readableStatus}`,
          '',
          `View enquiry in the Admin Portal: ${enquiryUrl}`,
        ].join('\n'),
        html: `
          <div style="font-family: sans-serif; line-height: 1.5; color: #1A2423;">
            <h2>Enquiry Assigned to You</h2>
            <p>${safeGreeting}</p>
            <p>An enquiry has been assigned to you in the Bolpur Shanti Foundation Admin Portal:</p>
            <p>
              <strong>Reference Code:</strong> ${safeRef}<br/>
              <strong>Category:</strong> ${safeCategory}<br/>
              <strong>Current Status:</strong> ${safeStatus}
            </p>
            <p>
              For privacy protection, enquirer details are stored securely inside the Admin Portal.
            </p>
            <p>
              <a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#1E5F5B;color:#ffffff;text-decoration:none;border-radius:6px;">
                View Enquiry
              </a>
            </p>
          </div>
        `,
      });
      this.logger.log(
        `Enquiry assignment email accepted for ${input.referenceCode} to ${input.to} via provider=${result.provider}${
          result.messageId ? ` id=${result.messageId}` : ''
        }`,
      );
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to send enquiry assignment email for ${input.referenceCode} to ${input.to}: ${msg}`,
      );
      return false;
    }
  }

  async sendGuardianStatementEmail(input: {
    to: string;
    recipientName: string;
    statementNumber: string;
    periodLabel: string;
    isFinalSettlement: boolean;
    pdfFilename: string;
    pdfBuffer: Buffer;
    idempotencyKey?: string;
  }): Promise<{ provider: 'resend' | 'smtp'; messageId?: string }> {
    if (input.pdfBuffer.byteLength > MAX_STATEMENT_EMAIL_ATTACHMENT_BYTES) {
      throw new Error(
        `Statement PDF attachment exceeds 5 MB email safety cap (${String(input.pdfBuffer.byteLength)} bytes).`,
      );
    }

    const { subject, text, html } = buildGuardianStatementEmailContent(input);
    return this.transport.send({
      from: this.config.mailFrom,
      to: input.to,
      ...(this.config.mailReplyTo ? { replyTo: this.config.mailReplyTo } : {}),
      subject,
      text,
      html,
      attachments: [
        {
          filename: input.pdfFilename,
          content: input.pdfBuffer,
          contentType: 'application/pdf',
        },
      ],
      ...(input.idempotencyKey
        ? { idempotencyKey: input.idempotencyKey }
        : {}),
      tags: [{ name: 'category', value: 'statement' }],
    });
  }

  async sendSuperAdminFinanceOverviewEmail(input: {
    recipients: string[];
    generatedAtIst: string;
    rows: readonly SuperAdminFinanceOverviewRow[];
    duesOnly?: boolean;
    summary: {
      activeCount: number;
      activeDueCount: number;
      activeDueTotalInr: number;
      activeAdvanceTotalInr: number;
      dischargedOutstandingCount: number;
      dischargedOutstandingTotalInr: number;
      dischargedAdvanceCount?: number;
      dischargedAdvanceTotalInr?: number;
      totalOutstandingCount?: number;
      totalOutstandingInr?: number;
    };
  }): Promise<{
    recipients: string[];
    provider: 'resend' | 'smtp';
    messageIds: string[];
  }> {
    const targets = [
      ...new Set(
        input.recipients
          .map((e) => e.trim())
          .filter((e) => e.length > 0),
      ),
    ];
    if (targets.length === 0 && this.config.adminNotificationEmail.trim()) {
      targets.push(this.config.adminNotificationEmail.trim());
    }
    if (targets.length === 0) {
      throw new Error(
        'No active SUPER_ADMIN email address or ADMIN_NOTIFICATION_EMAIL is configured.',
      );
    }

    const fmtInr = (n: number) =>
      `₹${n.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

    const formatBalanceLabel = (row: SuperAdminFinanceOverviewRow) => {
      if (row.outstandingInr > 0) {
        return `${fmtInr(row.outstandingInr)} Due`;
      }
      if (row.advanceInr > 0) {
        return `₹0.00 (Advance: ${fmtInr(row.advanceInr)})`;
      }
      return '₹0.00 (Settled)';
    };

    const duesOnly = input.duesOnly === true;
    const totalOutstandingCount =
      input.summary.totalOutstandingCount ??
      input.summary.activeDueCount + input.summary.dischargedOutstandingCount;
    const totalOutstandingInr =
      input.summary.totalOutstandingInr ??
      Math.round(
        (input.summary.activeDueTotalInr +
          input.summary.dischargedOutstandingTotalInr) *
          100,
      ) / 100;

    const reportHeading = duesOnly
      ? 'Outstanding Financial Dues Report (> ₹0)'
      : 'Patient Finance & Outstanding Settlements Report';
    const subject = `${reportHeading} — ${input.generatedAtIst} (Bolpur Shanti Foundation)`;

    const dischargedAdvanceCount = input.summary.dischargedAdvanceCount ?? 0;
    const dischargedAdvanceTotalInr =
      input.summary.dischargedAdvanceTotalInr ?? 0;

    const textLines = [
      `Bolpur Shanti Foundation — ${reportHeading}`,
      `Generated (IST): ${input.generatedAtIst}`,
      `Total Outstanding Dues: ${String(totalOutstandingCount)} patient(s) totaling ${fmtInr(totalOutstandingInr)}`,
      `Active Patients w/ Dues: ${String(input.summary.activeDueCount)} (${fmtInr(input.summary.activeDueTotalInr)}) | Total Active Patients: ${String(input.summary.activeCount)} | Active Advance Credit: ${fmtInr(input.summary.activeAdvanceTotalInr)}`,
      `Discharged w/ Pending Settlements: ${String(input.summary.dischargedOutstandingCount)} (${fmtInr(input.summary.dischargedOutstandingTotalInr)}) | Discharged w/ Advance Credit: ${String(dischargedAdvanceCount)} (${fmtInr(dischargedAdvanceTotalInr)})`,
      '',
      'Patient Name | Admission Status | Guardian Name | Guardian Phone | Outstanding Amount',
      '---',
      ...input.rows.map(
        (r) =>
          `${r.patientName} (${r.patientId}) | ${r.admissionStatus} | ${r.guardianName ?? '—'} | ${r.guardianPhoneNumber ?? '—'} | ${formatBalanceLabel(r)}`,
      ),
    ];

    const emptyMessage = duesOnly
      ? 'No patients currently have outstanding dues greater than ₹0.00.'
      : 'No patient records found.';

    const tableRowsHtml =
      input.rows.length === 0
        ? `<tr><td colspan="5" style="padding:14px;text-align:center;color:#4A5D5B;">${emptyMessage}</td></tr>`
        : input.rows
            .map((r) => {
              const dueStyle =
                r.outstandingInr > 0
                  ? 'color:#BA1A1A;font-weight:700;'
                  : r.advanceInr > 0
                    ? 'color:#1E5F5B;font-weight:600;'
                    : 'color:#4A5D5B;';
              return `
                <tr style="border-bottom:1px solid #E5ECEA;">
                  <td style="padding:10px 12px;font-weight:600;color:#1A2423;">
                    ${escapeHtml(r.patientName)}
                    <div style="font-size:11px;font-weight:400;color:#4A5D5B;">${escapeHtml(r.patientId)}</div>
                  </td>
                  <td style="padding:10px 12px;color:#1A2423;">${escapeHtml(r.admissionStatus)}</td>
                  <td style="padding:10px 12px;color:#1A2423;">${escapeHtml(r.guardianName ?? '—')}</td>
                  <td style="padding:10px 12px;color:#1A2423;white-space:nowrap;">${escapeHtml(r.guardianPhoneNumber ?? '—')}</td>
                  <td style="padding:10px 12px;text-align:right;white-space:nowrap;${dueStyle}">${escapeHtml(formatBalanceLabel(r))}</td>
                </tr>
              `;
            })
            .join('');

    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.5;color:#1A2423;max-width:780px;">
        <h2 style="color:#1E5F5B;margin:0 0 6px 0;">Bolpur Shanti Foundation — ${escapeHtml(reportHeading)}</h2>
        <p style="margin:0 0 14px 0;font-size:13px;color:#4A5D5B;">
          Generated on ${escapeHtml(input.generatedAtIst)} IST · Patients Reported: <strong>${String(input.rows.length)}</strong>
        </p>
        <div style="background:#F4F7F6;border:1px solid #D8E3E1;border-radius:8px;padding:12px 14px;margin-bottom:16px;font-size:13px;">
          <div><strong>Consolidated Outstanding Dues:</strong> <span style="color:#BA1A1A;font-weight:700;">${escapeHtml(fmtInr(totalOutstandingInr))}</span> (${String(totalOutstandingCount)} patient(s))</div>
          <div style="margin-top:4px;"><strong>Active Pending Dues:</strong> ${String(input.summary.activeDueCount)} (${escapeHtml(fmtInr(input.summary.activeDueTotalInr))}) &nbsp;|&nbsp; <strong>Total Active:</strong> ${String(input.summary.activeCount)} &nbsp;|&nbsp; <strong>Active Advances:</strong> ${escapeHtml(fmtInr(input.summary.activeAdvanceTotalInr))}</div>
          <div style="margin-top:4px;"><strong>Discharged with Pending Settlements:</strong> ${String(input.summary.dischargedOutstandingCount)} (${escapeHtml(fmtInr(input.summary.dischargedOutstandingTotalInr))}) &nbsp;|&nbsp; <strong>Discharged w/ Advance Credit:</strong> ${String(dischargedAdvanceCount)} (${escapeHtml(fmtInr(dischargedAdvanceTotalInr))})</div>
        </div>
        <table style="width:100%;border-collapse:collapse;border:1px solid #D8E3E1;font-size:13px;">
          <thead>
            <tr style="background:#1E5F5B;color:#FFFFFF;text-align:left;">
              <th style="padding:10px 12px;">Patient Name</th>
              <th style="padding:10px 12px;">Admission Status</th>
              <th style="padding:10px 12px;">Guardian Name</th>
              <th style="padding:10px 12px;">Guardian Phone</th>
              <th style="padding:10px 12px;text-align:right;">Outstanding Amount</th>
            </tr>
          </thead>
          <tbody>
            ${tableRowsHtml}
          </tbody>
        </table>
        <p style="margin-top:16px;font-size:12px;color:#4A5D5B;">
          Sent from the Bolpur Shanti Foundation Administrative Portal. Manage patient ledgers confidentially in Admin Finance.
        </p>
      </div>
    `;

    const messageIds: string[] = [];
    for (const email of targets) {
      const result = await this.transport.send({
        from: this.config.mailFrom,
        to: email,
        ...(this.config.mailReplyTo ? { replyTo: this.config.mailReplyTo } : {}),
        subject,
        text: textLines.join('\n'),
        html,
        tags: [{ name: 'category', value: 'finance_report' }],
      });
      if (result.messageId) {
        messageIds.push(result.messageId);
      }
    }

    this.logger.log(
      `Super Admin patient finance report sent recipients=${String(targets.length)} rows=${String(input.rows.length)} provider=${this.transport.providerName}`,
    );

    return {
      recipients: targets,
      provider: this.transport.providerName,
      messageIds,
    };
  }
}
