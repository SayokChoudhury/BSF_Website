"use client";

import * as React from "react";
import type { PublicMediaFocus } from "@/types/settings";
import { mediaFocusTransform } from "@/lib/media-focus";

const DEFAULT_BACKGROUND_PATH = "/images/site-background-default.webp";
const MOBILE_MEDIA_QUERY = "(max-width: 767px)";
const MIN_OPACITY_PCT = 0;
const MAX_OPACITY_PCT = 60;
const DEFAULT_OPACITY_PCT = 14;

const CUSTOM_SCRIM_CLASS =
  "bg-[linear-gradient(180deg,rgba(248,250,249,0.12)_0%,rgba(248,250,249,0.22)_55%,rgba(248,250,249,0.32)_100%)]";
const DEFAULT_SCRIM_CLASS =
  "bg-[radial-gradient(ellipse_at_top_left,rgba(238,244,243,0.42),transparent_62%),radial-gradient(ellipse_at_bottom_right,rgba(238,244,243,0.38),transparent_60%),linear-gradient(180deg,rgba(248,250,249,0.34)_0%,rgba(248,250,249,0.58)_55%,rgba(248,250,249,0.70)_100%)]";

export interface SiteBackgroundLayerProps {
  /** Legacy single background URL fallback (treated as desktop landscape). */
  imageUrl?: string | null;
  /** Landscape background image displayed on desktop viewports (>= 768px). */
  desktopImageUrl?: string | null;
  /** Portrait background image displayed on mobile viewports (<= 767px). */
  mobileImageUrl?: string | null;
  desktopFocus?: PublicMediaFocus | null;
  mobileFocus?: PublicMediaFocus | null;
  opacityPercent?: number | null;
}

/**
 * Pure selection logic deciding which background image applies to each viewport.
 * - Desktop (>= 768px): desktop image -> bundled default.
 * - Mobile (<= 767px): mobile image -> desktop image -> bundled default.
 * Failed URLs are skipped cleanly without hiding valid fallbacks.
 */
export function resolveSiteBackgroundSources(input: {
  imageUrl?: string | null;
  desktopImageUrl?: string | null;
  mobileImageUrl?: string | null;
  failedUrls?: ReadonlySet<string>;
}): {
  desktopSrc: string | null;
  mobileSrc: string | null;
  isDesktopCustom: boolean;
  isMobileCustom: boolean;
} {
  const failed = input.failedUrls ?? new Set<string>();
  const normalize = (url: string | null | undefined): string | null => {
    const trimmed = url?.trim();
    return trimmed && !failed.has(trimmed) ? trimmed : null;
  };

  const desktopCustom = normalize(input.desktopImageUrl ?? input.imageUrl);
  const mobileCustom = normalize(input.mobileImageUrl);
  const defaultSrc = failed.has(DEFAULT_BACKGROUND_PATH)
    ? null
    : DEFAULT_BACKGROUND_PATH;

  return {
    desktopSrc: desktopCustom ?? defaultSrc,
    mobileSrc: mobileCustom ?? desktopCustom ?? defaultSrc,
    isDesktopCustom: Boolean(desktopCustom),
    isMobileCustom: Boolean(mobileCustom ?? desktopCustom),
  };
}

/**
 * Global non-interactive viewport backdrop rendered behind all public pages.
 * Uses a native `<picture>` element inside a fixed full-viewport container
 * (avoiding iOS-broken `background-attachment: fixed` and SSR hydration flicker)
 * so desktop (>= 768px) displays the landscape image and mobile (<= 767px)
 * displays the portrait image before JavaScript executes.
 */
