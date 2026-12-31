export interface MediaCropDimensions {
  imageWidth: number;
  imageHeight: number;
  frameAspectRatio: number;
  zoom: number;
}

export interface MediaCropOverflow {
  horizontal: boolean;
  vertical: boolean;
}

/**
 * Reports which object-position axes can change the visible crop for an
 * object-fit: cover preview. At 1x zoom, only the axis with overflow can move.
 * Zooming beyond 1x introduces overflow on both axes.
 */
export function getMediaCropOverflow({
  imageWidth,
  imageHeight,
  frameAspectRatio,
  zoom,
}: MediaCropDimensions): MediaCropOverflow {
  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    !Number.isFinite(frameAspectRatio) ||
    !Number.isFinite(zoom) ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    frameAspectRatio <= 0 ||
    zoom <= 0
  ) {
    return { horizontal: true, vertical: true };
  }

  const imageAspectRatio = imageWidth / imageHeight;
  const hasZoomOverflow = zoom > 1.0001;

  return {
    horizontal: hasZoomOverflow || imageAspectRatio > frameAspectRatio + 0.0001,
    vertical: hasZoomOverflow || imageAspectRatio < frameAspectRatio - 0.0001,
  };
}
