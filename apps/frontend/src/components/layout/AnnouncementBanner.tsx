"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { Megaphone, X } from "lucide-react";
import type { PublicAnnouncementBanner } from "@/types/settings";
import { mediaFocusStyle } from "@/lib/media-focus";

interface AnnouncementBannerProps {
  banner: PublicAnnouncementBanner;
}

export function AnnouncementBanner({ banner }: AnnouncementBannerProps) {
  const [dismissed, setDismissed] = React.useState(false);
  const [imageErrorUrl, setImageErrorUrl] = React.useState<string | null>(null);

  if (!banner.enabled || !banner.text.trim() || dismissed) {
    return null;
  }

  const ctaUrl = banner.ctaUrl?.trim() ?? "";
  const ctaLabel = banner.ctaLabel?.trim() || "Learn more";
  const backgroundImageUrl = banner.backgroundImageUrl?.trim() || null;
  const showBackgroundImage = Boolean(
    backgroundImageUrl && imageErrorUrl !== backgroundImageUrl,
  );
  const backgroundImageOpacity = Math.min(
    60,
    Math.max(0, banner.backgroundImageOpacity ?? 25),
  );
  const isInternalLink = ctaUrl.startsWith("/");
  const isExternalLink = /^https?:\/\//i.test(ctaUrl);

  return (
    <div
      role="region"
      aria-label="Foundation announcement"
      className="relative z-10 flex min-h-[112px] overflow-hidden border-b border-[#D6B56D]/70 bg-gradient-to-r from-[#0C3E3A] via-[#17645D] to-[#28736A] text-white md:min-h-[144px]"
    >
      {showBackgroundImage && backgroundImageUrl ? (
        <Image
          data-testid="announcement-banner-background"
          src={backgroundImageUrl}
          alt=""
          aria-hidden="true"
          fill
          sizes="100vw"
          unoptimized
          onError={() => setImageErrorUrl(backgroundImageUrl)}
          className="pointer-events-none object-cover object-center"
          style={{
            opacity: backgroundImageOpacity / 100,
            ...mediaFocusStyle(banner.backgroundImageFocus),
          }}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#082C2A]/90 via-[#0E3E3B]/70 to-[#0C3937]/55"
      />
      <div className="relative mx-auto flex w-full max-w-[1200px] items-center justify-between gap-4 px-4 py-5 sm:px-6 sm:py-6 lg:px-10">
        <div className="flex min-w-0 flex-1 items-start gap-3 text-sm leading-relaxed sm:items-center sm:gap-4">
          <Megaphone
            className="mt-0.5 h-5 w-5 shrink-0 text-[#F1D88E] sm:mt-0"
            aria-hidden="true"
          />
          <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
            <span className="inline-flex shrink-0 items-center rounded-full border border-[#F1D88E]/50 bg-[#F1D88E]/15 px-2.5 py-1 text-[10px] font-bold tracking-[0.16em] text-[#F8E8B2] uppercase">
              Announcement
            </span>
            <p className="min-w-0 break-words text-base font-medium text-white sm:text-lg">
              <span>{banner.text}</span>
              {isInternalLink ? (
                <Link
                  href={ctaUrl}
                  className="ml-3 mt-2 inline-flex rounded-md bg-[#F1D88E] px-3 py-1.5 text-sm font-bold text-[#173A35] underline-offset-4 transition-colors hover:bg-white hover:text-[#173A35] sm:mt-0"
                >
                  {ctaLabel}
                </Link>
              ) : isExternalLink ? (
                <a
                  href={ctaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-3 mt-2 inline-flex rounded-md bg-[#F1D88E] px-3 py-1.5 text-sm font-bold text-[#173A35] underline-offset-4 transition-colors hover:bg-white hover:text-[#173A35] sm:mt-0"
                >
                  {ctaLabel}
                </a>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss announcement"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/30 bg-black/10 text-white/90 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