export function SiteBackgroundLayer({
  imageUrl,
  desktopImageUrl,
  mobileImageUrl,
  desktopFocus,
  mobileFocus,
  opacityPercent,
}: SiteBackgroundLayerProps) {
  const configKey = `${imageUrl ?? ""}|${desktopImageUrl ?? ""}|${mobileImageUrl ?? ""}`;
  const [failedState, setFailedState] = React.useState<{
    key: string;
    urls: Set<string>;
  }>(() => ({ key: configKey, urls: new Set() }));

  // Ignore errors recorded for an earlier set of configured URLs without an effect.
  const failedUrls =
    failedState.key === configKey ? failedState.urls : new Set<string>();

  const { desktopSrc, mobileSrc, isDesktopCustom, isMobileCustom } =
    resolveSiteBackgroundSources({
      imageUrl,
      desktopImageUrl,
      mobileImageUrl,
      failedUrls,
    });

  const rawPct =
    typeof opacityPercent === "number" && Number.isFinite(opacityPercent)
      ? opacityPercent
      : DEFAULT_OPACITY_PCT;
  const clampedPct = Math.min(MAX_OPACITY_PCT, Math.max(MIN_OPACITY_PCT, rawPct));
  const customOpacity = clampedPct / 100;
  const defaultOpacity = Math.max(customOpacity, 0.28);

  const handleImageError = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const failedSrc =
      event.currentTarget.currentSrc || event.currentTarget.getAttribute("src");
    if (!failedSrc) return;
    setFailedState((prev) => {
      const base = prev.key === configKey ? prev.urls : new Set<string>();
      if (base.has(failedSrc)) return prev;
      const next = new Set(base);
      next.add(failedSrc);
      return { key: configKey, urls: next };
    });
  };

  const renderPicture = Boolean(desktopSrc || mobileSrc);
  const pictureKey = `${mobileSrc ?? "none"}|${desktopSrc ?? "none"}`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#F8FAF9]"
      data-testid="site-background-layer"
      data-desktop-custom={isDesktopCustom ? "true" : "false"}
      data-mobile-custom={isMobileCustom ? "true" : "false"}
    >
      {renderPicture ? (
        <picture
          key={pictureKey}
          className="absolute inset-0 block h-full w-full"
        >
          {mobileSrc && mobileSrc !== desktopSrc ? (
            <source media={MOBILE_MEDIA_QUERY} srcSet={mobileSrc} />
          ) : null}
          <img
            src={desktopSrc ?? mobileSrc ?? DEFAULT_BACKGROUND_PATH}
            alt=""
            decoding="async"
            fetchPriority={isDesktopCustom || isMobileCustom ? "high" : "auto"}
            onError={handleImageError}
            style={
              {
                "--site-bg-opacity-desktop": String(
                  isDesktopCustom ? customOpacity : defaultOpacity,
                ),
                "--site-bg-opacity-mobile": String(
                  isMobileCustom ? customOpacity : defaultOpacity,
                ),
                "--site-bg-position-desktop": `${desktopFocus?.focusX ?? 50}% ${desktopFocus?.focusY ?? 50}%`,
                "--site-bg-position-mobile": `${mobileFocus?.focusX ?? desktopFocus?.focusX ?? 50}% ${mobileFocus?.focusY ?? desktopFocus?.focusY ?? 50}%`,
                "--site-bg-transform-desktop": mediaFocusTransform(desktopFocus),
                "--site-bg-transform-mobile": mediaFocusTransform({
                  focusX: mobileFocus?.focusX ?? desktopFocus?.focusX ?? 50,
                  focusY: mobileFocus?.focusY ?? desktopFocus?.focusY ?? 50,
                  zoom: mobileFocus?.zoom ?? desktopFocus?.zoom ?? 1,
                }),
              } as React.CSSProperties
            }
            className="site-background-image h-full w-full select-none object-cover opacity-[var(--site-bg-opacity-mobile)] transition-opacity duration-500 md:opacity-[var(--site-bg-opacity-desktop)]"
          />
        </picture>
      ) : null}
      {/* Responsive readability scrim so desktop & mobile custom backgrounds stay visible */}
      <div
        className={`absolute inset-0 ${isMobileCustom ? CUSTOM_SCRIM_CLASS : DEFAULT_SCRIM_CLASS} md:hidden`}
      />
      <div
        className={`absolute inset-0 hidden md:block ${isDesktopCustom ? CUSTOM_SCRIM_CLASS : DEFAULT_SCRIM_CLASS}`}
      />
    </div>
  );
}
