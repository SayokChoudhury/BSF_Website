import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { loadWorkerEnv } from './worker-env.js';

/**
 * Standalone Prisma Client service for off-VPS CLI workers (no HTTP server env required).
 */
@Injectable()
export class WorkerPrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const env = loadWorkerEnv();
    const adapter = new PrismaPg({
      connectionString: env.databaseUrl,
      connectionTimeoutMillis: 10000,
      max: env.pgPoolMax,
    });
    super({ adapter });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
