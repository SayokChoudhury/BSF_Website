import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';
import { MailConfigService } from './mail-config.service.js';
import type {
  MailMessage,
  MailSendResult,
  MailTransportProvider,
} from './mail-transport.interface.js';

/**
 * Sends transactional email over HTTPS using the official Resend Node.js SDK.
 * Does not depend on SMTP ports (compatible with Railway Free/Hobby and GoDaddy VPS).
 */
@Injectable()
export class ResendMailProvider implements MailTransportProvider {
  readonly providerName = 'resend' as const;
  private readonly logger = new Logger(ResendMailProvider.name);
  private readonly client: Resend;

  constructor(private readonly config: MailConfigService) {
    const apiKey = this.config.resendApiKey.trim();
    if (!apiKey) {
      throw new Error(
        'RESEND_API_KEY is required when MAIL_PROVIDER=resend.',
      );
    }
    this.client = new Resend(apiKey);
  }

  async send(message: MailMessage): Promise<MailSendResult> {
    const { data, error } = await this.client.emails.send({
      from: message.from,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    });

    if (error) {
      const statusPart =
        'statusCode' in error && error.statusCode !== null
          ? ` status=${String(error.statusCode)}`
          : '';
      this.logger.error(
        `Resend API returned an error (${error.name}${statusPart}): ${error.message}`,
      );
      throw new Error(`Resend API error: ${error.message}`);
    }

    if (!data?.id) {
      this.logger.error(
        'Resend API succeeded without returning an email ID.',
      );
      throw new Error('Resend API did not return a message ID.');
    }

    return {
      provider: 'resend',
      messageId: data.id,
    };
  }
}
