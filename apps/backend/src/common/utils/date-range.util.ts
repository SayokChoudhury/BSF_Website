const ISO_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converts a YYYY-MM-DD date or full ISO datetime string into a boundary Date.
 */
export function parseIsoDateBoundary(raw: string, isUpperBound: boolean): Date {
  if (ISO_DATE_ONLY_REGEX.test(raw)) {
    return new Date(
      isUpperBound ? `${raw}T23:59:59.999Z` : `${raw}T00:00:00.000Z`,
    );
  }
  return new Date(raw);
}

/**
 * Validates that an optional start boundary does not come after an optional end boundary.
 */
export function isValidDateRange(from?: string, to?: string): boolean {
  if (!from || !to) {
    return true;
  }
  return (
    parseIsoDateBoundary(from, false).getTime() <=
    parseIsoDateBoundary(to, true).getTime()
  );
}

/**
 * Builds a Prisma DateTimeFilter when either `from` or `to` is supplied.
 */
export function buildDateRangeFilter(
  from?: string,
  to?: string,
): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) {
    return undefined;
  }
  return {
    ...(from ? { gte: parseIsoDateBoundary(from, false) } : {}),
    ...(to ? { lte: parseIsoDateBoundary(to, true) } : {}),
  };
}
