import { Module } from '@nestjs/common';
import {
  AdminServicesController,
  PublicServicesController,
} from './services.controller.js';
import { ServicesService } from './services.service.js';

@Module({
  controllers: [PublicServicesController, AdminServicesController],
  providers: [ServicesService],
  exports: [ServicesService],
})
export class ServicesModule {}
