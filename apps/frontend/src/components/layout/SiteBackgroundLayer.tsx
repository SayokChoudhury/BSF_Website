"use client";

import * as React from "react";
import Image from "next/image";

const DEFAULT_BACKGROUND_PATH = "/images/site-background-default.webp";
const MIN_OPACITY_PCT = 5;
const MAX_OPACITY_PCT = 60;
const DEFAULT_OPACITY_PCT = 14;

interface SiteBackgroundLayerProps {
  imageUrl?: string | null;
  opacityPercent?: number | null;
}

/**
 * Global non-interactive viewport backdrop rendered behind all public pages.
 * Uses a fixed full-viewport container (avoiding iOS-broken `background-attachment: fixed`)
 * with responsive `object-cover`, safe opacity clamping, `onError` fallback to the
 * bundled sanctuary artwork, and a gentle sage/off-white scrim to preserve WCAG contrast.
 */
export function SiteBackgroundLayer({
  imageUrl,
  opacityPercent,
}: SiteBackgroundLayerProps) {
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null);
  const [defaultFailed, setDefaultFailed] = React.useState(false);

  const customUrl = imageUrl?.trim() || null;

  React.useEffect(() => {
    setFailedUrl((prev) => (prev && prev !== customUrl ? null : prev));
  }, [customUrl]);

  const isCustomActive = Boolean(customUrl && failedUrl !== customUrl);
  const activeSrc = isCustomActive
    ? customUrl
    : !defaultFailed
      ? DEFAULT_BACKGROUND_PATH
      : null;

  const rawPct =
    typeof opacityPercent === "number" && Number.isFinite(opacityPercent)
      ? opacityPercent
      : DEFAULT_OPACITY_PCT;
  const clampedPct = Math.min(MAX_OPACITY_PCT, Math.max(MIN_OPACITY_PCT, rawPct));
  const effectiveOpacity =
    activeSrc === DEFAULT_BACKGROUND_PATH
      ? Math.max(clampedPct / 100, 0.28)
      : clampedPct / 100;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#F8FAF9]"
    >
      {activeSrc ? (
        <Image
          key={activeSrc}
          src={activeSrc}
          alt=""
          fill
          sizes="100vw"
          priority={isCustomActive}
          unoptimized={activeSrc.startsWith("http")}
          onError={() => {
            if (activeSrc === customUrl) {
              setFailedUrl(customUrl);
            } else {
              setDefaultFailed(true);
            }
          }}
          style={{ opacity: effectiveOpacity }}
          className="select-none object-cover object-center transition-opacity duration-500"
        />
      ) : null}
      {/* Light readability scrim so custom background images remain clearly visible at the configured opacity */}
      <div
        className={
          isCustomActive
            ? "absolute inset-0 bg-[linear-gradient(180deg,rgba(248,250,249,0.12)_0%,rgba(248,250,249,0.22)_55%,rgba(248,250,249,0.32)_100%)]"
            : "absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(238,244,243,0.42),transparent_62%),radial-gradient(ellipse_at_bottom_right,rgba(238,244,243,0.38),transparent_60%),linear-gradient(180deg,rgba(248,250,249,0.34)_0%,rgba(248,250,249,0.58)_55%,rgba(248,250,249,0.70)_100%)]"
        }
      />
    </div>
  );
}
