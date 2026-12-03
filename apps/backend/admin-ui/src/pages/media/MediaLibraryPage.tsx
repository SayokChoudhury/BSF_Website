import * as React from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Copy,
  Eye,
  Pencil,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { EditMediaModal } from '@/components/media/EditMediaModal';
import { UploadMediaModal } from '@/components/media/UploadMediaModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  deleteMediaAsset,
  fetchMediaAssets,
} from '@/lib/api-client';
import {
  formatFileSize,
  getMediaCategoryLabel,
  MEDIA_CATEGORY_OPTIONS,
  type MediaAssetView,
  type MediaFilterParams,
} from '@/types/media';

const INITIAL_FILTERS: MediaFilterParams = {
  page: 1,
  limit: 12,
  search: '',
  category: '',
  consentVerified: '',
};

export function MediaLibraryPage() {
  const { hasPermission } = useAuth();
  const canUpload = hasPermission('media:upload');
  const canDelete = hasPermission('media:delete');

  const [filters, setFilters] =
    React.useState<MediaFilterParams>(INITIAL_FILTERS);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [assets, setAssets] = React.useState<MediaAssetView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 12,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [editingAsset, setEditingAsset] = React.useState<MediaAssetView | null>(
    null,
  );
  const [previewAsset, setPreviewAsset] = React.useState<MediaAssetView | null>(
    null,
  );
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null,
  );
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const loadAssets = React.useCallback(
    async (activeFilters: MediaFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchMediaAssets(activeFilters);
        setAssets(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load media library.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadAssets(filters);
  }, [filters, loadAssets]);

  React.useEffect(() => {
    if (!previewAsset) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setPreviewAsset(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewAsset]);

  async function handleCopyUrl(asset: MediaAssetView) {
    try {
      await navigator.clipboard.writeText(asset.publicUrl);
      setCopiedId(asset.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === asset.id ? null : current));
      }, 2000);
    } catch {
      setError('Unable to copy URL to clipboard.');
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    setError(null);
    setNotice(null);
    try {
      await deleteMediaAsset(id);
      setConfirmDeleteId(null);
      setNotice('Media asset removed from library and object storage.');
      await loadAssets(filters);
    } catch (err) {
      setConfirmDeleteId(null);
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to delete media asset.',
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
            Object Storage &amp; Accessibility Pipeline
          </p>
          <h1 className="mt-1 text-2xl font-bold text-[#1A2423]">
            Media &amp; Asset Library
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Upload JPEG, PNG, or WebP images (max 5 MB). Every upload is
            magic-byte validated, EXIF-stripped, and converted to WebP.
          </p>
        </div>
        {canUpload ? (
          <Button onClick={() => setUploadOpen(true)}>
            <CloudUpload className="h-4 w-4" aria-hidden="true" />
            <span>Upload Asset</span>
          </Button>
        ) : null}
      </div>

      {/* Consent & Privacy Guardrail Notice */}
      <Alert variant="info">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
          aria-hidden="true"
        />
        <span className="text-xs leading-relaxed text-[#4A5D5B]">
          <strong className="text-[#1A2423]">
            Accessibility &amp; Informed Consent Rule:
          </strong>{' '}
          All images require descriptive <code>altText</code>. Identifiable
          community or resident photos must only be marked{' '}
          <strong>Consent Verified</strong> when written consent is documented.
        </span>
      </Alert>

      {/* Filters Bar */}
      <Card>
        <CardContent className="pt-5 space-y-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFilters((prev) => ({ ...prev, page: 1, search: searchDraft }));
              }}
              className="flex flex-1 gap-2"
            >
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
                  aria-hidden="true"
                />
                <Input
                  aria-label="Search media assets"
                  placeholder="Search by filename or alt text..."
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Button type="submit">Search</Button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter media by category"
                value={filters.category ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    category: e.target.value,
                  }))
                }
                className="h-10 rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none"
              >
                <option value="">All Categories</option>
                {MEDIA_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter media by consent status"
                value={filters.consentVerified ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    consentVerified: e.target.value as '' | 'true' | 'false',
                  }))
                }
                className="h-10 rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none"
              >
                <option value="">All Consent States</option>
                <option value="true">Consent Verified Only</option>
                <option value="false">Pending Consent Only</option>
              </select>

              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSearchDraft('');
                  setFilters(INITIAL_FILTERS);
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {error ? (
        <Alert variant="destructive">
          <span>{error}</span>
        </Alert>
      ) : null}

      {notice ? (
        <Alert variant="success">
          <span>{notice}</span>
        </Alert>
      ) : null}

      {/* Grid Preview */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-72 animate-pulse rounded-lg border border-[#D8E3E1] bg-white"
            />
          ))}
        </div>
      ) : assets.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-[#4A5D5B]">
            No media assets match your current filters.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {assets.map((asset) => {
            const isCopied = copiedId === asset.id;
            const confirmingDelete = confirmDeleteId === asset.id;

            return (
              <Card
                key={asset.id}
                className="flex flex-col overflow-hidden transition-shadow hover:shadow-sm"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-[#EEF4F3]">
                  <img
                    src={asset.publicUrl}
                    alt={asset.altText}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute left-2 top-2">
                    <Badge
                      variant="neutral"
                      className="bg-white/95 backdrop-blur-xs text-[11px]"
                    >
                      {getMediaCategoryLabel(asset.category)}
                    </Badge>
                  </div>
                  <div className="absolute bottom-2 left-2">
                    {asset.consentVerified ? (
                      <Badge variant="success" className="text-[11px]">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        Consent Verified
                      </Badge>
                    ) : (
                      <Badge variant="warning" className="text-[11px]">
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        Pending Consent
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p
                        className="truncate text-xs font-semibold text-[#1A2423]"
                        title={asset.originalFilename}
                      >
                        {asset.originalFilename}
                      </p>
                      <span className="shrink-0 tabular-nums text-[11px] text-[#4A5D5B]">
                        {formatFileSize(asset.sizeBytes)}
                      </span>
                    </div>
                    <p className="text-[11px] tabular-nums text-[#4A5D5B]">
                      {asset.width && asset.height
                        ? `${asset.width} × ${asset.height} • `
                        : ''}
                      WebP
                    </p>
                    <p
                      className="line-clamp-2 pt-1 text-xs text-[#4A5D5B]"
                      title={asset.altText}
                    >
                      “{asset.altText}”
                    </p>
                  </div>

                  {confirmingDelete ? (
                    <div className="rounded-md border border-[#FCA5A5] bg-[#FEF2F2] p-2.5 space-y-2">
                      <p className="text-[11px] font-medium text-[#991B1B]">
                        Delete permanently? Published content references are
                        blocked.
                      </p>
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={deletingId === asset.id}
                          onClick={() => void handleDelete(asset.id)}
                        >
                          {deletingId === asset.id ? 'Deleting...' : 'Confirm'}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between border-t border-[#F1F5F9] pt-2.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleCopyUrl(asset)}
                        className="px-2 text-xs"
                      >
                        {isCopied ? (
                          <>
                            <Check
                              className="h-3.5 w-3.5 text-[#065F46]"
                              aria-hidden="true"
                            />
                            <span className="text-[#065F46]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Copy URL</span>
                          </>
                        )}
                      </Button>

                      <div className="flex items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Preview ${asset.originalFilename}`}
                          onClick={() => setPreviewAsset(asset)}
                        >
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        {canUpload ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit ${asset.originalFilename}`}
                            onClick={() => setEditingAsset(asset)}
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        ) : null}
                        {canDelete ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete ${asset.originalFilename}`}
                            onClick={() => setConfirmDeleteId(asset.id)}
                          >
                            <Trash2
                              className="h-4 w-4 text-[#991B1B]"
                              aria-hidden="true"
                            />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      <div className="flex flex-col items-center justify-between gap-3 rounded-lg border border-[#D8E3E1] bg-white px-4 py-3 text-sm sm:flex-row">
        <p className="tabular-nums text-xs text-[#4A5D5B]">
          Page <span className="font-semibold text-[#1A2423]">{meta.page}</span>{' '}
          of <span className="font-semibold text-[#1A2423]">{meta.totalPages}</span>{' '}
          ({meta.total} assets)
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page <= 1 || loading}
            onClick={() =>
              setFilters((prev) => ({
                ...prev,
                page: Math.max(1, (prev.page ?? 1) - 1),
              }))
            }
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span>Previous</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page >= meta.totalPages || loading}
            onClick={() =>
              setFilters((prev) => ({
                ...prev,
                page: (prev.page ?? 1) + 1,
              }))
            }
          >
            <span>Next</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Preview Lightbox Modal */}
      {previewAsset ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
        >
          <div className="max-w-3xl w-full overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#D8E3E1] px-5 py-3">
              <p className="truncate text-sm font-semibold text-[#1A2423]">
                {previewAsset.originalFilename}
              </p>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                aria-label="Close image preview"
                className="rounded p-1 text-[#4A5D5B] hover:bg-[#EEF4F3]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="bg-[#F8FAF9] p-4 flex justify-center">
              <img
                src={previewAsset.publicUrl}
                alt={previewAsset.altText}
                className="max-h-[65vh] rounded object-contain"
              />
            </div>
            <div className="border-t border-[#D8E3E1] px-5 py-3 text-xs text-[#4A5D5B] space-y-1">
              <p>
                <strong className="text-[#1A2423]">Alt Text:</strong>{' '}
                {previewAsset.altText}
              </p>
              <p className="truncate font-mono">{previewAsset.publicUrl}</p>
            </div>
          </div>
        </div>
      ) : null}

      <UploadMediaModal
        open={uploadOpen}
        defaultCategory={filters.category ?? ''}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => {
          setNotice('Image uploaded, optimised to WebP, and added to library.');
          setFilters((prev) => ({ ...prev, page: 1 }));
        }}
      />

      <EditMediaModal
        asset={editingAsset}
        onClose={() => setEditingAsset(null)}
        onUpdated={(updated) => {
          setAssets((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item)),
          );
          setNotice('Media asset metadata updated.');
        }}
      />
    </div>
  );
}
