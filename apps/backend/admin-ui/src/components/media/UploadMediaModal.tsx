import * as React from 'react';
import { CloudUpload, FileImage, Trash2, X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ApiClientError, uploadMediaAsset } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import {
  ALLOWED_MEDIA_MIME_TYPES,
  formatFileSize,
  MAX_MEDIA_UPLOAD_BYTES,
  MEDIA_CATEGORY_OPTIONS,
  type MediaAssetView,
} from '@/types/media';

interface UploadMediaModalProps {
  open: boolean;
  defaultCategory?: string;
  onClose: () => void;
  onUploaded: (asset: MediaAssetView) => void;
}

export function UploadMediaModal({
  open,
  defaultCategory = '',
  onClose,
  onUploaded,
}: UploadMediaModalProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [altText, setAltText] = React.useState('');
  const [category, setCategory] = React.useState(defaultCategory);
  const [consentVerified, setConsentVerified] = React.useState(false);
  const [dragActive, setDragActive] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setCategory(defaultCategory);
      return;
    }
    setCategory(defaultCategory);
  }, [open, defaultCategory]);

  React.useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !uploading) {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, uploading, onClose]);

  if (!open) return null;

  function resetForm() {
    setSelectedFile(null);
    setAltText('');
    setCategory(defaultCategory);
    setConsentVerified(false);
    setError(null);
  }

  function handleClose() {
    if (uploading) return;
    resetForm();
    onClose();
  }

  function handleFileCandidate(file: File | undefined) {
    if (!file) return;
    setError(null);

    if (
      !ALLOWED_MEDIA_MIME_TYPES.includes(
        file.type as (typeof ALLOWED_MEDIA_MIME_TYPES)[number],
      )
    ) {
      setError('Only JPG, PNG, and WebP images are permitted.');
      return;
    }
    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      setError('Selected file exceeds the maximum 5 MB upload limit.');
      return;
    }

    setSelectedFile(file);
  }

  const canSubmit =
    Boolean(selectedFile) &&
    altText.trim().length > 0 &&
    category.trim().length > 0 &&
    !uploading;

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile || !canSubmit) return;

    setUploading(true);
    setError(null);
    try {
      const created = await uploadMediaAsset({
        file: selectedFile,
        altText,
        category,
        consentVerified,
      });
      resetForm();
      onUploaded(created);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Image upload failed. Please check the file and try again.');
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-media-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#D8E3E1] bg-[#F8FAF9] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1E5F5B] text-white">
              <CloudUpload className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="upload-media-title"
                className="text-base font-semibold text-[#1A2423]"
              >
                Upload Image Asset
              </h2>
              <p className="text-xs text-[#4A5D5B]">
                Automatic EXIF stripping, magic-byte validation, and WebP
                optimisation
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close upload dialog"
            className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col overflow-y-auto p-6 space-y-4"
        >
          {error ? (
            <Alert variant="destructive">
              <span>{error}</span>
            </Alert>
          ) : null}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFileCandidate(e.dataTransfer.files[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            role="button"
            tabIndex={0}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B]',
              dragActive
                ? 'border-[#1E5F5B] bg-[#EEF4F3]'
                : 'border-[#D8E3E1] bg-[#F8FAF9] hover:border-[#1E5F5B]',
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => handleFileCandidate(e.target.files?.[0])}
            />
            <CloudUpload
              className="mb-2 h-8 w-8 text-[#1E5F5B]"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-[#1A2423]">
              Drop an image here or click to browse
            </p>
            <p className="mt-1 text-xs text-[#4A5D5B]">
              Supports JPEG, PNG, and WebP up to 5 MB (max 1920px width WebP)
            </p>
          </div>

          {selectedFile ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
              <div className="flex items-center gap-3 min-w-0">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="Selected preview"
                    className="h-12 w-12 shrink-0 rounded object-cover border border-[#D8E3E1]"
                  />
                ) : (
                  <FileImage
                    className="h-8 w-8 shrink-0 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#1A2423]">
                    {selectedFile.name}
                  </p>
                  <p className="text-xs text-[#4A5D5B] tabular-nums">
                    {formatFileSize(selectedFile.size)} • Ready to upload
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setSelectedFile(null)}
                aria-label="Remove selected file"
              >
                <Trash2 className="h-4 w-4 text-[#991B1B]" aria-hidden="true" />
              </Button>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="upload-alt-text" requiredMark>
                Alternative Text (Accessibility)
              </Label>
              <span className="tabular-nums text-xs text-[#4A5D5B]">
                {altText.length} / 300
              </span>
            </div>
            <textarea
              id="upload-alt-text"
              rows={2}
              maxLength={300}
              required
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              placeholder="Describe the image clearly for screen readers (required by WCAG 2.2 AA)..."
              className="w-full rounded-md border border-[#D8E3E1] bg-white p-3 text-sm text-[#1A2423] placeholder:text-[#4A5D5B]/60 focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="upload-category" requiredMark>
              Category
            </Label>
            <select
              id="upload-category"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15"
            >
              <option value="">Select category...</option>
              {MEDIA_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {category === 'backgrounds' ? (
              <p className="text-xs text-[#4A5D5B]">
                Requires landscape orientation (width &gt; height), minimum 960×540px (recommended 1600×900px).
              </p>
            ) : category === 'backgrounds-mobile' ? (
              <p className="text-xs text-[#4A5D5B]">
                Requires portrait orientation (height &gt; width), minimum 540×960px (recommended 1080×1920px).
              </p>
            ) : null}
          </div>

          <div className="rounded-lg border border-[#D8E3E1] bg-[#EEF4F3] p-4 flex items-start gap-3">
            <input
              id="upload-consent-verified"
              type="checkbox"
              checked={consentVerified}
              onChange={(e) => setConsentVerified(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] accent-[#1E5F5B] cursor-pointer"
            />
            <label
              htmlFor="upload-consent-verified"
              className="text-xs leading-relaxed text-[#1A2423] cursor-pointer select-none"
            >
              <span className="font-semibold text-[#1E5F5B]">
                Documented Informed Consent Verified:
              </span>{' '}
              I confirm this image depicts either non-identifying campus spaces
              or individuals whose documented informed consent is archived.
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-[#F1F5F9] pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              disabled={uploading}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              <CloudUpload className="h-4 w-4" aria-hidden="true" />
              <span>{uploading ? 'Uploading...' : 'Upload Image'}</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
