import Image from "next/image";
import { HeartHandshake } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PublicSiteIdentity } from "@/types/settings";

interface BrandLogoMarkProps {
  siteIdentity: PublicSiteIdentity;
  surfaceClassName?: string;
}

/**
 * Renders the foundation logo from site_identity when configured, or falls
 * back to the standard HeartHandshake brand emblem consistently in header and footer.
 */
export function BrandLogoMark({
  siteIdentity,
  surfaceClassName = "bg-[#EEF4F3]",
}: BrandLogoMarkProps) {
  if (siteIdentity.logoUrl) {
    return (
      <div
        className={cn(
          "relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-[#D8E3E1]",
          surfaceClassName,
        )}
      >
        <Image
          src={siteIdentity.logoUrl}
          alt={`${siteIdentity.name} logo`}
          fill
          sizes="40px"
          unoptimized
          className="object-contain p-1"
        />
      </div>
    );
  }

  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1E5F5B] text-white">
      <HeartHandshake className="h-5 w-5" aria-hidden="true" />
    </div>
  );
}
