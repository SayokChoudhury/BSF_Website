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

const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

function toValidDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function reorderIsoDateToDdMmYyyy(isoDate: string): string {
  const match = isoDate.match(ISO_DATE_ONLY_REGEX);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : isoDate;
}

/**
 * Formats a YYYY-MM-DD string, ISO timestamp, or Date as DD-MM-YYYY in IST (Asia/Kolkata)
 * for UI display. Date-only YYYY-MM-DD strings are reordered directly without timezone shifting.
 */
export function formatIstDate(
  value: string | Date | null | undefined,
  fallback = '—',
): string {
  if (!value) return fallback;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    if (ISO_DATE_ONLY_REGEX.test(trimmed)) {
      return reorderIsoDateToDdMmYyyy(trimmed);
    }
  }
  const date = toValidDate(value);
  if (!date) return fallback;
  return reorderIsoDateToDdMmYyyy(IST_DATE_FORMATTER.format(date));
}

/**
 * Formats a YYYY-MM-DD string, ISO timestamp, or Date as YYYY-MM-DD in IST (Asia/Kolkata)
 * strictly for HTML date inputs (`<input type="date">`) and ISO date comparisons.
 */
export function formatIstDateInput(
  value: string | Date | null | undefined,
  fallback = '',
): string {
  if (!value) return fallback;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (ISO_DATE_ONLY_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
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
