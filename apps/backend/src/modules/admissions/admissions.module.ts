import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { AdmissionArchiveLockService } from './admission-archive-lock.service.js';
import { AdmissionArchiveReconcileService } from './admission-archive-reconcile.service.js';
import { AdmissionArchiveService } from './admission-archive.service.js';
import { AdmissionEpisodesService } from './admission-episodes.service.js';
import { AdmissionsController } from './admissions.controller.js';
import { AdmissionsService } from './admissions.service.js';
import { PatientDeletionService } from './patient-deletion.service.js';

@Module({
  imports: [FinanceModule],
  controllers: [AdmissionsController],
  providers: [
    AdmissionsService,
    AdmissionArchiveLockService,
    AdmissionArchiveService,
    AdmissionArchiveReconcileService,
    AdmissionEpisodesService,
    PatientDeletionService,
  ],
  exports: [
    AdmissionsService,
    AdmissionArchiveLockService,
    AdmissionArchiveService,
    AdmissionEpisodesService,
    PatientDeletionService,
  ],
})
export class AdmissionsModule {}
