import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

interface PaginatedLike {
  data: unknown;
  meta: Record<string, unknown>;
}

function isPaginatedResult(value: unknown): value is PaginatedLike {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'data' in value &&
    'meta' in value &&
    typeof (value as { meta: unknown }).meta === 'object' &&
    (value as { meta: unknown }).meta !== null
  );
}

function isAlreadyEnveloped(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return 'success' in value && typeof (value as { success: unknown }).success === 'boolean';
}

/**
 * Wraps successful JSON responses in the standard { success: true, data, meta? } envelope.
 */
@Injectable()
export class ResponseEnvelopeInterceptor<T>
  implements NestInterceptor<T, ApiSuccessEnvelope<unknown> | T>
{
  intercept(
    _context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessEnvelope<unknown> | T> {
    return next.handle().pipe(
      map((value) => {
        if (value instanceof StreamableFile || value === undefined) {
          return value;
        }
        if (isAlreadyEnveloped(value)) {
          return value;
        }
        if (isPaginatedResult(value)) {
          return {
            success: true as const,
            data: value.data,
            meta: value.meta,
          };
        }
        return {
          success: true as const,
          data: value,
        };
      }),
    );
  }
}
