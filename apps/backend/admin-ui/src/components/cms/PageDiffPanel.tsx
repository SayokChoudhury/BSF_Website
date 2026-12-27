import * as React from 'react';
import { ChevronDown, ChevronRight, GitCompare } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type {
  PublishedPageSectionSnapshot,
  PublishedPageSnapshot,
} from '@/types/cms';
import { sanitizePageSectionBody } from '../../../../src/modules/pages/page-section-content.util.js';

export interface FieldComparisonRow {
  key: string;
  label: string;
  publishedValue: string;
  currentValue: string;
  isChanged: boolean;
}

export interface ComparableSectionState {
  heading: string | null;
  subheading: string | null;
  displayOrder: number;
  isVisible: boolean;
  bodyJson: unknown;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatFieldLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeComparable(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return JSON.stringify(
      value.map((item) => (typeof item === 'string' ? item.trim() : item)),
    );
  }
  if (isPlainRecord(value)) {
    const sorted = Object.keys(value)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        const normalizedVal = value[k];
        acc[k] = isPlainRecord(normalizedVal)
          ? JSON.parse(normalizeComparable(normalizedVal))
          : Array.isArray(normalizedVal)
            ? normalizedVal.map((item) =>
                isPlainRecord(item)
                  ? JSON.parse(normalizeComparable(item))
                  : typeof item === 'string'
                    ? item.trim()
                    : item,
              )
            : typeof normalizedVal === 'string'
              ? normalizedVal.trim()
              : normalizedVal;
        return acc;
      }, {});
    return JSON.stringify(sorted);
  }
  return String(value);
}

export function formatDiffDisplay(value: unknown): string {
  if (value === null || value === undefined) return '(empty)';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : '(empty)';
  }
  if (typeof value === 'boolean') {
    return value ? 'Visible' : 'Hidden';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '(empty list)';
    return value.map((item, idx) => `${idx + 1}. ${String(item)}`).join('\n');
  }
  if (isPlainRecord(value)) {
    return JSON.stringify(value, null, 2);
  }
  return String(value);
}

export function computePageMetaComparison(
  current: { title: string; seoTitle: string; seoDescription: string },
  published: PublishedPageSnapshot | null | undefined,
): FieldComparisonRow[] {
  if (!published) return [];

  const fields: Array<{
    key: string;
    label: string;
    pub: unknown;
    cur: unknown;
  }> = [
    {
      key: 'title',
      label: 'Page Title',
      pub: published.title,
      cur: current.title,
    },
    {
      key: 'seoTitle',
      label: 'SEO Title',
      pub: published.seoTitle,
      cur: current.seoTitle,
    },
    {
      key: 'seoDescription',
      label: 'SEO Description',
      pub: published.seoDescription,
      cur: current.seoDescription,
    },
  ];

  return fields.map((item) => ({
    key: item.key,
    label: item.label,
    publishedValue: formatDiffDisplay(item.pub),
    currentValue: formatDiffDisplay(item.cur),
    isChanged: normalizeComparable(item.pub) !== normalizeComparable(item.cur),
  }));
}

export function computeSectionComparison(
  current: ComparableSectionState,
  published: PublishedPageSectionSnapshot | null | undefined,
): FieldComparisonRow[] {
  if (!published) return [];

  const rows: FieldComparisonRow[] = [
    {
      key: 'heading',
      label: 'Section Heading',
      publishedValue: formatDiffDisplay(published.heading),
      currentValue: formatDiffDisplay(current.heading),
      isChanged:
        normalizeComparable(published.heading) !==
        normalizeComparable(current.heading),
    },
    {
      key: 'subheading',
      label: 'Subheading',
      publishedValue: formatDiffDisplay(published.subheading),
      currentValue: formatDiffDisplay(current.subheading),
      isChanged:
        normalizeComparable(published.subheading) !==
        normalizeComparable(current.subheading),
    },
    {
      key: 'displayOrder',
      label: 'Display Order',
      publishedValue: String(published.displayOrder),
      currentValue: String(current.displayOrder),
      isChanged: published.displayOrder !== current.displayOrder,
    },
    {
      key: 'isVisible',
      label: 'Public Visibility',
      publishedValue: published.isVisible ? 'Visible' : 'Hidden',
      currentValue: current.isVisible ? 'Visible' : 'Hidden',
      isChanged: published.isVisible !== current.isVisible,
    },
  ];

  const pubBody = sanitizePageSectionBody(published.bodyJson);
  const curBody = sanitizePageSectionBody(current.bodyJson);
  const bodyKeys = Array.from(
    new Set([...Object.keys(pubBody), ...Object.keys(curBody)]),
  );

  for (const fieldKey of bodyKeys) {
    const pubVal = pubBody[fieldKey];
    const curVal = curBody[fieldKey];
    rows.push({
      key: `body:${fieldKey}`,
      label: formatFieldLabel(fieldKey),
      publishedValue: formatDiffDisplay(pubVal),
      currentValue: formatDiffDisplay(curVal),
      isChanged: normalizeComparable(pubVal) !== normalizeComparable(curVal),
    });
  }

  return rows;
}

