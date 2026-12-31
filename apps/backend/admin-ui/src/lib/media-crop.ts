export interface MediaCropDimensions {
  imageWidth: number;
  imageHeight: number;
  frameAspectRatio: number;
  zoom: number;
}

export interface MediaCropOverflow {
  horizontal: boolean;
  vertical: boolean;
  /** Horizontal overflow as a fraction of the preview frame width. */
  horizontalRatio: number;
  /** Vertical overflow as a fraction of the preview frame height. */
  verticalRatio: number;
}

export interface MediaFocusValues {
  focusX?: number | null;
  focusY?: number | null;
  zoom?: number | null;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const formatPercent = (value: number) => `${Number(value.toFixed(4))}%`;

/**
 * Produces the crop styles shared by the editor and Admin UI thumbnails.
 *
 * object-position controls the crop caused by the source and frame aspect
 * ratio. The additional translate offsets the zoomed element itself, which is
 * what makes both axes pannable when zoom introduces overflow on both axes.
 */
export function getMediaFocusStyle(media: MediaFocusValues | null | undefined) {
  const rawFocusX = media?.focusX ?? 50;
  const rawFocusY = media?.focusY ?? 50;
  const rawZoom = media?.zoom ?? 1;
  const focusX = clamp(Number.isFinite(rawFocusX) ? rawFocusX : 50, 0, 100);
  const focusY = clamp(Number.isFinite(rawFocusY) ? rawFocusY : 50, 0, 100);
  const zoom = clamp(Number.isFinite(rawZoom) ? rawZoom : 1, 1, 3);

  const translateX = (50 - focusX) * (zoom - 1);
  const translateY = (50 - focusY) * (zoom - 1);

  return {
    objectPosition: `${focusX}% ${focusY}%`,
    transform: `translate(${formatPercent(translateX)}, ${formatPercent(translateY)}) scale(${zoom})`,
    transformOrigin: 'center',
  } as const;
}

/**
 * Reports the available crop on each axis for an object-fit: cover preview.
 * The ratios include both the natural cover crop and any additional zoom
 * overflow. They are also used to translate pointer movement into focal-point
 * percentage changes accurately.
 */
export function getMediaCropOverflow({
  imageWidth,
  imageHeight,
  frameAspectRatio,
  zoom,
}: MediaCropDimensions): MediaCropOverflow {
  const safeZoom = Number.isFinite(zoom) ? clamp(zoom, 1, 3) : 1;

  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    !Number.isFinite(frameAspectRatio) ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    frameAspectRatio <= 0
  ) {
    // Keep the controls usable while dimensions are loading. At this point we
    // can only calculate the overflow introduced by zoom itself.
    const zoomOverflow = Math.max(0, safeZoom - 1);
    return {
      horizontal: true,
      vertical: true,
      horizontalRatio: zoomOverflow,
      verticalRatio: zoomOverflow,
    };
  }

  const imageAspectRatio = imageWidth / imageHeight;
  const horizontalRatio = Math.max(
    0,
    safeZoom * Math.max(1, imageAspectRatio / frameAspectRatio) - 1,
  );
  const verticalRatio = Math.max(
    0,
    safeZoom * Math.max(1, frameAspectRatio / imageAspectRatio) - 1,
  );
  const epsilon = 0.0001;

  return {
    horizontal: horizontalRatio > epsilon,
    vertical: verticalRatio > epsilon,
    horizontalRatio,
    verticalRatio,
  };
}
