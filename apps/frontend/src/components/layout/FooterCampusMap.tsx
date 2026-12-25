"use client";

import * as React from "react";
import { ExternalLink, MapPin } from "lucide-react";

interface FooterCampusMapProps {
  embedUrl: string;
  mapsLinkUrl: string;
  locationLabel: string;
  siteName: string;
}

/**
 * Compact Google Maps mini-map for the footer's Bolpur Campus column with a
 * direct hyperlink fallback when embedded maps cannot load.
 */
export function FooterCampusMap({
  embedUrl,
  mapsLinkUrl,
  locationLabel,
  siteName,
}: FooterCampusMapProps) {
  const [embedFailed, setEmbedFailed] = React.useState(false);

  return (
    <div className="overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-2xs">
      {!embedFailed ? (
        <div className="relative isolate h-28 w-full sm:h-32">
          <iframe
            title={`${siteName} — ${locationLabel} map`}
            src={embedUrl}
            className="absolute inset-0 block h-full w-full border-0"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            onError={() => setEmbedFailed(true)}
          />
        </div>
      ) : (
        <div className="flex h-28 flex-col items-center justify-center gap-1 bg-[#F8FAF9] px-3 text-center text-xs text-[#4A5D5B] sm:h-32">
          <MapPin className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
          <p className="font-semibold text-[#1A2423]">{locationLabel}</p>
          <p className="text-[11px]">Interactive map unavailable.</p>
        </div>
      )}

      <div className="border-t border-[#D8E3E1] bg-[#F8FAF9] px-3 py-1.5 text-[11px]">
        <a
          href={mapsLinkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-[#144542] underline underline-offset-2 hover:text-[#1E5F5B]"
        >
          <span>Open {locationLabel} in Google Maps</span>
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