export function computeDraftOnlySectionRows(
  current: ComparableSectionState,
): FieldComparisonRow[] {
  const rows: FieldComparisonRow[] = [
    {
      key: 'heading',
      label: 'Section Heading',
      publishedValue: '(not published yet)',
      currentValue: formatDiffDisplay(current.heading),
      isChanged: true,
    },
    {
      key: 'subheading',
      label: 'Subheading',
      publishedValue: '(not published yet)',
      currentValue: formatDiffDisplay(current.subheading),
      isChanged: true,
    },
    {
      key: 'displayOrder',
      label: 'Display Order',
      publishedValue: '(not published yet)',
      currentValue: String(current.displayOrder),
      isChanged: true,
    },
    {
      key: 'isVisible',
      label: 'Public Visibility',
      publishedValue: '(not published yet)',
      currentValue: current.isVisible ? 'Visible' : 'Hidden',
      isChanged: true,
    },
  ];

  const curBody = sanitizePageSectionBody(current.bodyJson);
  for (const fieldKey of Object.keys(curBody)) {
    rows.push({
      key: `body:${fieldKey}`,
      label: formatFieldLabel(fieldKey),
      publishedValue: '(not published yet)',
      currentValue: formatDiffDisplay(curBody[fieldKey]),
      isChanged: true,
    });
  }

  return rows;
}

export function FieldPublishedHint({ row }: { row?: FieldComparisonRow }) {
  if (!row || !row.isChanged) return null;
  return (
    <div className="mt-1 rounded border border-[#FDE68A] bg-[#FEF3C7]/45 px-2.5 py-1.5 text-xs text-[#78350F]">
      <span className="font-semibold">Published:</span>{' '}
      <span className="whitespace-pre-line">{row.publishedValue}</span>
    </div>
  );
}

/**
 * Displays published vs. current modified fields for a CMS section so admins
 * can review live baseline values alongside draft edits before publishing.
 */
export function SectionDiffSummaryCard({
  rows,
  title = 'Published vs Draft Version',
  defaultOpen,
  hasPublishedBaseline = true,
}: {
  rows: FieldComparisonRow[];
  title?: string;
  defaultOpen?: boolean;
  hasPublishedBaseline?: boolean;
}) {
  const changedRows = React.useMemo(
    () => rows.filter((row) => row.isChanged),
    [rows],
  );
  const [showAll, setShowAll] = React.useState(false);
  const [open, setOpen] = React.useState(defaultOpen ?? changedRows.length > 0);

  React.useEffect(() => {
    if (changedRows.length > 0) {
      setOpen(true);
    } else if (defaultOpen === false) {
      setOpen(false);
      setShowAll(false);
    }
  }, [changedRows.length, defaultOpen]);

  if (rows.length === 0) return null;

  const visibleRows = showAll || changedRows.length === 0 ? rows : changedRows;

  return (
    <div className="rounded-lg border border-[#D8E3E1] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="flex cursor-pointer items-center gap-2 text-left text-xs font-semibold text-[#1A2423]"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#4A5D5B]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[#4A5D5B]" />
          )}
          <GitCompare className="h-3.5 w-3.5 text-[#1E5F5B]" />
          <span>{title}</span>
          {!hasPublishedBaseline ? (
            <Badge variant="warning">Draft Only (Not Published)</Badge>
          ) : changedRows.length > 0 ? (
            <Badge variant="warning">
              {changedRows.length} draft{' '}
              {changedRows.length === 1 ? 'difference' : 'differences'}
            </Badge>
          ) : (
            <Badge variant="success">Synced with Published</Badge>
          )}
        </button>

        {open && changedRows.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="text-xs font-medium text-[#1E5F5B] hover:underline"
          >
            {showAll
              ? `Show modified only (${changedRows.length})`
              : `Show all fields (${rows.length})`}
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="divide-y divide-[#E6ECEA] border-t border-[#E6ECEA]">
          {visibleRows.map((row) => (
            <div
              key={row.key}
              className="grid grid-cols-1 gap-2 px-3.5 py-2.5 text-xs md:grid-cols-12"
            >
              <div className="flex items-start gap-1.5 font-semibold text-[#1A2423] md:col-span-3">
                <span>{row.label}</span>
                {row.isChanged && hasPublishedBaseline ? (
                  <span className="rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-semibold text-[#92400E]">
                    Modified
                  </span>
                ) : null}
              </div>
              <div className="rounded bg-[#F8FAF9] p-2 text-[#4A5D5B] md:col-span-4">
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[#7A8C89]">
                  Published (Live Website)
                </span>
                <p className="whitespace-pre-line break-words">
                  {row.publishedValue}
                </p>
              </div>
              <div
                className={
                  row.isChanged
                    ? 'rounded border border-[#FDE68A] bg-[#FEF3C7]/35 p-2 text-[#1A2423] md:col-span-5'
                    : 'rounded bg-[#F8FAF9] p-2 text-[#4A5D5B] md:col-span-5'
                }
              >
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[#7A8C89]">
                  Draft Version (Editor / Saved)
                </span>
                <p className="whitespace-pre-line break-words">
                  {row.currentValue}
                </p>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
