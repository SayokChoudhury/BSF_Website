import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { AdmissionArchiveService } from './admission-archive.service.js';
import { AdmissionsController } from './admissions.controller.js';
import { AdmissionsService } from './admissions.service.js';

@Module({
  imports: [FinanceModule],
  controllers: [AdmissionsController],
  providers: [AdmissionsService, AdmissionArchiveService],
  exports: [AdmissionsService, AdmissionArchiveService],
})
export class AdmissionsModule {}
