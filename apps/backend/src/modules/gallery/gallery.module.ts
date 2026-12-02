import { Module } from '@nestjs/common';
import {
  AdminGalleryController,
  PublicGalleryController,
} from './gallery.controller.js';
import { GalleryService } from './gallery.service.js';

@Module({
  controllers: [PublicGalleryController, AdminGalleryController],
  providers: [GalleryService],
  exports: [GalleryService],
})
export class GalleryModule {}
