import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { getBackendEnv } from '../../config/env.schema.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly transporter: Transporter;
  private readonly mailFrom: string;
  private readonly adminNotificationEmail: string;
  private readonly appUrl: string;

  constructor() {
    const env = getBackendEnv();
    this.mailFrom = env.MAIL_FROM;
    this.adminNotificationEmail = env.ADMIN_NOTIFICATION_EMAIL;
    this.appUrl = env.APP_URL;

    const smtpHost = env.SMTP_HOST.trim();
    const smtpUser = env.SMTP_USER.trim();
    const rawPass = env.SMTP_PASS.trim();
    // Google App Passwords are displayed in 4-char space-separated groups;
    // strip spaces automatically for Gmail SMTP so copy-pasted App Passwords work.
    const smtpPass = smtpHost.toLowerCase().includes('gmail.com')
      ? rawPass.replace(/\s+/g, '')
      : rawPass;

    const hasCredentials = smtpUser.length > 0 && smtpPass.length > 0;
    if (smtpHost.toLowerCase().includes('gmail.com') && !hasCredentials) {
      this.logger.warn(
        'Gmail SMTP configured without SMTP_USER/SMTP_PASS; outgoing emails will fail until App Password credentials are set.',
      );
    }

    this.transporter = nodemailer.createTransport({
      host: smtpHost,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      requireTLS: env.SMTP_PORT === 587,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      ...(hasCredentials
        ? {
            auth: {
              user: smtpUser,
              pass: smtpPass,
            },
          }
        : {}),
    });
  }

  /**
   * Sends a single-use password reset link to an administrator.
   */
  async sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
    const safeUrl = escapeHtml(resetUrl);

    await this.transporter.sendMail({
      from: this.mailFrom,
      to,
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

    this.logger.log('Password reset email dispatched');
  }

  /**
   * Alerts administrative staff that a new enquiry arrived without leaking
   * sensitive caller details (phone/message) in the email subject or body.
   */
  async sendNewEnquiryAlert(
    referenceCode: string,
    category: string,
  ): Promise<boolean> {
    const adminInboxUrl = `${this.appUrl.replace(/\/+$/, '')}/admin/enquiries`;
    const safeRef = escapeHtml(referenceCode);
    const safeCategory = escapeHtml(category);
    const safeAdminUrl = escapeHtml(adminInboxUrl);

    try {
      await this.transporter.sendMail({
        from: this.mailFrom,
        to: this.adminNotificationEmail,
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
      this.logger.log(`New enquiry alert sent for ${referenceCode}`);
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to send enquiry alert for ${referenceCode}: ${msg}`);
      return false;
    }
  }
}
