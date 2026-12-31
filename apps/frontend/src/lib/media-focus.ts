import type { CSSProperties } from "react";

export interface MediaFocusValues {
  focusX?: number | null;
  focusY?: number | null;
  zoom?: number | null;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const formatPercent = (value: number) => `${Number(value.toFixed(4))}%`;

/**
 * Returns the additional translation required to pan the zoomed image on both
 * axes. object-position still handles any crop caused by the source aspect
 * ratio; translate moves the zoomed image element through the zoom overflow.
 */
export function mediaFocusTransform(
  media: MediaFocusValues | null | undefined,
): string {
  const rawFocusX = media?.focusX ?? 50;
  const rawFocusY = media?.focusY ?? 50;
  const rawZoom = media?.zoom ?? 1;
  const focusX = clamp(Number.isFinite(rawFocusX) ? rawFocusX : 50, 0, 100);
  const focusY = clamp(Number.isFinite(rawFocusY) ? rawFocusY : 50, 0, 100);
  const zoom = clamp(Number.isFinite(rawZoom) ? rawZoom : 1, 1, 3);

  const translateX = (50 - focusX) * (zoom - 1);
  const translateY = (50 - focusY) * (zoom - 1);

  return `translate(${formatPercent(translateX)}, ${formatPercent(translateY)}) scale(${zoom})`;
}

/** CSS crop settings for a media asset displayed with object-fit: cover. */
export function mediaFocusStyle(
  media: MediaFocusValues | null | undefined,
): Pick<CSSProperties, "objectPosition" | "transform" | "transformOrigin"> {
  const rawFocusX = media?.focusX ?? 50;
  const rawFocusY = media?.focusY ?? 50;
  const focusX = clamp(Number.isFinite(rawFocusX) ? rawFocusX : 50, 0, 100);
  const focusY = clamp(Number.isFinite(rawFocusY) ? rawFocusY : 50, 0, 100);

  return {
    objectPosition: `${focusX}% ${focusY}%`,
    transform: mediaFocusTransform(media),
    transformOrigin: "center",
  };
}
