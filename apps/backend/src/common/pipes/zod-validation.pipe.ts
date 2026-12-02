import {
  ArgumentMetadata,
  HttpException,
  HttpStatus,
  PipeTransform,
} from '@nestjs/common';
import type { z } from 'zod';

export interface ValidationIssueDetail {
  field: string;
  message: string;
}

export class ZodValidationException extends HttpException {
  readonly details: ValidationIssueDetail[];

  constructor(
    details: ValidationIssueDetail[],
    message = 'One or more fields are invalid.',
  ) {
    super(
      {
        code: 'VALIDATION_ERROR',
        message,
        details,
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
    this.details = details;
  }
}

/**
 * Validates incoming payloads against a Zod schema and throws HTTP 422
 * with structured field-level error details on failure.
 */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}

  transform(value: unknown, _metadata: ArgumentMetadata): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const details: ValidationIssueDetail[] = result.error.issues.map(
        (issue) => ({
          field: issue.path.join('.') || 'body',
          message: issue.message,
        }),
      );
      throw new ZodValidationException(details);
    }
    return result.data;
  }
}
