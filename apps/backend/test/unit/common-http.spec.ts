import {
  CallHandler,
  ExecutionContext,
  Logger,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { z } from 'zod';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter.js';
import { ResponseEnvelopeInterceptor } from '../../src/common/interceptors/response-envelope.interceptor.js';
import {
  ZodValidationException,
  ZodValidationPipe,
} from '../../src/common/pipes/zod-validation.pipe.js';
import { Prisma } from '../../src/generated/prisma/client.js';

function createMockHost() {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method: 'POST', url: '/api/v1/test' }),
    }),
  };
  return { host, status, json };
}

describe('ZodValidationPipe', () => {
  const schema = z.object({
    phone: z.string().min(10, 'Phone must have at least 10 digits'),
    consentGiven: z.literal(true, { message: 'Consent is required' }),
  });
  const pipe = new ZodValidationPipe(schema);

  it('returns parsed data when valid', () => {
    const output = pipe.transform(
      { phone: '9876543210', consentGiven: true, extra: 'ignored' },
      { type: 'body' },
    );
    expect(output).toEqual({ phone: '9876543210', consentGiven: true });
  });

  it('throws ZodValidationException (422) with field details when invalid', () => {
    try {
      pipe.transform({ phone: '123', consentGiven: false }, { type: 'body' });
      expect.unreachable('Expected validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(ZodValidationException);
      const err = error as ZodValidationException;
      expect(err.getStatus()).toBe(422);
      expect(err.details).toEqual([
        { field: 'phone', message: 'Phone must have at least 10 digits' },
        { field: 'consentGiven', message: 'Consent is required' },
      ]);
    }
  });
});

describe('ResponseEnvelopeInterceptor', () => {
  const interceptor = new ResponseEnvelopeInterceptor();
  const mockCtx = {} as ExecutionContext;

  it('wraps plain objects into { success: true, data }', async () => {
    const next: CallHandler = { handle: () => of({ id: '123' }) };
    const result = await lastValueFrom(interceptor.intercept(mockCtx, next));
    expect(result).toEqual({ success: true, data: { id: '123' } });
  });

  it('unwraps paginated { data, meta } without double nesting', async () => {
    const next: CallHandler = {
      handle: () => of({ data: [{ id: '1' }], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } }),
    };
    const result = await lastValueFrom(interceptor.intercept(mockCtx, next));
    expect(result).toEqual({
      success: true,
      data: [{ id: '1' }],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });
  });

  it('passes StreamableFile through untouched', async () => {
    const file = new StreamableFile(Buffer.from('csv'));
    const next: CallHandler = { handle: () => of(file) };
    const result = await lastValueFrom(interceptor.intercept(mockCtx, next));
    expect(result).toBe(file);
  });
});

describe('GlobalExceptionFilter', () => {
  const filter = new GlobalExceptionFilter();

  it('maps Prisma P2002 unique violation to 409 CONFLICT', () => {
    const { host, status, json } = createMockHost();
    const err = new Prisma.PrismaClientKnownRequestError('Unique failed', {
      code: 'P2002',
      clientVersion: '7.10.1',
    });
    filter.catch(err, host as never);
    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: 'CONFLICT',
        message: 'A record with this unique value already exists.',
      },
    });
  });

  it('maps Prisma P2025 record not found to 404 NOT_FOUND', () => {
    const { host, status, json } = createMockHost();
    const err = new Prisma.PrismaClientKnownRequestError('Not found', {
      code: 'P2025',
      clientVersion: '7.10.1',
    });
    filter.catch(err, host as never);
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'The requested record was not found.',
      },
    });
  });

  it('maps Prisma P2004 constraint violation to 422 CONSTRAINT_VIOLATION', () => {
    const { host, status, json } = createMockHost();
    const err = new Prisma.PrismaClientKnownRequestError('Check failed', {
      code: 'P2004',
      clientVersion: '7.10.1',
    });
    filter.catch(err, host as never);
    expect(status).toHaveBeenCalledWith(422);
    expect(json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: 'CONSTRAINT_VIOLATION',
        message:
          'Operation violates required consent, review, or data integrity constraints.',
      },
    });
  });

  it('maps HttpException cleanly', () => {
    const { host, status, json } = createMockHost();
    filter.catch(new NotFoundException('Service not found'), host as never);
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Service not found',
      },
    });
  });

  it('hides raw details on unexpected 500 errors', () => {
    const loggerErrorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    try {
      const { host, status, json } = createMockHost();
      filter.catch(new Error('SELECT * FROM secret_table failed'), host as never);
      expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({
        success: false,
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected internal error occurred.',
        },
      });
    } finally {
      loggerErrorSpy.mockRestore();
    }
  });
});
