import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { AUDIT_ACTION_METADATA_KEY } from '../../src/common/decorators/audit-action.decorator.js';
import { AuditLogInterceptor } from '../../src/common/interceptors/audit-log.interceptor.js';
import {
  AUDIT_LOG_PRUNE_INTERVAL,
  AuditLogsService,
  DEFAULT_AUDIT_LOG_MAX_ROWS,
  resolveAuditLogMaxRows,
  sanitizeAuditMetadata,
} from '../../src/modules/audit-logs/audit-logs.service.js';

describe('AuditLogsService', () => {
  it('exposes no update or delete methods (append-only)', () => {
    const protoMethods = Object.getOwnPropertyNames(AuditLogsService.prototype);
    expect(protoMethods).toContain('record');
    expect(protoMethods.some((m) => /update|delete|remove|destroy/i.test(m))).toBe(false);
  });

  it('redacts passwords, tokens, secrets, phones, and messages from metadata', () => {
    const sanitized = sanitizeAuditMetadata({
      title: 'Updated page',
      password: 'plain-password',
      nested: {
        refreshToken: 'secret-token',
        phone: '+919876543210',
        message: 'sensitive note',
        safeCount: 3,
      },
    }) as Record<string, unknown>;

    expect(sanitized.title).toBe('Updated page');
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.nested).toEqual({
      refreshToken: '[REDACTED]',
      phone: '[REDACTED]',
      message: '[REDACTED]',
      safeCount: 3,
    });
  });

  it('stores non-UUID resourceId as resourceKey in metadataJson instead of crashing UUID column', async () => {
    const createMock = vi.fn().mockResolvedValue({ id: 'log-1' });
    const service = new AuditLogsService({
      auditLog: { create: createMock },
    } as never);

    await service.record({
      action: 'PAGE_PUBLISHED',
      resourceType: 'WEBSITE_PAGE',
      resourceId: 'about',
      metadata: { status: 'PUBLISHED' },
    });

    expect(createMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'PAGE_PUBLISHED',
        resourceType: 'WEBSITE_PAGE',
        resourceId: null,
        metadataJson: { status: 'PUBLISHED', resourceKey: 'about' },
      }),
    });
  });

  it('defaults AUDIT_LOG_MAX_ROWS to 5000 and enforces in-place FIFO cap non-fatally on record()', async () => {
    expect(resolveAuditLogMaxRows()).toBe(DEFAULT_AUDIT_LOG_MAX_ROWS);
    expect(resolveAuditLogMaxRows('')).toBe(5_000);
    expect(resolveAuditLogMaxRows('10000')).toBe(10_000);
    expect(resolveAuditLogMaxRows('50')).toBe(5_000);
    expect(resolveAuditLogMaxRows('invalid')).toBe(5_000);

    const createMock = vi.fn().mockResolvedValue({ id: 'log-2' });
    const executeRawMock = vi.fn().mockResolvedValue(1);
    const service = new AuditLogsService({
      auditLog: { create: createMock },
      $executeRaw: executeRawMock,
    } as never);

    const created = await service.record({
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'AUTH_SESSION',
    });
    expect(created).toEqual({ id: 'log-2' });
    expect(executeRawMock).toHaveBeenCalledTimes(1);
    const sqlTemplate = (executeRawMock.mock.calls[0][0] as readonly string[]).join(' ');
    expect(sqlTemplate).toContain("AUTH_LOGIN_FAILED");
    expect(sqlTemplate).toContain("ADMIN_USER_%");
    expect(sqlTemplate).toContain("PATIENT_RECORD_PERMANENTLY_DELETED");
    expect(sqlTemplate).toContain("FINANCE_%");
    expect(sqlTemplate).toContain("ADMISSION_%");
    expect(sqlTemplate).toContain("SETTINGS_%");

    // Pruning errors must never fail record()
    executeRawMock.mockRejectedValueOnce(new Error('transient lock timeout'));
    await expect(
      service.record({
        action: 'AUTH_LOGIN_SUCCESS',
        resourceType: 'AUTH_SESSION',
      }),
    ).resolves.toEqual({ id: 'log-2' });

    // POST-M9: subsequent writes within AUDIT_LOG_PRUNE_INTERVAL skip pruning
    executeRawMock.mockClear();
    for (let i = 0; i < AUDIT_LOG_PRUNE_INTERVAL - 2; i += 1) {
      await service.record({
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'AUTH_SESSION',
      });
    }
    expect(executeRawMock).not.toHaveBeenCalled();
    await service.record({
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'AUTH_SESSION',
    });
    expect(executeRawMock).toHaveBeenCalledTimes(1);
  });
});

describe('AuditLogInterceptor', () => {
  function createMockContext(headers: Record<string, string> = {}) {
    return {
      getHandler: () => () => undefined,
      getClass: () => class TestController {},
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/api/v1/admin/services',
          url: '/api/v1/admin/services',
          params: {},
          headers,
          ip: '127.0.0.1',
          body: { title: 'Counselling', password: 'secret' },
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            email: 'admin@bsf.local',
          },
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('skips recording when route has no @AuditAction metadata', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const recordMock = vi.fn();
    const interceptor = new AuditLogInterceptor(reflector, {
      record: recordMock,
    } as never);

    const next: CallHandler = { handle: () => of({ ok: true }) };
    await lastValueFrom(interceptor.intercept(createMockContext(), next));
    expect(recordMock).not.toHaveBeenCalled();
  });

  it('records audit log on decorated route success', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockImplementation((key: string) => {
        if (key === AUDIT_ACTION_METADATA_KEY) {
          return { action: 'SERVICE_CREATED', resourceType: 'SERVICE' };
        }
        return undefined;
      }),
    } as unknown as Reflector;
    const recordMock = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const interceptor = new AuditLogInterceptor(reflector, {
      record: recordMock,
    } as never);

    const createdId = '22222222-2222-4222-8222-222222222222';
    const next: CallHandler = { handle: () => of({ id: createdId }) };
    await lastValueFrom(
      interceptor.intercept(
        createMockContext({ 'user-agent': 'vitest-agent' }),
        next,
      ),
    );

    expect(recordMock).toHaveBeenCalledWith({
      actorId: '11111111-1111-4111-8111-111111111111',
      actorEmail: 'admin@bsf.local',
      action: 'SERVICE_CREATED',
      resourceType: 'SERVICE',
      resourceId: createdId,
      metadata: {
        method: 'POST',
        path: '/api/v1/admin/services',
        payload: { title: 'Counselling', password: 'secret' },
      },
      ipAddress: '127.0.0.1',
      userAgent: 'vitest-agent',
    });
  });

  it('does not record audit log when handler throws an error', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue({
        action: 'SERVICE_CREATED',
        resourceType: 'SERVICE',
      }),
    } as unknown as Reflector;
    const recordMock = vi.fn();
    const interceptor = new AuditLogInterceptor(reflector, {
      record: recordMock,
    } as never);

    const next: CallHandler = {
      handle: () => throwError(() => new Error('Validation failed')),
    };

    await expect(
      lastValueFrom(interceptor.intercept(createMockContext(), next)),
    ).rejects.toThrow('Validation failed');
    expect(recordMock).not.toHaveBeenCalled();
  });
});
