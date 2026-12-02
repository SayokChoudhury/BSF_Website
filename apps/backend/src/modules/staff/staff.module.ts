import { Module } from '@nestjs/common';
import {
  AdminStaffController,
  PublicStaffController,
} from './staff.controller.js';
import { StaffService } from './staff.service.js';

@Module({
  controllers: [PublicStaffController, AdminStaffController],
  providers: [StaffService],
  exports: [StaffService],
})
export class StaffModule {}
