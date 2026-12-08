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
    <div className="mt-3 overflow-hidden rounded-lg border border-[#D8E3E1] bg-white">
      {!embedFailed ? (
        <iframe
          title={`${siteName} — ${locationLabel} map`}
          src={embedUrl}
          className="block h-36 w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          onError={() => setEmbedFailed(true)}
        />
      ) : (
        <div className="flex h-36 flex-col items-center justify-center gap-1.5 bg-[#F8FAF9] px-4 text-center text-xs text-[#4A5D5B]">
          <MapPin className="h-5 w-5 text-[#1E5F5B]" aria-hidden="true" />
          <p className="font-semibold text-[#1A2423]">{locationLabel}</p>
          <p>Interactive map preview could not be loaded here.</p>
        </div>
      )}

      <div className="border-t border-[#D8E3E1] bg-[#F8FAF9] px-3 py-2 text-xs">
        <p className="leading-relaxed text-[#4A5D5B]">
          Map not loading?{" "}
          <a
            href={mapsLinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[#144542] underline underline-offset-2 hover:text-[#1E5F5B]"
          >
            <span>Open {locationLabel} in Google Maps</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
          </a>
        </p>
      </div>
    </div>
  );
}
