import { Module } from '@nestjs/common';
import {
  AdminBlogController,
  PublicBlogController,
} from './blog.controller.js';
import { BlogService } from './blog.service.js';

@Module({
  controllers: [PublicBlogController, AdminBlogController],
  providers: [BlogService],
  exports: [BlogService],
})
export class BlogModule {}
