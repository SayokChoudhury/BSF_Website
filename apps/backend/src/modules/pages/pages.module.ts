import { Module } from '@nestjs/common';
import {
  AdminPagesController,
  AdminPreviewTokenController,
  PublicPagesController,
} from './pages.controller.js';
import { PagesService } from './pages.service.js';

@Module({
  controllers: [
    PublicPagesController,
    AdminPagesController,
    AdminPreviewTokenController,
  ],
  providers: [PagesService],
  exports: [PagesService],
})
export class PagesModule {}
