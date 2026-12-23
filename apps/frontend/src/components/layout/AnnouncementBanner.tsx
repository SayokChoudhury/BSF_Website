"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { Megaphone, X } from "lucide-react";
import type { PublicAnnouncementBanner } from "@/types/settings";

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
  const thumbnailUrl = banner.backgroundImageUrl?.trim() || null;
  const showThumbnail = Boolean(thumbnailUrl && imageErrorUrl !== thumbnailUrl);
  const isInternalLink = ctaUrl.startsWith("/");
  const isExternalLink = /^https?:\/\//i.test(ctaUrl);

  return (
    <div
      role="region"
      aria-label="Foundation announcement"
      className="relative z-10 border-b border-[#0f3634] bg-[#144542] text-white"
    >
      <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-2.5 sm:px-6 sm:py-3 lg:px-10">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 text-sm leading-snug">
          <Megaphone
            className="h-4 w-4 shrink-0 text-[#B9E9E4]"
            aria-hidden="true"
          />
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex shrink-0 items-center rounded bg-[#0f3634] px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-[#B9E9E4] uppercase">
              Notice
            </span>
            <p className="min-w-0 break-words text-white/95">
              <span>{banner.text}</span>
              {isInternalLink ? (
                <Link
                  href={ctaUrl}
                  className="ml-2 inline-block font-semibold text-[#B9E9E4] underline underline-offset-4 hover:text-white"
                >
                  {ctaLabel}
                </Link>
              ) : isExternalLink ? (
                <a
                  href={ctaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-2 inline-block font-semibold text-[#B9E9E4] underline underline-offset-4 hover:text-white"
                >
                  {ctaLabel}
                </a>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {showThumbnail && thumbnailUrl ? (
            <div className="relative aspect-[16/10] w-16 shrink-0 overflow-hidden rounded-md border border-white/25 bg-[#0f3634] sm:w-24 md:w-28">
              <Image
                src={thumbnailUrl}
                alt="Announcement notice thumbnail"
                fill
                sizes="(max-width: 640px) 64px, 112px"
                unoptimized
                onError={() => setImageErrorUrl(thumbnailUrl)}
                className="object-cover"
              />
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss announcement"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
