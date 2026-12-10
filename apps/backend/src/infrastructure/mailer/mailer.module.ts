import { Global, Module } from '@nestjs/common';
import { MailConfigService } from './mail-config.service.js';
import { MAIL_TRANSPORT_PROVIDER } from './mail-transport.interface.js';
import { MailerService } from './mailer.service.js';
import { ResendMailProvider } from './resend-mail.provider.js';
import { SmtpMailProvider } from './smtp-mail.provider.js';

@Global()
@Module({
  providers: [
    MailConfigService,
    {
      provide: MAIL_TRANSPORT_PROVIDER,
      inject: [MailConfigService],
      useFactory: (config: MailConfigService) => {
        if (config.provider === 'resend') {
          return new ResendMailProvider(config);
        }
        return new SmtpMailProvider(config);
      },
    },
    MailerService,
  ],
  exports: [MailerService, MailConfigService],
})
export class MailerModule {}
