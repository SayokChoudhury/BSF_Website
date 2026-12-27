import type { CSSProperties } from "react";

export interface MediaFocusValues {
  focusX?: number | null;
  focusY?: number | null;
  zoom?: number | null;
}

/** CSS crop settings for a media asset displayed with object-fit: cover. */
export function mediaFocusStyle(
  media: MediaFocusValues | null | undefined,
): Pick<CSSProperties, "objectPosition" | "scale"> {
  const focusX = Math.min(100, Math.max(0, media?.focusX ?? 50));
  const focusY = Math.min(100, Math.max(0, media?.focusY ?? 50));
  const zoom = Math.min(3, Math.max(1, media?.zoom ?? 1));

  return {
    objectPosition: `${focusX}% ${focusY}%`,
    scale: String(zoom),
  };
}
