import { Module } from '@nestjs/common';

import { PlaywrightPdfRendererService } from '../modules/finance/playwright-pdf-renderer.service.js';
import { EmailCampaignProcessor } from './email-campaign.processor.js';
import {
  EmailDeliveryProcessor,
  WORKER_MAIL_TRANSPORT,
} from './email-delivery.processor.js';
import { InvoiceBatchProcessor } from './invoice-batch.processor.js';
import { ReconciliationProcessor } from './reconciliation.processor.js';
import { STATEMENT_ARTIFACT_STORAGE } from './statement-artifact-storage.interface.js';
import { StatementJobProcessor } from './statement-job.processor.js';
import { SupabaseStatementArtifactStorage } from './supabase-statement-storage.adapter.js';
import { WorkerPrismaService } from './worker-prisma.service.js';

@Module({
  providers: [
    WorkerPrismaService,
    PlaywrightPdfRendererService,
    InvoiceBatchProcessor,
    EmailCampaignProcessor,
    EmailDeliveryProcessor,
    ReconciliationProcessor,
    StatementJobProcessor,
    {
      provide: STATEMENT_ARTIFACT_STORAGE,
      useClass: SupabaseStatementArtifactStorage,
    },
    {
      provide: WORKER_MAIL_TRANSPORT,
      useValue: undefined,
    },
  ],
  exports: [
    WorkerPrismaService,
    PlaywrightPdfRendererService,
    InvoiceBatchProcessor,
    EmailCampaignProcessor,
    EmailDeliveryProcessor,
    ReconciliationProcessor,
    StatementJobProcessor,
    STATEMENT_ARTIFACT_STORAGE,
    WORKER_MAIL_TRANSPORT,
  ],
})
export class WorkerModule {}
