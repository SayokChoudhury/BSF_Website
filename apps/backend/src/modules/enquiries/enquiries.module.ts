import { Module } from '@nestjs/common';
import { AdminEnquiriesController } from './admin-enquiries.controller.js';
import { EnquiriesService } from './enquiries.service.js';
import { PublicEnquiriesController } from './public-enquiries.controller.js';

@Module({
  controllers: [PublicEnquiriesController, AdminEnquiriesController],
  providers: [EnquiriesService],
  exports: [EnquiriesService],
})
export class EnquiriesModule {}
