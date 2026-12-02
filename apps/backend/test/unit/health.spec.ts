import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../../src/modules/health/health.controller.js';

describe('HealthController', () => {
  it('returns ok and db: up when database query succeeds', async () => {
    const mockPrisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    };
    const controller = new HealthController(mockPrisma as never);

    const result = await controller.check();
    expect(result.status).toBe('ok');
    expect(result.db).toBe('up');
    expect(typeof result.timestamp).toBe('string');
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('throws 503 ServiceUnavailableException when database query fails', async () => {
    const mockPrisma = {
      $queryRaw: vi.fn().mockRejectedValue(new Error('Connection refused')),
    };
    const controller = new HealthController(mockPrisma as never);

    await expect(controller.check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
