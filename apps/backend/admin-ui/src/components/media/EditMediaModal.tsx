import * as React from 'react';
import { X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ApiClientError, updateMediaAsset } from '@/lib/api-client';
import { MEDIA_CATEGORY_OPTIONS, type MediaAssetView } from '@/types/media';

interface EditMediaModalProps {
  asset: MediaAssetView | null;
  onClose: () => void;
  onUpdated: (asset: MediaAssetView) => void;
}

export function EditMediaModal({
  asset,
  onClose,
  onUpdated,
}: EditMediaModalProps) {
  const [altText, setAltText] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [consentVerified, setConsentVerified] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!asset) return;
    setAltText(asset.altText);
    setCategory(asset.category);
    setConsentVerified(asset.consentVerified);
    setError(null);
  }, [asset]);

  React.useEffect(() => {
    if (!asset) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !saving) onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [asset, saving, onClose]);

  if (!asset) return null;

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!asset) return;
    const trimmedAlt = altText.trim();
    if (!trimmedAlt) {
      setError('Alternative text cannot be empty.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const updated = await updateMediaAsset(asset.id, {
        altText: trimmedAlt,
        category: category.trim(),
        consentVerified,
      });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to update media metadata.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-media-title"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#D8E3E1] bg-[#F8FAF9] px-6 py-4">
          <h2
            id="edit-media-title"
            className="text-base font-semibold text-[#1A2423]"
          >
            Edit Media Metadata
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit dialog"
            className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error ? (
            <Alert variant="destructive">
              <span>{error}</span>
            </Alert>
          ) : null}

          <div className="flex items-center gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
            <img
              src={asset.publicUrl}
              alt={asset.altText}
              className="h-14 w-20 shrink-0 rounded object-cover border border-[#D8E3E1]"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[#1A2423]">
                {asset.originalFilename}
              </p>
              <p className="text-xs text-[#4A5D5B]">{asset.storageKey}</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-alt-text" requiredMark>
              Alternative Text
            </Label>
            <textarea
              id="edit-alt-text"
              rows={2}
              maxLength={300}
              required
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              className="w-full rounded-md border border-[#D8E3E1] bg-white p-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-category" requiredMark>
              Category
            </Label>
            <select
              id="edit-category"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15"
            >
              {MEDIA_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-start gap-3 rounded-lg border border-[#D8E3E1] bg-[#EEF4F3] p-3 text-xs text-[#1A2423] cursor-pointer">
            <input
              type="checkbox"
              checked={consentVerified}
              onChange={(e) => setConsentVerified(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] accent-[#1E5F5B]"
            />
            <span>
              <strong className="text-[#1E5F5B]">Consent Verified</strong> —
              Safe for public gallery/content display where applicable.
            </span>
          </label>

          <div className="flex justify-end gap-2.5 border-t border-[#F1F5F9] pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !altText.trim()}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
