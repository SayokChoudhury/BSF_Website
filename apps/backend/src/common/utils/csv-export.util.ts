export const UTF8_BOM = '\uFEFF';

const FORMULA_TRIGGER_REGEX = /^[=+\-@\t\r]/;

/**
 * Escapes CSV cells per RFC 4180 and neutralizes spreadsheet formula injection
 * prefixes (=, +, -, @, tab, CR) by prepending a single quote.
 */
export function escapeCsvCell(
  value: string | number | boolean | Date | null | undefined,
): string {
  const raw =
    value === null || value === undefined
      ? ''
      : value instanceof Date
        ? value.toISOString()
        : String(value);
  const neutralized = FORMULA_TRIGGER_REGEX.test(raw) ? `'${raw}` : raw;
  const escapedQuotes = neutralized.replaceAll('"', '""');
  return /[",\n\r]/.test(escapedQuotes) || neutralized !== raw
    ? `"${escapedQuotes}"`
    : escapedQuotes;
}
