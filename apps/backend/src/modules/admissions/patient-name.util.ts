/**
 * Shared patient-name normalization helpers aligned to owner-approved §3.4:
 * - Case-insensitive matching
 * - Trim leading/trailing whitespace
 * - Collapse repeated internal whitespace into a single space
 */

export function normalizePatientNameForDisplay(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

export function normalizePatientNameKey(name: string): string {
  return normalizePatientNameForDisplay(name).toLowerCase();
}

export function arePatientNamesEquivalent(a: string, b: string): boolean {
  return normalizePatientNameKey(a) === normalizePatientNameKey(b);
}
