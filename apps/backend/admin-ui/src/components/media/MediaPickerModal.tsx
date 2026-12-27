import * as React from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Focus,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { UploadMediaModal } from '@/components/media/UploadMediaModal';
import { MediaFocusEditorModal } from '@/components/media/MediaFocusEditorModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/auth-context';
import { ApiClientError, fetchMediaAssets } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import {
  formatFileSize,
  getMediaCategoryLabel,
  MEDIA_CATEGORY_OPTIONS,
  normalizeMediaCategory,
  type MediaAssetView,
} from '@/types/media';

interface MediaPickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (asset: MediaAssetView) => void;
  selectedMediaId?: string | null;
  defaultCategory?: string;
  requireConsentVerified?: boolean;
  title?: string;
}

/**
 * Reusable image selection dialog shared across Services, Staff, Gallery,
 * Announcements, Blog, Pages, and Website Settings editors.
 */
export function MediaPickerModal({
  open,
  onClose,
  onSelect,
  selectedMediaId,
  defaultCategory = '',
  requireConsentVerified = false,
  title = 'Select Image from Media Library',
}: MediaPickerModalProps) {
  const { hasPermission } = useAuth();
  const canUpload = hasPermission('media:upload');

  const [assets, setAssets] = React.useState<MediaAssetView[]>([]);
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [consentOnly, setConsentOnly] = React.useState(requireConsentVerified);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [adjustingAsset, setAdjustingAsset] = React.useState<MediaAssetView | null>(null);
  const requestSeqRef = React.useRef(0);
  const normalizedUploadCategory = normalizeMediaCategory(defaultCategory);

  React.useEffect(() => {
    setConsentOnly(requireConsentVerified);
    setPage(1);
  }, [requireConsentVerified]);

  const loadAssets = React.useCallback(async () => {
    if (!open) return;
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetchMediaAssets({
        page,
        limit: 12,
        search,
        category,
        consentVerified: consentOnly ? 'true' : '',
      });
      if (seq !== requestSeqRef.current) return;
      setAssets(response.data);
      setTotalPages(response.meta?.totalPages ?? 1);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load media assets.',
      );
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [open, page, search, category, consentOnly]);

  React.useEffect(() => {
    if (!open) {
      setCategory('');
      setSearchDraft('');
      setSearch('');
      setConsentOnly(requireConsentVerified);
      setPage(1);
      setError(null);
      setAdjustingAsset(null);
      return;
    }
    void loadAssets();
  }, [open, requireConsentVerified, loadAssets]);

  React.useEffect(() => {
    if (!open || uploadOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, uploadOpen, onClose]);

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/40 p-4 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="media-picker-title"
      >
        <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-[#D8E3E1] bg-[#F8FAF9] px-6 py-4">
            <div>
              <h2
                id="media-picker-title"
                className="text-base font-semibold text-[#1A2423]"
              >
                {title}
              </h2>
              <p className="text-xs text-[#4A5D5B]">
                Choose a pre-optimised WebP image or upload a new asset directly.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {canUpload ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setUploadOpen(true)}
                >
                  <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload New</span>
                </Button>
              ) : null}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close media picker"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="border-b border-[#F1F5F9] px-6 py-3 flex flex-wrap items-center gap-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                setSearch(searchDraft);
              }}
              className="relative flex-1 min-w-[200px]"
            >
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
                aria-hidden="true"
              />
              <Input
                placeholder="Search filename or alt text..."
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                className="pl-9"
              />
            </form>

            <select
              aria-label="Filter by category"
              value={category}
              onChange={(e) => {
                setPage(1);
                setCategory(e.target.value);
              }}
              className="h-10 rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none"
            >
              <option value="">All Categories</option>
              {MEDIA_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1A2423] cursor-pointer">
              <input
                type="checkbox"
                checked={consentOnly}
                disabled={requireConsentVerified}
                onChange={(e) => {
                  setPage(1);
                  setConsentOnly(e.target.checked);
                }}
                className="h-4 w-4 rounded border-[#D8E3E1] accent-[#1E5F5B]"
              />
              <span>Consent Verified Only</span>
            </label>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void loadAssets()}
              aria-label="Refresh media assets"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            {error ? (
              <Alert variant="destructive" className="mb-4">
                <span>{error}</span>
              </Alert>
            ) : null}

            {loading ? (
              <div className="py-12 text-center text-sm text-[#4A5D5B]">
                Loading media library...
              </div>
            ) : assets.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#4A5D5B]">
                No matching images found.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
                {assets.map((asset) => {
                  const isSelected = asset.id === selectedMediaId;
                  return (
                    <article
                      key={asset.id}
                      className={cn(
                        'group flex flex-col overflow-hidden rounded-lg border text-left transition-all',
                        isSelected
                          ? 'border-[#1E5F5B] ring-2 ring-[#1E5F5B]/30 bg-[#EEF4F3]/40'
                          : 'border-[#D8E3E1] bg-white hover:border-[#1E5F5B]',
                      )}
                    >
                      <div className="relative aspect-video w-full overflow-hidden bg-[#EEF4F3]">
                        <button
                          type="button"
                          onClick={() => {
                            onSelect(asset);
                            onClose();
                          }}
                          aria-label={`Select ${asset.originalFilename}`}
                          className="h-full w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1E5F5B]"
                        >
                          <img
                            src={asset.publicUrl}
                            alt={asset.altText}
                            className="h-full w-full object-cover transition-transform group-hover:scale-105"
                            style={{
                              objectPosition: `${asset.focusX ?? 50}% ${asset.focusY ?? 50}%`,
                              scale: String(asset.zoom ?? 1),
                            }}
                          />
                        </button>
                        {isSelected ? (
                          <span className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#1E5F5B] text-white shadow">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        ) : null}
                      </div>
                      <div className="p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-[#1A2423]">
                            {asset.originalFilename}
                          </span>
                          <span className="shrink-0 text-[11px] tabular-nums text-[#4A5D5B]">
                            {formatFileSize(asset.sizeBytes)}
                          </span>
                        </div>
                        <p className="line-clamp-2 text-xs text-[#4A5D5B]">
                          {asset.altText}
                        </p>
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <Badge variant="neutral" className="text-[10px]">
                            {getMediaCategoryLabel(asset.category)}
                          </Badge>
                          {asset.consentVerified ? (
                            <Badge variant="success" className="text-[10px]">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              Consent Verified
                            </Badge>
                          ) : null}
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-2">
                          {canUpload ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setAdjustingAsset(asset)}
                              aria-label={`Adjust focus for ${asset.originalFilename}`}
                            >
                              <Focus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Adjust focus</span>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              onSelect(asset);
                              onClose();
                            }}
                          >
                            Select
                          </Button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[#D8E3E1] bg-[#F8FAF9] px-6 py-3 text-xs text-[#4A5D5B]">
            <span className="tabular-nums">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                <span>Next</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <UploadMediaModal
        open={uploadOpen}
        defaultCategory={category || normalizedUploadCategory}
        onClose={() => setUploadOpen(false)}
        onUploaded={(created) => {
          setUploadOpen(false);
          setAssets((current) => [created, ...current.filter((asset) => asset.id !== created.id)]);
          setAdjustingAsset(created);
        }}
      />
      {adjustingAsset ? (
        <MediaFocusEditorModal
          key={adjustingAsset.id}
          asset={adjustingAsset}
          onCancel={() => setAdjustingAsset(null)}
          onSaved={(updated) => {
            onSelect(updated);
            setAdjustingAsset(null);
            onClose();
          }}
        />
      ) : null}
    </>
  );
}
