import { Module } from '@nestjs/common';
import { FinanceEmailController } from './finance-email.controller.js';
import { FinanceEmailService } from './finance-email.service.js';
import { FinanceStatementsController } from './finance-statements.controller.js';
import { FinanceStatementsService } from './finance-statements.service.js';
import { FinanceController } from './finance.controller.js';
import { FinanceService } from './finance.service.js';
import { GithubActionsDispatchService } from './github-actions-dispatch.service.js';
import { ResendWebhookController } from './resend-webhook.controller.js';

@Module({
  controllers: [
    FinanceController,
    FinanceStatementsController,
    FinanceEmailController,
    ResendWebhookController,
  ],
  providers: [
    FinanceService,
    FinanceStatementsService,
    FinanceEmailService,
    GithubActionsDispatchService,
  ],
  exports: [
    FinanceService,
    FinanceStatementsService,
    FinanceEmailService,
    GithubActionsDispatchService,
  ],
})
export class FinanceModule {}
