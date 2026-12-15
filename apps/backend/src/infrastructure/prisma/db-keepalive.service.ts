import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { getBackendEnv } from '../../config/env.schema.js';
import { PrismaService } from './prisma.service.js';

const MS_PER_MINUTE = 60_000;

/**
 * Optional in-process PostgreSQL keepalive timer for 24/7 VPS deployments
 * backed by free-tier managed databases that pause on inactivity.
 * Disabled by default (`DB_KEEPALIVE_INTERVAL_MINUTES=0`).
 */
@Injectable()
export class DbKeepaliveService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DbKeepaliveService.name);
  private timer: NodeJS.Timeout | null = null;
  private isPinging = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    const env = getBackendEnv();
    if (env.NODE_ENV === 'test' || env.DB_KEEPALIVE_INTERVAL_MINUTES <= 0) {
      return;
    }

    const intervalMinutes = env.DB_KEEPALIVE_INTERVAL_MINUTES;
    this.timer = setInterval(() => {
      void this.runPing();
    }, intervalMinutes * MS_PER_MINUTE);
    this.timer.unref();

    this.logger.log(
      `In-process DB keepalive timer active every ${intervalMinutes} minute(s).`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runPing(): Promise<boolean> {
    if (this.isPinging) {
      return true;
    }

    this.isPinging = true;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`DB keepalive ping failed: ${msg}`);
      return false;
    } finally {
      this.isPinging = false;
    }
  }
}
