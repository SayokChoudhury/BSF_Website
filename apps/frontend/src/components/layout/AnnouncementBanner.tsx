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

  if (!banner.enabled || !banner.text.trim() || dismissed) {
    return null;
  }

  const ctaUrl = banner.ctaUrl?.trim() ?? "";
  const ctaLabel = banner.ctaLabel?.trim() || "Learn more";
  const bgImageUrl = banner.backgroundImageUrl?.trim() || null;
  const isInternalLink = ctaUrl.startsWith("/");
  const isExternalLink = /^https?:\/\//i.test(ctaUrl);

  return (
    <div
      role="region"
      aria-label="Foundation announcement"
      className="relative overflow-hidden border-b border-[#0f3634] bg-[#144542] text-white"
    >
      {bgImageUrl ? (
        <>
          <Image
            src={bgImageUrl}
            alt=""
            aria-hidden="true"
            fill
            sizes="100vw"
            unoptimized
            className="pointer-events-none object-cover opacity-25 select-none"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[#144542]/25"
          />
        </>
      ) : null}
      <div
        className={`relative z-10 mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-10 ${
          bgImageUrl ? 'min-h-[84px] py-5 sm:min-h-[96px] sm:py-6' : 'py-2.5'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5 text-sm leading-snug">
          <Megaphone
            className="h-4 w-4 shrink-0 text-[#B9E9E4]"
            aria-hidden="true"
          />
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
  );
}
