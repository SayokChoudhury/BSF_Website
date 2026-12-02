import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import {
  AUDIT_ACTION_METADATA_KEY,
  type AuditActionMetadata,
} from '../decorators/audit-action.decorator.js';
import { AuditLogsService } from '../../modules/audit-logs/audit-logs.service.js';

interface AuthenticatedActor {
  id?: string;
  email?: string;
}

interface RequestWithActor extends Request {
  user?: AuthenticatedActor;
}

function extractResourceId(
  request: Request,
  responseBody: unknown,
): string | null {
  const paramId = request.params?.id ?? request.params?.slug;
  if (typeof paramId === 'string' && paramId.length > 0) {
    return paramId;
  }

  if (typeof responseBody === 'object' && responseBody !== null) {
    const obj = responseBody as Record<string, unknown>;
    if (typeof obj.id === 'string') {
      return obj.id;
    }
    if (
      typeof obj.data === 'object' &&
      obj.data !== null &&
      typeof (obj.data as Record<string, unknown>).id === 'string'
    ) {
      return (obj.data as Record<string, unknown>).id as string;
    }
  }
  return null;
}

function extractIpAddress(request: Request): string | null {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return request.ip ?? null;
}

/**
 * Automatically records an immutable audit log entry when a controller handler
 * decorated with @AuditAction(...) completes successfully.
 */
@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditLogInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const metadata = this.reflector.getAllAndOverride<AuditActionMetadata>(
      AUDIT_ACTION_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!metadata) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<RequestWithActor>();

    return next.handle().pipe(
      tap((responseBody) => {
        const userAgentHeader = request.headers['user-agent'];
        const userAgent =
          typeof userAgentHeader === 'string' ? userAgentHeader : null;

        const bodyPayload =
          typeof request.body === 'object' && request.body !== null
            ? (request.body as Record<string, unknown>)
            : undefined;

        void this.auditLogsService
          .record({
            actorId: request.user?.id ?? null,
            actorEmail: request.user?.email ?? null,
            action: metadata.action,
            resourceType: metadata.resourceType,
            resourceId: extractResourceId(request, responseBody),
            metadata: {
              method: request.method,
              path: request.originalUrl || request.url,
              ...(bodyPayload ? { payload: bodyPayload } : {}),
            },
            ipAddress: extractIpAddress(request),
            userAgent,
          })
          .catch((error: unknown) => {
            const msg = error instanceof Error ? error.message : String(error);
            this.logger.error(`Failed to write audit log: ${msg}`);
          });
      }),
    );
  }
}
