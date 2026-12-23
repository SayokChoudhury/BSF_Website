const IST_OFFSET_MS = 330 * 60 * 1000;
const ISO_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export type StatementPeriodPreset =
  | 'previous_month'
  | 'current_month'
  | 'overall'
  | 'custom'
  | 'discharge_final';

export interface ResolvedStatementPeriod {
  preset: StatementPeriodPreset;
  billingYearMonth: string | null;
  periodStart: Date;
  periodEnd: Date;
  periodLabel: string;
  pillLabel: string;
  afterCutoffExclusive?: Date | null;
}

function toIstShiftedDate(utcDate: Date): Date {
  return new Date(utcDate.getTime() + IST_OFFSET_MS);
}

/**
 * Converts a YYYY-MM-DD calendar date in Asia/Kolkata (UTC+05:30) into exact UTC instants.
 */
export function parseIstDateBoundary(
  yyyyMmDd: string,
  isEndOfDay: boolean,
): Date {
  if (!ISO_DATE_ONLY_REGEX.test(yyyyMmDd)) {
    throw new Error(`Invalid YYYY-MM-DD date boundary: "${yyyyMmDd}".`);
  }
  const [yStr, mStr, dStr] = yyyyMmDd.split('-');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  const day = Number.parseInt(dStr, 10);

  const utcMidnightOfDay = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const offsetDelta = isEndOfDay ? 86_399_999 : 0;
  return new Date(utcMidnightOfDay + offsetDelta - IST_OFFSET_MS);
}

export function formatIstYyyyMmDd(date: Date): string {
  const ist = toIstShiftedDate(date);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(ist.getUTCFullYear());
  return `${yyyy}-${mm}-${dd}`;
}

export function formatIstDateDdMmYyyy(date: Date): string {
  const ist = toIstShiftedDate(date);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(ist.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

export function formatIstDateMedium(date: Date): string {
  const ist = toIstShiftedDate(date);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mon = SHORT_MONTHS[ist.getUTCMonth()];
  const yyyy = String(ist.getUTCFullYear());
  return `${dd} ${mon} ${yyyy}`;
}

export function getIstMonthBounds(
  year: number,
  month1To12: number,
): {
  billingYearMonth: string;
  periodStart: Date;
  periodEnd: Date;
  periodLabel: string;
} {
  if (month1To12 < 1 || month1To12 > 12) {
    throw new Error(`Invalid month index: ${String(month1To12)}`);
  }
  const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  const ym = `${String(year)}-${String(month1To12).padStart(2, '0')}`;
  const startDateStr = `${ym}-01`;
  const endDateStr = `${ym}-${String(lastDay).padStart(2, '0')}`;
  const periodStart = parseIstDateBoundary(startDateStr, false);
  const periodEnd = parseIstDateBoundary(endDateStr, true);

  return {
    billingYearMonth: ym,
    periodStart,
    periodEnd,
    periodLabel: `${formatIstDateMedium(periodStart)} – ${formatIstDateMedium(periodEnd)}`,
  };
}

export function getCalendarMonthPeriod(
  billingYearMonth: string,
): ResolvedStatementPeriod {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(billingYearMonth.trim());
  if (!match) {
    throw new Error(
      `Invalid billing month "${billingYearMonth}". Expected YYYY-MM format (e.g. 2026-12).`,
    );
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const bounds = getIstMonthBounds(year, month);
  return {
    preset: 'previous_month',
    ...bounds,
    pillLabel: 'Monthly Statement',
  };
}

export function getPreviousCalendarMonthPeriod(
  referenceDate = new Date(),
): ResolvedStatementPeriod {
  const istNow = toIstShiftedDate(referenceDate);
  let year = istNow.getUTCFullYear();
  let month = istNow.getUTCMonth(); // 0..11 => already (currentMonth1To12 - 1)
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  const bounds = getIstMonthBounds(year, month);
  return {
    preset: 'previous_month',
    ...bounds,
    pillLabel: 'Monthly Statement',
  };
}

export function getCurrentCalendarMonthPeriod(
  referenceDate = new Date(),
): ResolvedStatementPeriod {
  const istNow = toIstShiftedDate(referenceDate);
  const year = istNow.getUTCFullYear();
  const month = istNow.getUTCMonth() + 1;
  const bounds = getIstMonthBounds(year, month);
  return {
    preset: 'current_month',
    ...bounds,
    pillLabel: 'Current Month Statement',
  };
}

export function resolveStatementPeriod(input: {
  preset: StatementPeriodPreset;
  fromDate?: string;
  toDate?: string;
  admissionDate: Date;
  dischargeDate?: Date | null;
  lastSettledCutoffAt?: Date | null;
  referenceDate?: Date;
}): ResolvedStatementPeriod {
  const now = input.referenceDate ?? new Date();

  if (input.preset === 'previous_month') {
    return getPreviousCalendarMonthPeriod(now);
  }

  if (input.preset === 'current_month') {
    return getCurrentCalendarMonthPeriod(now);
  }

  if (input.preset === 'custom') {
    if (!input.fromDate || !input.toDate) {
      throw new Error('Both fromDate and toDate are required for custom periods.');
    }
    const periodStart = parseIstDateBoundary(input.fromDate, false);
    const periodEnd = parseIstDateBoundary(input.toDate, true);
    if (periodStart.getTime() > periodEnd.getTime()) {
      throw new Error('fromDate must be on or before toDate.');
    }
    return {
      preset: 'custom',
      billingYearMonth: null,
      periodStart,
      periodEnd,
      periodLabel: `${formatIstDateMedium(periodStart)} – ${formatIstDateMedium(periodEnd)}`,
      pillLabel: 'Custom Period Statement',
    };
  }

  if (input.preset === 'discharge_final') {
    const startAnchor = input.lastSettledCutoffAt
      ? new Date(input.lastSettledCutoffAt.getTime() + 1)
      : parseIstDateBoundary(input.admissionDate.toISOString().slice(0, 10), false);
    const dischargeDay =
      input.toDate && /^\d{4}-\d{2}-\d{2}$/.test(input.toDate)
        ? input.toDate
        : input.dischargeDate
          ? input.dischargeDate.toISOString().slice(0, 10)
          : formatIstYyyyMmDd(now);
    const periodEnd = parseIstDateBoundary(dischargeDay, true);
    return {
      preset: 'discharge_final',
      billingYearMonth: dischargeDay.slice(0, 7),
      periodStart: startAnchor,
      periodEnd,
      periodLabel: `${formatIstDateMedium(startAnchor)} – ${formatIstDateMedium(periodEnd)}`,
      pillLabel: 'Final Discharge Settlement',
      afterCutoffExclusive: input.lastSettledCutoffAt ?? null,
    };
  }

  // overall
  const startDay = input.admissionDate.toISOString().slice(0, 10);
  const periodStart = parseIstDateBoundary(startDay, false);
  const periodEnd = now;
  return {
    preset: 'overall',
    billingYearMonth: null,
    periodStart,
    periodEnd,
    periodLabel: `${formatIstDateMedium(periodStart)} – ${formatIstDateMedium(periodEnd)}`,
    pillLabel: 'Overall Account Statement',
  };
}
