/**
 * Removes retired image URL and alt-text fields from CMS page section data.
 * These fields are not used by the page renderers; uploaded media is managed
 * separately through the Media Library.
 */
export function sanitizePageSectionBody(
  value: unknown,
): Record<string, unknown> {
  function sanitize(valueToClean: unknown): unknown {
    if (Array.isArray(valueToClean)) {
      return valueToClean.map(sanitize);
    }

    if (!isPlainRecord(valueToClean)) {
      return valueToClean;
    }

    return Object.fromEntries(
      Object.entries(valueToClean)
        .filter(([key]) => !isRetiredPageImageField(key))
        .map(([key, fieldValue]) => [key, sanitize(fieldValue)]),
    );
  }

  const sanitized = sanitize(value);
  return isPlainRecord(sanitized) ? sanitized : {};
}

function isRetiredPageImageField(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return normalized.includes('imagealt') || normalized.includes('imageurl');
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
