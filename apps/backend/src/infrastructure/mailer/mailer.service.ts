import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { MailConfigService } from './mail-config.service.js';
import {
  MAIL_TRANSPORT_PROVIDER,
  type MailTransportProvider,
} from './mail-transport.interface.js';
import { ResendMailProvider } from './resend-mail.provider.js';
import { SmtpMailProvider } from './smtp-mail.provider.js';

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
}
