import { Injectable } from '@nestjs/common';
import { getBackendEnv, type BackendEnv } from '../../config/env.schema.js';
import type { MailProviderType } from './mail-transport.interface.js';

export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  pass: string;
}

/**
 * Typed NestJS injectable wrapper over validated backend email configuration.
 */
@Injectable()
export class MailConfigService {
  private readonly env: BackendEnv;

  constructor() {
    this.env = getBackendEnv();
  }

  get provider(): MailProviderType {
    return this.env.MAIL_PROVIDER;
  }

  get resendApiKey(): string {
    return this.env.RESEND_API_KEY;
  }

  get resendDailySendLimit(): number {
    return this.env.RESEND_DAILY_SEND_LIMIT;
  }

  get resendWebhookSecret(): string {
    return this.env.RESEND_WEBHOOK_SECRET;
  }

  get mailFrom(): string {
    return this.env.MAIL_FROM;
  }

  get adminNotificationEmail(): string {
    return this.env.ADMIN_NOTIFICATION_EMAIL;
  }

  get mailReplyTo(): string | undefined {
    return this.env.MAIL_REPLY_TO;
  }

  get appUrl(): string {
    return this.env.APP_URL;
  }

  get smtp(): SmtpSettings {
    return {
      host: this.env.SMTP_HOST,
      port: this.env.SMTP_PORT ?? 587,
      user: this.env.SMTP_USER,
      pass: this.env.SMTP_PASS,
    };
  }
}
