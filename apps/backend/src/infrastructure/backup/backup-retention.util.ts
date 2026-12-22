export interface BackupRetentionCandidate {
  dumpKey: string;
  metaKey?: string | null;
  createdAt: Date;
}

export interface BackupRetentionPolicy {
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
}

export interface BackupRetentionPlan<T extends BackupRetentionCandidate> {
  keep: T[];
  prune: T[];
}

function formatUtcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function formatUtcMonth(date: Date): string {
  return date.toISOString().slice(0, 7);
}

function formatIsoWeek(date: Date): string {
  const utc = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Grandfather-Father-Son (GFS) retention selector:
 * Keeps the most recent snapshot in each distinct bucket up to:
 *   - `keepDaily` distinct calendar days (UTC)
 *   - `keepWeekly` distinct ISO weeks (UTC)
 *   - `keepMonthly` distinct calendar months (UTC)
 * Also preserves the absolute newest snapshot regardless of zeroed quotas.
 */
export function selectBackupsToPrune<T extends BackupRetentionCandidate>(
  candidates: readonly T[],
  policy: BackupRetentionPolicy = {
    keepDaily: 5,
    keepWeekly: 0,
    keepMonthly: 1,
  },
): BackupRetentionPlan<T> {
  if (candidates.length === 0) {
    return { keep: [], prune: [] };
  }

  const sortedDesc = [...candidates].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );

  const keepKeys = new Set<string>();
  const keptDays = new Set<string>();
  const keptWeeks = new Set<string>();
  const keptMonths = new Set<string>();
  const dailyBucketMonths = new Set<string>();

  // Always retain the most recent valid backup
  keepKeys.add(sortedDesc[0].dumpKey);

  for (const item of sortedDesc) {
    const dayKey = formatUtcDay(item.createdAt);
    const weekKey = formatIsoWeek(item.createdAt);
    const monthKey = formatUtcMonth(item.createdAt);

    let retainedByDaily = false;
    let retainedByArchive = false;

    if (!keptDays.has(dayKey) && keptDays.size < Math.max(0, policy.keepDaily)) {
      keptDays.add(dayKey);
      dailyBucketMonths.add(monthKey);
      retainedByDaily = true;
    }

    if (
      !retainedByDaily &&
      !keptWeeks.has(weekKey) &&
      keptWeeks.size < Math.max(0, policy.keepWeekly)
    ) {
      keptWeeks.add(weekKey);
      retainedByArchive = true;
    }

    if (
      !retainedByDaily &&
      !dailyBucketMonths.has(monthKey) &&
      !keptMonths.has(monthKey) &&
      keptMonths.size < Math.max(0, policy.keepMonthly)
    ) {
      keptMonths.add(monthKey);
      retainedByArchive = true;
    }

    if (retainedByDaily || retainedByArchive) {
      keepKeys.add(item.dumpKey);
    }
  }

  const keep: T[] = [];
  const prune: T[] = [];
  for (const item of sortedDesc) {
    if (keepKeys.has(item.dumpKey)) {
      keep.push(item);
    } else {
      prune.push(item);
    }
  }

  return { keep, prune };
}
