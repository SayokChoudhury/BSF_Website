import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import type { ValidationIssueDetail } from '../pipes/zod-validation.pipe.js';
import { redactSensitiveUrlParams } from '../utils/request-client.util.js';

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ValidationIssueDetail[];
  };
}

const STATUS_CODE_MAP: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'VALIDATION_ERROR',
  [HttpStatus.LOCKED]: 'ACCOUNT_LOCKED',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'INTERNAL_SERVER_ERROR',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

function isSyntaxErrorWithStatus(
  exception: unknown,
): exception is SyntaxError & { status: number } {
  return (
    exception instanceof SyntaxError &&
    'status' in exception &&
    typeof (exception as { status: unknown }).status === 'number'
  );
}

/**
 * Catches all HTTP, Zod, malformed JSON, Prisma, and unexpected errors and returns
 * a consistent { success: false, error: { code, message, details? } } JSON payload
 * without exposing stack traces or raw SQL details.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const { status, payload } = this.mapException(exception, request);
    response.status(status).json(payload);
  }

  private mapException(
    exception: unknown,
    request: Request,
  ): { status: number; payload: ApiErrorEnvelope } {
    if (isSyntaxErrorWithStatus(exception) && exception.status === 400) {
      return {
        status: HttpStatus.BAD_REQUEST,
        payload: {
          success: false,
          error: {
            code: 'INVALID_JSON',
            message: 'Malformed JSON request body.',
          },
        },
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.mapPrismaKnownError(exception);
    }

    if (exception instanceof HttpException) {
      return this.mapHttpException(exception);
    }

    const errMsg = exception instanceof Error ? exception.message : String(exception);
    this.logger.error(
      `Unhandled exception on ${request.method} ${redactSensitiveUrlParams(request.url)}: ${errMsg}`,
      exception instanceof Error ? exception.stack : undefined,
    );

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      payload: {
        success: false,
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected internal error occurred.',
        },
      },
    };
  }

  private mapPrismaKnownError(
    exception: Prisma.PrismaClientKnownRequestError,
  ): { status: number; payload: ApiErrorEnvelope } {
    switch (exception.code) {
      case 'P2002':
        return {
          status: HttpStatus.CONFLICT,
          payload: {
            success: false,
            error: {
              code: 'CONFLICT',
              message: 'A record with this unique value already exists.',
            },
          },
        };
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          payload: {
            success: false,
            error: {
              code: 'NOT_FOUND',
              message: 'The requested record was not found.',
            },
          },
        };
      case 'P2003':
        return {
          status: HttpStatus.CONFLICT,
          payload: {
            success: false,
            error: {
              code: 'REFERENCE_CONFLICT',
              message: 'Operation conflicts with a related record reference.',
            },
          },
        };
      case 'P2004':
        return {
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          payload: {
            success: false,
            error: {
              code: 'CONSTRAINT_VIOLATION',
              message:
                'Operation violates required consent, review, or data integrity constraints.',
            },
          },
        };
      default:
        this.logger.error(`Database error (${exception.code})`);
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          payload: {
            success: false,
            error: {
              code: 'DATABASE_ERROR',
              message: 'A database error prevented completing the request.',
            },
          },
        };
    }
  }

  private mapHttpException(exception: HttpException): {
    status: number;
    payload: ApiErrorEnvelope;
  } {
    const status = exception.getStatus();
    const rawResponse = exception.getResponse();
    const defaultCode = STATUS_CODE_MAP[status] ?? 'HTTP_ERROR';

    if (typeof rawResponse === 'string') {
      return {
        status,
        payload: {
          success: false,
          error: {
            code: defaultCode,
            message: rawResponse,
          },
        },
      };
    }

    const obj = rawResponse as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };

    const code = typeof obj.code === 'string' ? obj.code : defaultCode;
    const message = Array.isArray(obj.message)
      ? obj.message.join('; ')
      : typeof obj.message === 'string'
        ? obj.message
        : exception.message;

    const details = Array.isArray(obj.details)
      ? (obj.details as ValidationIssueDetail[])
      : undefined;

    return {
      status,
      payload: {
        success: false,
        error: {
          code,
          message,
          ...(details && details.length > 0 ? { details } : {}),
        },
      },
    };
  }
}
