export type MailProviderType = 'resend' | 'smtp';

export interface MailMessage {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailSendResult {
  provider: MailProviderType;
  messageId?: string;
}

export interface MailTransportProvider {
  readonly providerName: MailProviderType;
  send(message: MailMessage): Promise<MailSendResult>;
}

export const MAIL_TRANSPORT_PROVIDER = Symbol('MAIL_TRANSPORT_PROVIDER');
