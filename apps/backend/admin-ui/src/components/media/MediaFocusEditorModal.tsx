import * as React from 'react';
import { Crosshair, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiClientError, updateMediaAsset } from '@/lib/api-client';
import type { MediaAssetView } from '@/types/media';
import { getMediaCropOverflow, getMediaFocusStyle } from '@/lib/media-crop';

interface MediaFocusEditorModalProps {
  asset: MediaAssetView;
  onCancel: () => void;
  onSaved: (asset: MediaAssetView) => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const PREVIEW_RATIOS = [
  { value: 'original', label: 'Original image' },
  { value: 'wide', label: 'Landscape · 16:10', ratio: 16 / 10 },
  { value: 'landscape', label: 'Landscape · 16:9', ratio: 16 / 9 },
  { value: 'square', label: 'Square · 1:1', ratio: 1 },
  { value: 'portrait', label: 'Portrait · 3:4', ratio: 3 / 4 },
  { value: 'tall', label: 'Tall portrait · 9:16', ratio: 9 / 16 },
  { value: 'banner', label: 'Banner · 10:1', ratio: 10 },
] as const;

type PreviewRatio = (typeof PREVIEW_RATIOS)[number]['value'];

export function MediaFocusEditorModal({
  asset,
  onCancel,
  onSaved,
}: MediaFocusEditorModalProps) {
  const [focusX, setFocusX] = React.useState(asset.focusX ?? 50);
  const [focusY, setFocusY] = React.useState(asset.focusY ?? 50);
  const [zoom, setZoom] = React.useState(asset.zoom ?? 1);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [previewRatio, setPreviewRatio] = React.useState<PreviewRatio>('wide');
  const [imageDimensions, setImageDimensions] = React.useState({
    width: asset.width ?? 0,
    height: asset.height ?? 0,
  });

  const selectedRatio = PREVIEW_RATIOS.find((item) => item.value === previewRatio);
  const frameAspectRatio =
    previewRatio === 'original'
      ? imageDimensions.width > 0 && imageDimensions.height > 0
        ? imageDimensions.width / imageDimensions.height
        : 16 / 10
      : selectedRatio && 'ratio' in selectedRatio ? selectedRatio.ratio : 16 / 10;
  const cropOverflow = getMediaCropOverflow({
    imageWidth: imageDimensions.width,
    imageHeight: imageDimensions.height,
    frameAspectRatio,
    zoom,
  });
  const dragRef = React.useRef<{
    pointerX: number;
    pointerY: number;
    focusX: number;
    focusY: number;
    horizontalOverflow: number;
    verticalOverflow: number;
  } | null>(null);

  async function saveFocus() {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateMediaAsset(asset.id, { focusX, focusY, zoom });
      onSaved(updated);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save this image focus.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2423]/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="media-focus-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#D8E3E1] bg-[#F8FAF9] px-5 py-4">
          <div>
            <h2 id="media-focus-title" className="text-base font-semibold text-[#1A2423]">
              Adjust image focus
            </h2>
            <p className="mt-0.5 max-w-[48ch] truncate text-xs text-[#4A5D5B]">
              {asset.originalFilename}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close focus editor"
            className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          <p className="mb-3 text-sm text-[#4A5D5B]">
            Choose a preview shape to inspect how the saved focal point behaves in different layouts. An axis is adjustable only when that crop has overflow; zoom enables adjustment on both axes.
          </p>
          <label className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-[#1A2423]">
            <span>Preview crop</span>
            <select
              aria-label="Preview crop ratio"
              value={previewRatio}
              onChange={(event) => setPreviewRatio(event.target.value as PreviewRatio)}
              className="rounded-md border border-[#C8D7D4] bg-white px-2.5 py-1.5 text-xs font-medium"
            >
              {PREVIEW_RATIOS.map((ratio) => (
                <option key={ratio.value} value={ratio.value}>{ratio.label}</option>
              ))}
            </select>
          </label>
          <div
            data-testid="media-focus-preview-frame"
            className="relative mx-auto max-w-full touch-none cursor-grab overflow-hidden rounded-lg border border-[#D8E3E1] bg-[#1A2423] active:cursor-grabbing"
            style={{ width: `min(100%, ${360 * frameAspectRatio}px)`, aspectRatio: String(frameAspectRatio) }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = {
                pointerX: event.clientX,
                pointerY: event.clientY,
                focusX,
                focusY,
                horizontalOverflow: event.currentTarget.clientWidth * cropOverflow.horizontalRatio,
                verticalOverflow: event.currentTarget.clientHeight * cropOverflow.verticalRatio,
              };
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (!drag) return;
              if (cropOverflow.horizontal && drag.horizontalOverflow > 0) {
                setFocusX(
                  Math.round(
                    clamp(
                      drag.focusX - ((event.clientX - drag.pointerX) / drag.horizontalOverflow) * 100,
                      0,
                      100,
                    ),
                  ),
                );
              }
              if (cropOverflow.vertical && drag.verticalOverflow > 0) {
                setFocusY(
                  Math.round(
                    clamp(
                      drag.focusY - ((event.clientY - drag.pointerY) / drag.verticalOverflow) * 100,
                      0,
                      100,
                    ),
                  ),
                );
              }
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
          >
            <img
              src={asset.publicUrl}
              alt={`Crop preview for ${asset.altText}`}
              onLoad={(event) => {
                const image = event.currentTarget;
                if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                  setImageDimensions({ width: image.naturalWidth, height: image.naturalHeight });
                }
              }}
              draggable={false}
              className="block h-full w-full select-none object-cover"
              style={getMediaFocusStyle({ focusX, focusY, zoom })}
            />
            <span className="pointer-events-none absolute left-1/2 top-1/2 inline-flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-[#1E5F5B]/35 text-white shadow">
              <Crosshair className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>

          <div className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-semibold text-[#1A2423]">
              <span className="flex items-center justify-between">
                <span>Horizontal position</span>
                <span className="tabular-nums text-[#4A5D5B]">{focusX}%</span>
              </span>
              <input
                aria-label="Horizontal image focus"
                type="range"
                min="0"
                max="100"
                value={focusX}
                disabled={!cropOverflow.horizontal}
                onChange={(event) => setFocusX(Number(event.target.value))}
                className="w-full accent-[#1E5F5B] disabled:cursor-not-allowed disabled:opacity-40"
              />
              {!cropOverflow.horizontal ? <span className="block font-normal text-[#71817E]">No horizontal crop in this preview. Choose a narrower preview or increase zoom.</span> : null}
            </label>
            <label className="space-y-1.5 text-xs font-semibold text-[#1A2423]">
              <span className="flex items-center justify-between">
                <span>Vertical position</span>
                <span className="tabular-nums text-[#4A5D5B]">{focusY}%</span>
              </span>
              <input
                aria-label="Vertical image focus"
                type="range"
                min="0"
                max="100"
                value={focusY}
                disabled={!cropOverflow.vertical}
                onChange={(event) => setFocusY(Number(event.target.value))}
                className="w-full accent-[#1E5F5B] disabled:cursor-not-allowed disabled:opacity-40"
              />
              {!cropOverflow.vertical ? <span className="block font-normal text-[#71817E]">No vertical crop in this preview. Choose a wider preview or increase zoom.</span> : null}
            </label>
            <label className="space-y-1.5 text-xs font-semibold text-[#1A2423] sm:col-span-2">
              <span className="flex items-center justify-between">
                <span>Zoom</span>
                <span className="tabular-nums text-[#4A5D5B]">{zoom.toFixed(1)}×</span>
              </span>
              <input
                aria-label="Image zoom"
                type="range"
                min="1"
                max="3"
                step="0.1"
                value={zoom}
                onChange={(event) => setZoom(Number(event.target.value))}
                className="w-full accent-[#1E5F5B]"
              />
            </label>
          </div>

          {error ? (
            <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D8E3E1] bg-[#F8FAF9] px-5 py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setFocusX(50);
              setFocusY(50);
              setZoom(1);
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Center image</span>
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={() => void saveFocus()} disabled={saving}>
              {saving ? 'Saving…' : 'Save focus and select'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
