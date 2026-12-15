import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { MailConfigService } from './mail-config.service.js';
import type {
  MailMessage,
  MailSendResult,
  MailTransportProvider,
} from './mail-transport.interface.js';

/**
 * Sends transactional email via Nodemailer SMTP (used locally with Mailpit
 * or optionally when MAIL_PROVIDER=smtp on environments permitting SMTP ports).
 */
@Injectable()
export class SmtpMailProvider implements MailTransportProvider {
  readonly providerName = 'smtp' as const;
  private readonly logger = new Logger(SmtpMailProvider.name);
  private readonly transporter: Transporter;

  constructor(private readonly config: MailConfigService) {
    const { host, port, user, pass } = this.config.smtp;
    const smtpHost = host.trim();
    const smtpUser = user.trim();
    const rawPass = pass.trim();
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
      port,
      secure: port === 465,
      requireTLS: port === 587,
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

  async send(message: MailMessage): Promise<MailSendResult> {
    const attachments =
      message.attachments && message.attachments.length > 0
        ? message.attachments.map((att) => ({
            filename: att.filename,
            content: att.content,
            contentType: att.contentType,
          }))
        : undefined;

    const info: unknown = await this.transporter.sendMail({
      from: message.from,
      to: message.to,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(attachments ? { attachments } : {}),
    });

    const messageId =
      typeof info === 'object' &&
      info !== null &&
      'messageId' in info &&
      typeof (info as { messageId?: unknown }).messageId === 'string'
        ? (info as { messageId: string }).messageId
        : undefined;

    return {
      provider: 'smtp',
      messageId,
    };
  }
}
