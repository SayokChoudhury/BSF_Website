import { Module } from '@nestjs/common';
import {
  AdminTestimonialsController,
  PublicTestimonialsController,
} from './testimonials.controller.js';
import { TestimonialsService } from './testimonials.service.js';

@Module({
  controllers: [PublicTestimonialsController, AdminTestimonialsController],
  providers: [TestimonialsService],
  exports: [TestimonialsService],
})
export class TestimonialsModule {}
