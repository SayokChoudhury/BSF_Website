import { z } from 'zod';
import {
  buildDateRangeFilter,
  isValidDateRange,
} from '../../common/utils/date-range.util.js';

export const listAuditLogsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    actorId: z.uuid({ message: 'actorId must be a valid UUID.' }).optional(),
    action: z.string().trim().min(1).max(100).optional(),
    resourceType: z.string().trim().min(1).max(60).optional(),
    from: z
      .string()
      .trim()
      .min(1)
      .refine((v) => !Number.isNaN(Date.parse(v)), {
        message: 'from must be a valid ISO date or datetime.',
      })
      .optional(),
    to: z
      .string()
      .trim()
      .min(1)
      .refine((v) => !Number.isNaN(Date.parse(v)), {
        message: 'to must be a valid ISO date or datetime.',
      })
      .optional(),
  })
  .refine((data) => isValidDateRange(data.from, data.to), {
    message: '`from` date must not be later than `to` date.',
    path: ['from'],
  });

export type ListAuditLogsQueryInput = z.infer<typeof listAuditLogsQuerySchema>;

export function resolveAuditDateRange(
  from?: string,
  to?: string,
): { gte?: Date; lte?: Date } | undefined {
  return buildDateRangeFilter(from, to);
}
