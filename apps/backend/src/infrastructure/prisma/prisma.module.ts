import { Global, Module } from '@nestjs/common';
import { DbKeepaliveService } from './db-keepalive.service.js';
import { PrismaService } from './prisma.service.js';

@Global()
@Module({
  providers: [PrismaService, DbKeepaliveService],
  exports: [PrismaService, DbKeepaliveService],
})
export class PrismaModule {}
