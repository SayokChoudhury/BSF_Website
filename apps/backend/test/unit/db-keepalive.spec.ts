import { ServiceUnavailableException } from '@nestjs/common';
import { vi } from 'vitest';
import { DbKeepaliveService } from '../../src/infrastructure/prisma/db-keepalive.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { HealthController } from '../../src/modules/health/health.controller.js';

describe('Step 62 — HealthController & DbKeepaliveService', () => {
  it('HealthController.check executes SELECT 1 and returns ok/db:up payload', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ '?column?': 1 }]);
    const controller = new HealthController({
      $queryRaw: queryRaw,
    } as unknown as PrismaService);

    const res = await controller.check();
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(res.status).toBe('ok');
    expect(res.db).toBe('up');
    expect(typeof res.timestamp).toBe('string');
  });

  it('HealthController.check throws 503 ServiceUnavailableException if DB query fails', async () => {
    const queryRaw = vi.fn().mockRejectedValue(new Error('DB paused'));
    const controller = new HealthController({
      $queryRaw: queryRaw,
    } as unknown as PrismaService);

    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException);
  });

  it('DbKeepaliveService.runPing returns true on success and false on error without throwing', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ '?column?': 1 }])
      .mockRejectedValueOnce(new Error('Connection timeout'));

    const service = new DbKeepaliveService({
      $queryRaw: queryRaw,
    } as unknown as PrismaService);

    await expect(service.runPing()).resolves.toBe(true);
    await expect(service.runPing()).resolves.toBe(false);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });
});
