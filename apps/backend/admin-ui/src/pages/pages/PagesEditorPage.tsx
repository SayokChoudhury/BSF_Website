import * as React from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  ImagePlus,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { ContentStatusBadge } from '@/components/cms/ContentStatusBadge';
import {
  computeDraftOnlySectionRows,
  computePageMetaComparison,
  computeSectionComparison,
  FieldPublishedHint,
  SectionDiffSummaryCard,
} from '@/components/cms/PageDiffPanel';
import { MediaPickerModal } from '@/components/media/MediaPickerModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  createPreviewToken,
  fetchAdminPages,
  fetchDraftPagePreview,
  publishAdminPage,
  unpublishAdminPage,
  updateAdminPage,
  updateAdminPageSection,
} from '@/lib/api-client';
import { cn } from '@/lib/utils';
import {
  formatAdminTimestamp,
  type PageSectionView,
  type PreviewTokenResponse,
  type WebsitePageView,
} from '@/types/cms';
import type { MediaAssetView } from '@/types/media';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15 disabled:cursor-not-allowed disabled:bg-[#F1F5F4]';

const SHARED_SECTION_NOTICE_MAP: Record<
  string,
  { badge: string; message: string }
> = {
  'home:mission_vision': {
    badge: 'Synced with /about',
    message:
      'Shared content with /about (Vision Mission). Saving live or publishing automatically updates both /home and /about.',
  },
  'about:vision_mission': {
    badge: 'Synced with /home',
    message:
      'Shared content with /home (Mission Vision). Saving live or publishing automatically updates both /about and /home.',
  },
};

const SECTION_GUIDANCE_MAP: Record<string, string> = {
  'home:contact_summary':
    'Leave tile value fields (Location Text, Telephone Text, Whatsapp Text, Email Address, Office Hours Text, Map Cta Href) blank to automatically display the verified values saved under Settings → Bolpur Contact & Map. Non-placeholder values entered here override only the Homepage Contact Summary tiles.',
};

interface PageMetaDraft {
  title: string;
  seoTitle: string;
  seoDescription: string;
}

interface SectionDraft {
  heading: string;
  subheading: string;
  displayOrder: string;
  isVisible: boolean;
  bodyObject: Record<string, unknown>;
  rawJson: string;
  rawMode: boolean;
}

function formatFieldLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

function buildSectionDraft(section: PageSectionView): SectionDraft {
  const bodyObject = isPlainRecord(section.bodyJson) ? section.bodyJson : {};
  return {
    heading: section.heading ?? '',
    subheading: section.subheading ?? '',
    displayOrder: String(section.displayOrder),
    isVisible: section.isVisible,
    bodyObject,
    rawJson: JSON.stringify(bodyObject, null, 2),
    rawMode: false,
  };
}

function buildPageMetaDraft(page: WebsitePageView): PageMetaDraft {
  return {
    title: page.title,
    seoTitle: page.seoTitle ?? '',
    seoDescription: page.seoDescription ?? '',
  };
}

function resolveSectionBodyForComparison(
  draft: SectionDraft,
): Record<string, unknown> {
  if (!draft.rawMode) return draft.bodyObject;
  try {
    const parsed = JSON.parse(draft.rawJson) as unknown;
    return isPlainRecord(parsed) ? parsed : draft.bodyObject;
  } catch {
    return draft.bodyObject;
  }
}

function getComparableSectionState(
  section: PageSectionView,
  draft: SectionDraft,
) {
  const parsedOrder = Number.parseInt(draft.displayOrder, 10);
  return {
    heading: draft.heading.trim() || null,
    subheading: draft.subheading.trim() || null,
    displayOrder: Number.isNaN(parsedOrder)
      ? section.displayOrder
      : parsedOrder,
    isVisible: draft.isVisible,
    bodyJson: resolveSectionBodyForComparison(draft),
  };
}

export function PagesEditorPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('content:write');
  const canPublish = hasPermission('content:publish');

  const [pages, setPages] = React.useState<WebsitePageView[]>([]);
  const [selectedSlug, setSelectedSlug] = React.useState<string>('');
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [pageMeta, setPageMeta] = React.useState<PageMetaDraft>({
    title: '',
    seoTitle: '',
    seoDescription: '',
  });
  const [sectionDrafts, setSectionDrafts] = React.useState<
    Record<string, SectionDraft>
  >({});
  const [expandedSections, setExpandedSections] = React.useState<
    Record<string, boolean>
  >({});

  const [savingPageMode, setSavingPageMode] = React.useState<
    'save' | 'draft' | 'publish' | 'unpublish' | null
  >(null);
  const [savingSectionKey, setSavingSectionKey] = React.useState<string | null>(
    null,
  );
  const [issuingPreview, setIssuingPreview] = React.useState(false);
  const [previewInfo, setPreviewInfo] =
    React.useState<PreviewTokenResponse | null>(null);
  const [verifiedPreviewPayload, setVerifiedPreviewPayload] =
    React.useState<WebsitePageView | null>(null);
  const [loadingPreviewPayload, setLoadingPreviewPayload] =
    React.useState(false);
  const [showAllDraftSections, setShowAllDraftSections] = React.useState(false);
  const [mediaTarget, setMediaTarget] = React.useState<{
    sectionKey: string;
    fieldKey?: string;
  } | null>(null);

  const selectedPage = React.useMemo(
    () => pages.find((page) => page.slug === selectedSlug) ?? null,
    [pages, selectedSlug],
  );

  const publishedSectionsMap = React.useMemo(() => {
    const map = new Map<
      string,
      NonNullable<WebsitePageView['publishedSnapshot']>['sections'][number]
    >();
    if (!selectedPage?.publishedSnapshot) return map;
    for (const sec of selectedPage.publishedSnapshot.sections) {
      map.set(sec.sectionKey, sec);
    }
    return map;
  }, [selectedPage]);

  const pageMetaRows = React.useMemo(
    () =>
      selectedPage
        ? computePageMetaComparison(pageMeta, selectedPage.publishedSnapshot)
        : [],
    [pageMeta, selectedPage],
  );

  const pageMetaRowMap = React.useMemo(
    () => new Map(pageMetaRows.map((row) => [row.key, row])),
    [pageMetaRows],
  );

  const changedMetaRows = React.useMemo(
    () => pageMetaRows.filter((row) => row.isChanged),
    [pageMetaRows],
  );

  const metaHasUnsavedEdits = React.useMemo(() => {
    if (!selectedPage) return false;
    return computePageMetaComparison(pageMeta, {
      title: selectedPage.title,
      seoTitle: selectedPage.seoTitle,
      seoDescription: selectedPage.seoDescription,
      publishedAt: selectedPage.publishedAt,
      sections: [],
    }).some((row) => row.isChanged);
  }, [pageMeta, selectedPage]);

  const sectionOverviewList = React.useMemo(() => {
    if (!selectedPage) return [];
    return selectedPage.sections.map((sec) => {
      const draft = sectionDrafts[sec.sectionKey] ?? buildSectionDraft(sec);
      const currentState = getComparableSectionState(sec, draft);
      const hasUnsavedEdits = computeSectionComparison(currentState, sec).some(
        (row) => row.isChanged,
      );
      const publishedSec = publishedSectionsMap.get(sec.sectionKey);
      const rows = selectedPage.publishedSnapshot
        ? computeSectionComparison(
            currentState,
            publishedSec ?? {
              sectionKey: sec.sectionKey,
              heading: null,
              subheading: null,
              bodyJson: {},
              displayOrder: sec.displayOrder,
              isVisible: false,
            },
          )
        : computeDraftOnlySectionRows(currentState);
      const changedCount = selectedPage.publishedSnapshot
        ? rows.filter((r) => r.isChanged).length
        : rows.length;
      const savedDiffCount = publishedSec
        ? computeSectionComparison(sec, publishedSec).filter((r) => r.isChanged)
            .length
        : selectedPage.publishedSnapshot
          ? rows.length
          : 0;

      return {
        id: sec.id,
        sectionKey: sec.sectionKey,
        rows,
        changedCount,
        hasUnsavedEdits,
        hasSavedDraftDiff: savedDiffCount > 0,
      };
    });
  }, [publishedSectionsMap, sectionDrafts, selectedPage]);

  const modifiedSections = React.useMemo(
    () =>
      selectedPage?.publishedSnapshot
        ? sectionOverviewList.filter((item) => item.changedCount > 0)
        : [],
    [sectionOverviewList, selectedPage],
  );

  const totalUnsavedEdits = React.useMemo(
    () =>
      (metaHasUnsavedEdits ? 1 : 0) +
      sectionOverviewList.filter((item) => item.hasUnsavedEdits).length,
    [metaHasUnsavedEdits, sectionOverviewList],
  );

  const isPublishedAndSynced = Boolean(
    selectedPage &&
      selectedPage.status === 'PUBLISHED' &&
      changedMetaRows.length === 0 &&
      modifiedSections.length === 0 &&
      totalUnsavedEdits === 0,
  );

  const hydrateDraftsFromPage = React.useCallback((page: WebsitePageView) => {
    setPageMeta(buildPageMetaDraft(page));
    const drafts: Record<string, SectionDraft> = {};
    const expanded: Record<string, boolean> = {};
    page.sections.forEach((section, index) => {
      drafts[section.sectionKey] = buildSectionDraft(section);
      expanded[section.sectionKey] = index === 0;
    });
    setSectionDrafts(drafts);
    setExpandedSections((prev) => ({ ...expanded, ...prev }));
  }, []);

  const loadPages = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminPages();
      setPages(list);
      if (list.length > 0) {
        const nextSlug =
          list.find((p) => p.slug === selectedSlug)?.slug ?? list[0].slug;
        setSelectedSlug(nextSlug);
        const target = list.find((p) => p.slug === nextSlug);
        if (target) hydrateDraftsFromPage(target);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load website pages.',
      );
    } finally {
      setLoading(false);
    }
  }, [hydrateDraftsFromPage, selectedSlug]);

  React.useEffect(() => {
    void loadPages();
    // Initial load only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSelectPage(page: WebsitePageView) {
    setSelectedSlug(page.slug);
    setPreviewInfo(null);
    setVerifiedPreviewPayload(null);
    setError(null);
    setNotice(null);
    hydrateDraftsFromPage(page);
  }

  function applyUpdatedPage(
    updated: WebsitePageView,
    options: { syncPageMeta?: boolean; syncSectionKey?: string | 'all' } = {
      syncPageMeta: true,
      syncSectionKey: 'all',
    },
  ) {
    setPages((prev) =>
      prev.map((page) => (page.slug === updated.slug ? updated : page)),
    );
    if (options.syncPageMeta) {
      setPageMeta(buildPageMetaDraft(updated));
    }
    if (options.syncSectionKey === 'all') {
      const nextDrafts: Record<string, SectionDraft> = {};
      for (const sec of updated.sections) {
        nextDrafts[sec.sectionKey] = buildSectionDraft(sec);
      }
      setSectionDrafts(nextDrafts);
    } else if (options.syncSectionKey) {
      const targetSec = updated.sections.find(
        (sec) => sec.sectionKey === options.syncSectionKey,
      );
      if (targetSec) {
        setSectionDrafts((prev) => ({
          ...prev,
          [targetSec.sectionKey]: buildSectionDraft(targetSec),
        }));
      }
    }
  }

  async function refreshAllPagesInBackground() {
    try {
      const latest = await fetchAdminPages();
      setPages(latest);
    } catch {
      // Best-effort refresh for paired shared sections
    }
  }

  async function handleSavePageMeta(asDraft: boolean) {
    if (!selectedPage || !canWrite) return;
    if (pageMeta.title.trim().length < 2) {
      setError('Page title must be at least 2 characters long.');
      return;
    }

    setSavingPageMode(asDraft ? 'draft' : 'save');
    setError(null);
    setNotice(null);
    try {
      const updated = await updateAdminPage(selectedPage.slug, {
        title: pageMeta.title.trim(),
        seoTitle: pageMeta.seoTitle.trim() ? pageMeta.seoTitle.trim() : null,
        seoDescription: pageMeta.seoDescription.trim()
          ? pageMeta.seoDescription.trim()
          : null,
        ...(asDraft ? { status: 'DRAFT' as const } : {}),
      });
      applyUpdatedPage(updated, { syncPageMeta: true });
      setNotice(
        asDraft
          ? `Saved "${updated.title}" as an unpublished DRAFT. Click "Publish Draft Changes" to push this page live.`
          : updated.status === 'PUBLISHED'
            ? `Saved and published page details live on "${updated.title}".`
            : `Saved draft page details for "${updated.title}". Click "Publish Draft Changes" to make this page live.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save page changes.',
      );
    } finally {
      setSavingPageMode(null);
    }
  }

  async function handlePublishToggle(action: 'publish' | 'unpublish') {
    if (!selectedPage || !canPublish) return;
    if (action === 'publish' && totalUnsavedEdits > 0) {
      setError(
        'You have unsaved edits in the editor. Save each modified section or page details before publishing.',
      );
      return;
    }
    setSavingPageMode(action);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminPage(selectedPage.slug)
          : await unpublishAdminPage(selectedPage.slug);
      applyUpdatedPage(updated);
      if (
        action === 'publish' &&
        (selectedPage.slug === 'home' || selectedPage.slug === 'about')
      ) {
        void refreshAllPagesInBackground();
      }
      setNotice(
        action === 'publish'
          ? `Published "${updated.title}" — the current draft version is now live on the public website.`
          : `"${updated.title}" has been unpublished and is no longer shown on the public website.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Unable to ${action} page.`,
      );
    } finally {
      setSavingPageMode(null);
    }
  }

  async function handlePreviewPage() {
    if (!selectedPage) return;
    setIssuingPreview(true);
    setError(null);
    try {
      const tokenRes = await createPreviewToken('page', selectedPage.slug);
      setPreviewInfo(tokenRes);
      setVerifiedPreviewPayload(null);
      window.open(tokenRes.previewUrl, '_blank', 'noopener,noreferrer');
      setNotice(
        `Opened draft preview for "/${selectedPage.slug}" in a new tab (valid for 5 minutes).`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to generate preview token.',
      );
    } finally {
      setIssuingPreview(false);
    }
  }

  async function handleInspectDraftPayload() {
    if (!previewInfo) return;
    setLoadingPreviewPayload(true);
    setError(null);
    try {
      const payload = await fetchDraftPagePreview(
        previewInfo.slug,
        previewInfo.token,
      );
      setVerifiedPreviewPayload(payload);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to fetch draft preview payload.',
      );
    } finally {
      setLoadingPreviewPayload(false);
    }
  }

  function updateDraft(
    sectionKey: string,
    updater: (prev: SectionDraft) => SectionDraft,
  ) {
    setSectionDrafts((prev) => {
      const existing = prev[sectionKey];
      if (!existing) return prev;
      return { ...prev, [sectionKey]: updater(existing) };
    });
  }

  function handleBodyFieldChange(
    sectionKey: string,
    fieldKey: string,
    value: unknown,
  ) {
    updateDraft(sectionKey, (draft) => {
      const nextBody = { ...draft.bodyObject, [fieldKey]: value };
      return {
        ...draft,
        bodyObject: nextBody,
        rawJson: JSON.stringify(nextBody, null, 2),
      };
    });
  }

  function handleToggleRawMode(sectionKey: string) {
    const draft = sectionDrafts[sectionKey];
    if (!draft) return;

    if (draft.rawMode) {
      try {
        const parsed = JSON.parse(draft.rawJson) as unknown;
        if (!isPlainRecord(parsed)) {
          setError('Section body JSON must be a valid JSON object.');
          return;
        }
        setError(null);
        updateDraft(sectionKey, (prev) => ({
          ...prev,
          bodyObject: parsed,
          rawMode: false,
        }));
      } catch {
        setError('Fix invalid JSON syntax before switching back to fields view.');
      }
    } else {
      updateDraft(sectionKey, (prev) => ({
        ...prev,
        rawJson: JSON.stringify(prev.bodyObject, null, 2),
        rawMode: true,
      }));
    }
  }

  async function handleSaveSection(sectionKey: string, saveAsDraft: boolean) {
    if (!selectedPage || !canWrite) return;
    const draft = sectionDrafts[sectionKey];
    if (!draft) return;

    let bodyJson = draft.bodyObject;
    if (draft.rawMode) {
      try {
        const parsed = JSON.parse(draft.rawJson) as unknown;
        if (!isPlainRecord(parsed)) {
          setError('Section body JSON must be a valid JSON object.');
          return;
        }
        bodyJson = parsed;
      } catch {
        setError(`Section "${sectionKey}" contains invalid JSON.`);
        return;
      }
    }

    const parsedOrder = Number.parseInt(draft.displayOrder, 10);
    if (Number.isNaN(parsedOrder) || parsedOrder < 0 || parsedOrder > 1000) {
      setError('Display order must be a whole number between 0 and 1000.');
      return;
    }

    setSavingSectionKey(sectionKey);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateAdminPageSection(
        selectedPage.slug,
        sectionKey,
        {
          heading: draft.heading.trim() ? draft.heading.trim() : null,
          subheading: draft.subheading.trim() ? draft.subheading.trim() : null,
          bodyJson,
          displayOrder: parsedOrder,
          isVisible: draft.isVisible,
          saveAsDraft,
        },
      );
      applyUpdatedPage(updated, {
        syncPageMeta: false,
        syncSectionKey: sectionKey,
      });
      const isSharedSection = Boolean(
        SHARED_SECTION_NOTICE_MAP[`${selectedPage.slug}:${sectionKey}`],
      );
      if (isSharedSection && !saveAsDraft) {
        void refreshAllPagesInBackground();
      }
      setNotice(
        saveAsDraft
          ? `Saved section "${sectionKey}" as an unpublished DRAFT on "${updated.title}". Click "Publish Draft Changes" above to publish live.`
          : updated.status === 'PUBLISHED'
            ? isSharedSection
              ? `Saved and published "${sectionKey}" live across /home and /about.`
              : `Saved and published section "${sectionKey}" live on "${updated.title}".`
            : `Saved section "${sectionKey}" to Draft on "${updated.title}". Click "Publish Draft Changes" above to make this page live.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to update page section.',
      );
    } finally {
      setSavingSectionKey(null);
    }
  }

  function handleMediaPicked(asset: MediaAssetView) {
    if (!mediaTarget) return;
    const { sectionKey, fieldKey } = mediaTarget;
    if (fieldKey) {
      handleBodyFieldChange(sectionKey, fieldKey, asset.publicUrl);
    } else {
      handleBodyFieldChange(sectionKey, 'imageUrl', asset.publicUrl);
      handleBodyFieldChange(sectionKey, 'imageAlt', asset.altText);
    }
    setMediaTarget(null);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            Pages &amp; Sections Editor
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Update website page headings, narratives, SEO metadata, and preview
            drafts safely before publishing.
          </p>
        </div>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {previewInfo ? (
        <Card className="border-[#B9E9E4] bg-[#EEF4F3]/60">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 text-xs text-[#1A2423]">
              <p className="font-semibold text-[#1E5F5B]">
                Active 5-Minute Draft Preview Token (/{previewInfo.slug})
              </p>
              <p className="text-[#4A5D5B]">
                Expires at {formatAdminTimestamp(previewInfo.expiresAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleInspectDraftPayload()}
                disabled={loadingPreviewPayload}
              >
                <Eye className="h-3.5 w-3.5" />
                {loadingPreviewPayload
                  ? 'Loading Draft...'
                  : 'Inspect Verified Draft'}
              </Button>
              <a
                href={previewInfo.previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1E5F5B] px-3 text-xs font-medium text-white transition-colors hover:bg-[#164845]"
              >
                Open Frontend Preview
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </CardContent>
          {verifiedPreviewPayload ? (
            <div className="space-y-4 border-t border-[#D8E3E1] bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1A2423]">
                  Verified Draft vs. Published Snapshot (
                  {verifiedPreviewPayload.sections.length} sections)
                </span>
                <button
                  type="button"
                  onClick={() => setVerifiedPreviewPayload(null)}
                  className="text-xs text-[#4A5D5B] hover:text-[#1A2423]"
                >
                  Hide
                </button>
              </div>
              {verifiedPreviewPayload.publishedSnapshot ? (
                <div className="space-y-3">
                  <SectionDiffSummaryCard
                    rows={computePageMetaComparison(
                      {
                        title: verifiedPreviewPayload.title,
                        seoTitle: verifiedPreviewPayload.seoTitle ?? '',
                        seoDescription:
                          verifiedPreviewPayload.seoDescription ?? '',
                      },
                      verifiedPreviewPayload.publishedSnapshot,
                    )}
                    title="Page Details & SEO Metadata"
                  />
                  {verifiedPreviewPayload.sections.map((sec) => {
                    const pubSec =
                      verifiedPreviewPayload.publishedSnapshot?.sections.find(
                        (s) => s.sectionKey === sec.sectionKey,
                      );
                    const secRows = computeSectionComparison(sec, pubSec);
                    const secChangedCount = secRows.filter(
                      (r) => r.isChanged,
                    ).length;
                    return (
                      <SectionDiffSummaryCard
                        key={sec.id}
                        rows={secRows}
                        title={`${formatFieldLabel(sec.sectionKey)} Section`}
                        defaultOpen={secChangedCount > 0}
                      />
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-3">
                  <Alert variant="warning">
                    This page has not been published yet. Below is the complete
                    Draft Version returned by the preview endpoint.
                  </Alert>
                  {verifiedPreviewPayload.sections.map((sec) => (
                    <SectionDiffSummaryCard
                      key={sec.id}
                      rows={computeDraftOnlySectionRows(sec)}
                      title={`${formatFieldLabel(sec.sectionKey)} Section`}
                      hasPublishedBaseline={false}
                      defaultOpen={true}
                    />
                  ))}
                </div>
              )}
              <details className="rounded-md border border-[#E6ECEA] bg-[#F8FAF9] p-3">
                <summary className="cursor-pointer text-xs font-semibold text-[#4A5D5B]">
                  Raw Verified Draft &amp; Published Payload (JSON)
                </summary>
                <pre className="mt-2 max-h-60 overflow-auto rounded bg-white p-3 text-xs text-[#1A2423]">
                  {JSON.stringify(verifiedPreviewPayload, null, 2)}
                </pre>
              </details>
            </div>
          ) : null}
        </Card>
      ) : null}

      {loading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            Loading website pages...
          </CardContent>
        </Card>
      ) : pages.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            No CMS pages found. Run database seeding to initialize website
            pages.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Page selector column */}
          <Card className="lg:col-span-4 xl:col-span-3">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold text-[#1A2423]">
                Website Pages ({pages.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 p-3 pt-0">
              {pages.map((page) => {
                const isSelected = page.slug === selectedPage?.slug;
                return (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => handleSelectPage(page)}
                    className={cn(
                      'flex w-full cursor-pointer flex-col gap-1 rounded-md border px-3 py-2.5 text-left transition-colors',
                      isSelected
                        ? 'border-[#1E5F5B] bg-[#EEF4F3]'
                        : 'border-transparent bg-white hover:border-[#D8E3E1] hover:bg-[#F8FAF9]',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-[#1A2423]">
                        <FileText className="h-3.5 w-3.5 text-[#1E5F5B]" />
                        {page.title}
                      </span>
                      <ContentStatusBadge status={page.status} />
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#4A5D5B]">
                      <span>/{page.slug}</span>
                      <span>
                        {page.sections.length}{' '}
                        {page.sections.length === 1 ? 'section' : 'sections'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {/* Active page editor */}
          {selectedPage ? (
            <div className="space-y-6 lg:col-span-8 xl:col-span-9">
              {/* Top action bar */}
              <Card>
                <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-semibold text-[#1A2423]">
                        {selectedPage.title}
                      </h3>
                      <Badge variant="brand">/{selectedPage.slug}</Badge>
                      <ContentStatusBadge status={selectedPage.status} />
                      {totalUnsavedEdits > 0 ? (
                        <Badge variant="warning">
                          {totalUnsavedEdits} unsaved{' '}
                          {totalUnsavedEdits === 1 ? 'change' : 'changes'}
                        </Badge>
                      ) : selectedPage.status === 'PUBLISHED' &&
                        changedMetaRows.length === 0 &&
                        modifiedSections.length === 0 ? (
                        <Badge variant="success">Live &amp; Synced</Badge>
                      ) : selectedPage.status === 'DRAFT' ? (
                        <Badge variant="warning">Unpublished Draft</Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-[#4A5D5B]">
                      Draft saved {formatAdminTimestamp(selectedPage.updatedAt)}
                      {selectedPage.publishedAt
                        ? ` · Last published ${formatAdminTimestamp(selectedPage.publishedAt)}`
                        : ' · Not yet published'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canWrite ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleSavePageMeta(true)}
                        disabled={savingPageMode !== null}
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingPageMode === 'draft'
                          ? 'Saving Draft...'
                          : 'Save Page as Draft'}
                      </Button>
                    ) : null}

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handlePreviewPage()}
                      disabled={issuingPreview}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {issuingPreview ? 'Preparing...' : 'Preview Draft'}
                    </Button>

                    {canPublish && selectedPage.status === 'PUBLISHED' ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handlePublishToggle('unpublish')}
                        disabled={savingPageMode !== null}
                      >
                        {savingPageMode === 'unpublish'
                          ? 'Unpublishing...'
                          : 'Unpublish'}
                      </Button>
                    ) : null}

                    {canPublish ? (
                      <Button
                        type="button"
                        size="sm"
                        variant={isPublishedAndSynced ? 'outline' : 'default'}
                        onClick={() => void handlePublishToggle('publish')}
                        disabled={
                          savingPageMode !== null || isPublishedAndSynced
                        }
                        title={
                          isPublishedAndSynced
                            ? 'Current draft is already published live on the website'
                            : 'Publish the saved draft version to the live website'
                        }
                      >
                        {isPublishedAndSynced ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#065F46]" />
                        ) : (
                          <Globe className="h-3.5 w-3.5" />
                        )}
                        {savingPageMode === 'publish'
                          ? 'Publishing...'
                          : isPublishedAndSynced
                            ? 'Published (Live)'
                            : selectedPage.status === 'DRAFT'
                              ? 'Publish Draft Changes'
                              : 'Publish Page'}
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>

              {/* Version & Publishing Status + Complete Draft Version Panel */}
              <Card
                className={cn(
                  'border',
                  selectedPage.status === 'DRAFT' ||
                    changedMetaRows.length > 0 ||
                    modifiedSections.length > 0 ||
                    totalUnsavedEdits > 0
                    ? 'border-[#FDE68A] bg-[#FEF3C7]/25'
                    : 'border-[#B9E9E4] bg-[#EEF4F3]/45',
                )}
              >
                <CardContent className="space-y-4 p-4 text-xs">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-[#D8E3E1] bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#1A2423]">
                          Published Version (Live Website)
                        </span>
                        {selectedPage.status === 'PUBLISHED' ? (
                          <Badge variant="success">Live on /{selectedPage.slug}</Badge>
                        ) : selectedPage.status === 'DRAFT' ? (
                          <Badge variant="warning">Paused in Draft Mode</Badge>
                        ) : (
                          <Badge variant="neutral">Unpublished (Offline)</Badge>
                        )}
                      </div>
                      <p className="mt-1.5 text-[#4A5D5B]">
                        {selectedPage.status === 'PUBLISHED'
                          ? `Public website is actively serving the published version (${formatAdminTimestamp(
                              selectedPage.publishedSnapshot?.publishedAt ??
                                selectedPage.publishedAt ??
                                selectedPage.updatedAt,
                            )}).`
                          : selectedPage.status === 'DRAFT'
                            ? `Public route /${selectedPage.slug} stays offline while this page is in Draft status until you click "Publish Draft Changes".`
                            : 'This page is currently unpublished and hidden from public visitors.'}
                      </p>
                    </div>

                    <div className="rounded-lg border border-[#D8E3E1] bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#1A2423]">
                          Draft Version (Pages &amp; Sections Editor)
                        </span>
                        {totalUnsavedEdits > 0 ? (
                          <Badge variant="warning">Unsaved Edits in Form</Badge>
                        ) : selectedPage.status === 'DRAFT' ||
                          changedMetaRows.length > 0 ||
                          modifiedSections.length > 0 ? (
                          <Badge variant="warning">Draft Pending Publish</Badge>
                        ) : selectedPage.status === 'PUBLISHED' ? (
                          <Badge variant="success">Synced with Published</Badge>
                        ) : (
                          <Badge variant="neutral">Draft Saved</Badge>
                        )}
                      </div>
                      <p className="mt-1.5 text-[#4A5D5B]">
                        {totalUnsavedEdits > 0
                          ? `You have ${totalUnsavedEdits} unsaved editor ${totalUnsavedEdits === 1 ? 'change' : 'changes'}. Save your section or page details, then publish when ready.`
                          : selectedPage.status === 'PUBLISHED' &&
                              changedMetaRows.length === 0 &&
                              modifiedSections.length === 0
                            ? `All saved draft fields match the live published website (last saved ${formatAdminTimestamp(selectedPage.updatedAt)}).`
                            : `Draft version last saved ${formatAdminTimestamp(selectedPage.updatedAt)}${
                                modifiedSections.length > 0
                                  ? ` with ${modifiedSections.length} modified ${modifiedSections.length === 1 ? 'section' : 'sections'}`
                                  : ''
                              }. Click "Publish Draft Changes" above to publish live.`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {changedMetaRows.length > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            document
                              .getElementById('page-meta-card')
                              ?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'start',
                              })
                          }
                          className="cursor-pointer rounded-full border border-[#F59E0B]/40 bg-white px-2.5 py-0.5 text-xs font-semibold text-[#92400E] hover:bg-[#FEF3C7]"
                        >
                          Page Metadata ({changedMetaRows.length} modified
                          {metaHasUnsavedEdits ? ' · unsaved' : ''})
                        </button>
                      ) : null}
                      {modifiedSections.map((mod) => (
                        <button
                          key={mod.sectionKey}
                          type="button"
                          onClick={() => {
                            setExpandedSections((prev) => ({
                              ...prev,
                              [mod.sectionKey]: true,
                            }));
                            document
                              .getElementById(`section-card-${mod.sectionKey}`)
                              ?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'start',
                              });
                          }}
                          className="cursor-pointer rounded-full border border-[#F59E0B]/40 bg-white px-2.5 py-0.5 text-xs font-semibold text-[#92400E] hover:bg-[#FEF3C7]"
                        >
                          {formatFieldLabel(mod.sectionKey)} (
                          {mod.changedCount} modified
                          {mod.hasUnsavedEdits ? ' · unsaved' : ''})
                        </button>
                      ))}
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowAllDraftSections((prev) => !prev)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {showAllDraftSections
                        ? 'Hide Draft Comparison'
                        : 'Compare Full Draft vs Published'}
                    </Button>
                  </div>

                  {showAllDraftSections ||
                  changedMetaRows.length > 0 ||
                  modifiedSections.length > 0 ? (
                    <div className="space-y-3 pt-1">
                      {(showAllDraftSections || changedMetaRows.length > 0) &&
                      pageMetaRows.length > 0 ? (
                        <SectionDiffSummaryCard
                          key={`overview-meta-${selectedPage.id}-${showAllDraftSections ? 'all' : 'diff'}`}
                          rows={pageMetaRows}
                          title="Page Details & SEO Metadata"
                          defaultOpen={
                            showAllDraftSections || changedMetaRows.length > 0
                          }
                        />
                      ) : null}

                      {(showAllDraftSections
                        ? sectionOverviewList
                        : modifiedSections
                      ).map((mod) => (
                        <SectionDiffSummaryCard
                          key={`overview-sec-${mod.id}-${showAllDraftSections ? 'all' : 'diff'}`}
                          rows={mod.rows}
                          title={`${formatFieldLabel(mod.sectionKey)} Section`}
                          hasPublishedBaseline={Boolean(
                            selectedPage.publishedSnapshot,
                          )}
                          defaultOpen={
                            showAllDraftSections ||
                            !selectedPage.publishedSnapshot ||
                            mod.changedCount > 0
                          }
                        />
                      ))}
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              {/* Page metadata & SEO */}
              <Card id="page-meta-card">
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="text-base">
                    Page Details &amp; SEO Metadata
                  </CardTitle>
                  {changedMetaRows.length > 0 ? (
                    <Badge variant="warning">
                      {changedMetaRows.length} modified
                    </Badge>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-4">
                  <SectionDiffSummaryCard
                    key={`meta-diff-${selectedPage.id}`}
                    rows={pageMetaRows}
                    title="Published vs Current Page Details"
                    defaultOpen={changedMetaRows.length > 0}
                  />
                  <div className="space-y-1.5">
                    <Label htmlFor="page-title">Page Title</Label>
                    <Input
                      id="page-title"
                      value={pageMeta.title}
                      onChange={(e) =>
                        setPageMeta((prev) => ({
                          ...prev,
                          title: e.target.value,
                        }))
                      }
                      maxLength={200}
                      disabled={!canWrite}
                    />
                    <FieldPublishedHint row={pageMetaRowMap.get('title')} />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="page-seo-title">SEO Title</Label>
                      <span className="text-xs text-[#7A8C89]">
                        {pageMeta.seoTitle.length}/160
                      </span>
                    </div>
                    <Input
                      id="page-seo-title"
                      value={pageMeta.seoTitle}
                      onChange={(e) =>
                        setPageMeta((prev) => ({
                          ...prev,
                          seoTitle: e.target.value,
                        }))
                      }
                      maxLength={160}
                      placeholder="Optional search engine title"
                      disabled={!canWrite}
                    />
                    <FieldPublishedHint row={pageMetaRowMap.get('seoTitle')} />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="page-seo-desc">SEO Description</Label>
                      <span className="text-xs text-[#7A8C89]">
                        {pageMeta.seoDescription.length}/320
                      </span>
                    </div>
                    <textarea
                      id="page-seo-desc"
                      rows={3}
                      value={pageMeta.seoDescription}
                      onChange={(e) =>
                        setPageMeta((prev) => ({
                          ...prev,
                          seoDescription: e.target.value,
                        }))
                      }
                      maxLength={320}
                      placeholder="Concise search snippet describing this page"
                      className={TEXTAREA_CLASSES}
                      disabled={!canWrite}
                    />
                    <FieldPublishedHint
                      row={pageMetaRowMap.get('seoDescription')}
                    />
                  </div>

                  {canWrite ? (
                    <div className="flex justify-end gap-2 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleSavePageMeta(false)}
                        disabled={savingPageMode !== null}
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingPageMode === 'save'
                          ? 'Saving...'
                          : selectedPage.status === 'PUBLISHED'
                            ? 'Save & Update Live'
                            : 'Save Draft Details'}
                      </Button>
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              {/* Editable sections */}
              <div className="space-y-4">
                <h4 className="text-sm font-semibold uppercase tracking-wide text-[#4A5D5B]">
                  Page Sections ({selectedPage.sections.length})
                </h4>

                {selectedPage.sections.map((section) => {
                  const draft =
                    sectionDrafts[section.sectionKey] ??
                    buildSectionDraft(section);
                  const isExpanded =
                    expandedSections[section.sectionKey] ?? false;
                  const isSaving = savingSectionKey === section.sectionKey;
                  const currentSectionState = getComparableSectionState(
                    section,
                    draft,
                  );
                  const publishedSection =
                    publishedSectionsMap.get(section.sectionKey) ??
                    (selectedPage.publishedSnapshot
                      ? {
                          sectionKey: section.sectionKey,
                          heading: null,
                          subheading: null,
                          bodyJson: {},
                          displayOrder: section.displayOrder,
                          isVisible: false,
                        }
                      : undefined);
                  const diffRows = computeSectionComparison(
                    currentSectionState,
                    publishedSection,
                  );
                  const diffRowMap = new Map(
                    diffRows.map((row) => [row.key, row]),
                  );
                  const modifiedCount = diffRows.filter(
                    (row) => row.isChanged,
                  ).length;
                  const unsavedCount = computeSectionComparison(
                    currentSectionState,
                    section,
                  ).filter((row) => row.isChanged).length;
                  const sharedNotice =
                    SHARED_SECTION_NOTICE_MAP[
                      `${selectedPage.slug}:${section.sectionKey}`
                    ];
                  const guidanceMessage =
                    SECTION_GUIDANCE_MAP[
                      `${selectedPage.slug}:${section.sectionKey}`
                    ];

                  return (
                    <Card
                      key={section.id}
                      id={`section-card-${section.sectionKey}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSections((prev) => ({
                              ...prev,
                              [section.sectionKey]: !isExpanded,
                            }))
                          }
                          className="flex cursor-pointer flex-wrap items-center gap-2.5 text-left"
                        >
                          <Badge variant="brand">
                            {formatFieldLabel(section.sectionKey)}
                          </Badge>
                          <span className="text-sm font-semibold text-[#1A2423]">
                            {draft.heading ||
                              `${formatFieldLabel(section.sectionKey)} Section`}
                          </span>
                          {sharedNotice ? (
                            <Badge variant="neutral">{sharedNotice.badge}</Badge>
                          ) : null}
                          {modifiedCount > 0 ? (
                            <Badge variant="warning">
                              Draft Modified ({modifiedCount})
                            </Badge>
                          ) : selectedPage.status === 'PUBLISHED' &&
                            publishedSection ? (
                            <Badge variant="success">Published</Badge>
                          ) : (
                            <Badge variant="warning">Draft</Badge>
                          )}
                          {unsavedCount > 0 ? (
                            <Badge variant="neutral">Unsaved edits</Badge>
                          ) : null}
                        </button>

                        <div className="flex items-center gap-2 text-xs text-[#4A5D5B]">
                          {draft.isVisible ? (
                            <span className="inline-flex items-center gap-1 text-[#065F46]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Visible
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#7A8C89]">
                              <EyeOff className="h-3.5 w-3.5" />
                              Hidden
                            </span>
                          )}
                          <span>· Order {draft.displayOrder}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setExpandedSections((prev) => ({
                                ...prev,
                                [section.sectionKey]: !isExpanded,
                              }))
                            }
                          >
                            {isExpanded ? 'Collapse' : 'Edit Section'}
                          </Button>
                        </div>
                      </div>

                      {isExpanded ? (
                        <CardContent className="space-y-4 border-t border-[#E6ECEA] pt-5">
                          {sharedNotice ? (
                            <Alert variant="info">{sharedNotice.message}</Alert>
                          ) : null}
                          {guidanceMessage ? (
                            <Alert variant="info">{guidanceMessage}</Alert>
                          ) : null}
                          <SectionDiffSummaryCard
                            key={`sec-diff-${section.id}`}
                            rows={
                              diffRows.length > 0
                                ? diffRows
                                : computeDraftOnlySectionRows(
                                    currentSectionState,
                                  )
                            }
                            hasPublishedBaseline={Boolean(
                              selectedPage.publishedSnapshot,
                            )}
                            defaultOpen={
                              !selectedPage.publishedSnapshot ||
                              modifiedCount > 0
                            }
                          />

                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                            <div className="space-y-1.5 sm:col-span-3">
                              <Label htmlFor={`sec-heading-${section.id}`}>
                                Section Heading
                              </Label>
                              <Input
                                id={`sec-heading-${section.id}`}
                                value={draft.heading}
                                onChange={(e) =>
                                  updateDraft(section.sectionKey, (prev) => ({
                                    ...prev,
                                    heading: e.target.value,
                                  }))
                                }
                                maxLength={200}
                                disabled={!canWrite}
                              />
                              <FieldPublishedHint
                                row={diffRowMap.get('heading')}
                              />
                            </div>
                            <div className="space-y-1.5">
                              <Label htmlFor={`sec-order-${section.id}`}>
                                Display Order
                              </Label>
                              <Input
                                id={`sec-order-${section.id}`}
                                type="number"
                                min={0}
                                max={1000}
                                value={draft.displayOrder}
                                onChange={(e) =>
                                  updateDraft(section.sectionKey, (prev) => ({
                                    ...prev,
                                    displayOrder: e.target.value,
                                  }))
                                }
                                disabled={!canWrite}
                              />
                              <FieldPublishedHint
                                row={diffRowMap.get('displayOrder')}
                              />
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor={`sec-sub-${section.id}`}>
                              Subheading
                            </Label>
                            <textarea
                              id={`sec-sub-${section.id}`}
                              rows={2}
                              value={draft.subheading}
                              onChange={(e) =>
                                updateDraft(section.sectionKey, (prev) => ({
                                  ...prev,
                                  subheading: e.target.value,
                                }))
                              }
                              maxLength={2000}
                              placeholder="Optional section subheading"
                              className={TEXTAREA_CLASSES}
                              disabled={!canWrite}
                            />
                            <FieldPublishedHint
                              row={diffRowMap.get('subheading')}
                            />
                          </div>

                          <div>
                            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[#1A2423]">
                              <input
                                type="checkbox"
                                checked={draft.isVisible}
                                onChange={(e) =>
                                  updateDraft(section.sectionKey, (prev) => ({
                                    ...prev,
                                    isVisible: e.target.checked,
                                  }))
                                }
                                disabled={!canWrite}
                                className="h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                              />
                              Show this section on the public page
                            </label>
                            <FieldPublishedHint
                              row={diffRowMap.get('isVisible')}
                            />
                          </div>

                          <div className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4 space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                                Section Content
                              </span>
                              <div className="flex items-center gap-2">
                                {canWrite ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                      setMediaTarget({
                                        sectionKey: section.sectionKey,
                                      })
                                    }
                                  >
                                    <ImagePlus className="h-3.5 w-3.5" />
                                    Attach Image
                                  </Button>
                                ) : null}
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    handleToggleRawMode(section.sectionKey)
                                  }
                                >
                                  <Code2 className="h-3.5 w-3.5" />
                                  {draft.rawMode ? 'Structured View' : 'Raw JSON'}
                                </Button>
                              </div>
                            </div>

                            {draft.rawMode ? (
                              <div className="space-y-1.5">
                                <textarea
                                  rows={8}
                                  value={draft.rawJson}
                                  onChange={(e) =>
                                    updateDraft(section.sectionKey, (prev) => ({
                                      ...prev,
                                      rawJson: e.target.value,
                                    }))
                                  }
                                  className={cn(
                                    TEXTAREA_CLASSES,
                                    'font-mono text-xs',
                                  )}
                                  disabled={!canWrite}
                                />
                              </div>
                            ) : (
                              <div className="space-y-4">
                                {Object.keys(draft.bodyObject).length === 0 ? (
                                  <p className="text-xs text-[#4A5D5B]">
                                    This section uses Heading and Subheading
                                    above (no extra structured body fields).
                                  </p>
                                ) : null}
                                {Object.entries(draft.bodyObject).map(
                                  ([fieldKey, fieldValue]) => {
                                    if (typeof fieldValue === 'string') {
                                      const isLongText =
                                        fieldKey === 'content' ||
                                        fieldKey === 'vision' ||
                                        fieldKey === 'mission' ||
                                        fieldKey === 'disclaimer' ||
                                        fieldValue.length > 90;
                                      const isImageField =
                                        fieldKey
                                          .toLowerCase()
                                          .includes('imageurl') ||
                                        fieldKey.toLowerCase().includes('image');

                                      return (
                                        <div
                                          key={fieldKey}
                                          className="space-y-1.5"
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <Label
                                              htmlFor={`field-${section.id}-${fieldKey}`}
                                            >
                                              {formatFieldLabel(fieldKey)}
                                            </Label>
                                            {isImageField && canWrite ? (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setMediaTarget({
                                                    sectionKey:
                                                      section.sectionKey,
                                                    fieldKey,
                                                  })
                                                }
                                                className="text-xs font-medium text-[#1E5F5B] hover:underline"
                                              >
                                                Choose from Media Library
                                              </button>
                                            ) : null}
                                          </div>
                                          {isLongText ? (
                                            <textarea
                                              id={`field-${section.id}-${fieldKey}`}
                                              rows={4}
                                              value={fieldValue}
                                              onChange={(e) =>
                                                handleBodyFieldChange(
                                                  section.sectionKey,
                                                  fieldKey,
                                                  e.target.value,
                                                )
                                              }
                                              className={TEXTAREA_CLASSES}
                                              disabled={!canWrite}
                                            />
                                          ) : (
                                            <Input
                                              id={`field-${section.id}-${fieldKey}`}
                                              value={fieldValue}
                                              onChange={(e) =>
                                                handleBodyFieldChange(
                                                  section.sectionKey,
                                                  fieldKey,
                                                  e.target.value,
                                                )
                                              }
                                              disabled={!canWrite}
                                            />
                                          )}
                                          <FieldPublishedHint
                                            row={diffRowMap.get(
                                              `body:${fieldKey}`,
                                            )}
                                          />
                                        </div>
                                      );
                                    }

                                    if (isStringArray(fieldValue)) {
                                      return (
                                        <div
                                          key={fieldKey}
                                          className="space-y-2"
                                        >
                                          <div className="flex items-center justify-between">
                                            <Label>
                                              {formatFieldLabel(fieldKey)} (
                                              {fieldValue.length})
                                            </Label>
                                            {canWrite ? (
                                              <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() =>
                                                  handleBodyFieldChange(
                                                    section.sectionKey,
                                                    fieldKey,
                                                    [...fieldValue, ''],
                                                  )
                                                }
                                              >
                                                <Plus className="h-3.5 w-3.5" />
                                                Add Item
                                              </Button>
                                            ) : null}
                                          </div>

                                          <div className="space-y-2">
                                            {fieldValue.map((item, idx) => (
                                              <div
                                                key={`${fieldKey}-${idx}`}
                                                className="flex items-center gap-2"
                                              >
                                                <span className="w-6 text-center text-xs font-semibold text-[#7A8C89]">
                                                  {idx + 1}.
                                                </span>
                                                <Input
                                                  value={item}
                                                  onChange={(e) => {
                                                    const next = [...fieldValue];
                                                    next[idx] = e.target.value;
                                                    handleBodyFieldChange(
                                                      section.sectionKey,
                                                      fieldKey,
                                                      next,
                                                    );
                                                  }}
                                                  disabled={!canWrite}
                                                />
                                                {canWrite ? (
                                                  <div className="flex items-center gap-1">
                                                    <Button
                                                      type="button"
                                                      variant="ghost"
                                                      size="icon"
                                                      aria-label="Move item up"
                                                      disabled={idx === 0}
                                                      onClick={() => {
                                                        const next = [
                                                          ...fieldValue,
                                                        ];
                                                        [next[idx - 1], next[idx]] =
                                                          [
                                                            next[idx],
                                                            next[idx - 1],
                                                          ];
                                                        handleBodyFieldChange(
                                                          section.sectionKey,
                                                          fieldKey,
                                                          next,
                                                        );
                                                      }}
                                                    >
                                                      <ArrowUp className="h-3.5 w-3.5" />
                                                    </Button>
                                                    <Button
                                                      type="button"
                                                      variant="ghost"
                                                      size="icon"
                                                      aria-label="Move item down"
                                                      disabled={
                                                        idx ===
                                                        fieldValue.length - 1
                                                      }
                                                      onClick={() => {
                                                        const next = [
                                                          ...fieldValue,
                                                        ];
                                                        [next[idx + 1], next[idx]] =
                                                          [
                                                            next[idx],
                                                            next[idx + 1],
                                                          ];
                                                        handleBodyFieldChange(
                                                          section.sectionKey,
                                                          fieldKey,
                                                          next,
                                                        );
                                                      }}
                                                    >
                                                      <ArrowDown className="h-3.5 w-3.5" />
                                                    </Button>
                                                    <Button
                                                      type="button"
                                                      variant="ghost"
                                                      size="icon"
                                                      aria-label="Remove item"
                                                      disabled={
                                                        fieldValue.length <= 1
                                                      }
                                                      onClick={() => {
                                                        const next =
                                                          fieldValue.filter(
                                                            (_, i) => i !== idx,
                                                          );
                                                        handleBodyFieldChange(
                                                          section.sectionKey,
                                                          fieldKey,
                                                          next,
                                                        );
                                                      }}
                                                    >
                                                      <Trash2 className="h-3.5 w-3.5 text-[#991B1B]" />
                                                    </Button>
                                                  </div>
                                                ) : null}
                                              </div>
                                            ))}
                                          </div>
                                          <FieldPublishedHint
                                            row={diffRowMap.get(
                                              `body:${fieldKey}`,
                                            )}
                                          />
                                        </div>
                                      );
                                    }

                                    return (
                                      <div
                                        key={fieldKey}
                                        className="rounded-md border border-[#D8E3E1] bg-white p-3 text-xs text-[#4A5D5B]"
                                      >
                                        <span className="font-semibold text-[#1A2423]">
                                          {formatFieldLabel(fieldKey)}:
                                        </span>{' '}
                                        Edit complex value via Raw JSON mode.
                                      </div>
                                    );
                                  },
                                )}
                              </div>
                            )}
                          </div>

                          {canWrite ? (
                            <div className="flex flex-wrap justify-end gap-2 pt-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  void handleSaveSection(
                                    section.sectionKey,
                                    true,
                                  )
                                }
                                disabled={isSaving}
                              >
                                <Save className="h-3.5 w-3.5" />
                                {isSaving
                                  ? 'Saving...'
                                  : 'Save Section as Draft'}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() =>
                                  void handleSaveSection(
                                    section.sectionKey,
                                    false,
                                  )
                                }
                                disabled={isSaving}
                              >
                                <Save className="h-3.5 w-3.5" />
                                {isSaving
                                  ? 'Saving...'
                                  : selectedPage.status === 'PUBLISHED'
                                    ? 'Save & Publish Live'
                                    : 'Save Draft Section'}
                              </Button>
                            </div>
                          ) : null}
                        </CardContent>
                      ) : null}
                    </Card>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      )}

      <MediaPickerModal
        open={mediaTarget !== null}
        onClose={() => setMediaTarget(null)}
        onSelect={handleMediaPicked}
        defaultCategory="general"
        title="Select Image for Page Section"
      />
    </div>
  );
}
