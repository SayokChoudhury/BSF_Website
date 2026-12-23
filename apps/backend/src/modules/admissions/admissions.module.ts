import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { AdmissionArchiveReconcileService } from './admission-archive-reconcile.service.js';
import { AdmissionArchiveService } from './admission-archive.service.js';
import { AdmissionEpisodesService } from './admission-episodes.service.js';
import { AdmissionsController } from './admissions.controller.js';
import { AdmissionsService } from './admissions.service.js';

@Module({
  imports: [FinanceModule],
  controllers: [AdmissionsController],
  providers: [
    AdmissionsService,
    AdmissionArchiveService,
    AdmissionArchiveReconcileService,
    AdmissionEpisodesService,
  ],
  exports: [
    AdmissionsService,
    AdmissionArchiveService,
    AdmissionEpisodesService,
  ],
})
export class AdmissionsModule {}
