const IST_TIME_ZONE = 'Asia/Kolkata';

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const IST_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIME_ZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

function toValidDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formats an ISO timestamp or Date as YYYY-MM-DD in IST (Asia/Kolkata).
 */
export function formatIstDate(
  value: string | Date | null | undefined,
  fallback = '—',
): string {
  const date = toValidDate(value);
  if (!date) return fallback;
  return IST_DATE_FORMATTER.format(date);
}

/**
 * Formats an ISO timestamp or Date with time in IST (Asia/Kolkata).
 */
export function formatIstDateTime(
  value: string | Date | null | undefined,
  fallback = '—',
): string {
  const date = toValidDate(value);
  if (!date) return fallback;
  return `${IST_DATETIME_FORMATTER.format(date)} IST`;
}

/**
 * Returns today's calendar YYYY-MM-DD date in IST (Asia/Kolkata) for date inputs.
 */
export function getTodayIstDateInput(referenceDate = new Date()): string {
  return IST_DATE_FORMATTER.format(referenceDate);
}
