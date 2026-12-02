import { Module } from '@nestjs/common';
import {
  AdminFaqCategoriesController,
  AdminFaqsController,
  PublicFaqsController,
} from './faqs.controller.js';
import { FaqsService } from './faqs.service.js';

@Module({
  controllers: [
    PublicFaqsController,
    AdminFaqCategoriesController,
    AdminFaqsController,
  ],
  providers: [FaqsService],
  exports: [FaqsService],
})
export class FaqsModule {}
