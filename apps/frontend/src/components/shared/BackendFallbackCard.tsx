import Link from "next/link";
import { ArrowRight, Info } from "lucide-react";

interface BackendFallbackCardProps {
  title?: string;
  description?: string;
}

/**
 * Calm non-crashing fallback panel rendered by SSR pages when the Backend API
 * is temporarily offline, timed out, or returns an unexpected error.
 */
export function BackendFallbackCard({
  title = "Information is temporarily unavailable",
  description = "We are unable to load the latest content from our server right now. Please refresh in a moment or reach out to our Bolpur team directly.",
}: BackendFallbackCardProps) {
  return (
    <div
      role="status"
      className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6 sm:p-8"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#1E5F5B] border border-[#D8E3E1]">
          <Info className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-3">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-semibold text-[#1A2423]">
            {title}
          </h2>
          <p className="max-w-[65ch] text-sm leading-relaxed text-[#4A5D5B]">
            {description}
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/enquire"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
            >
              <span>Submit an Enquiry</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/contact"
              className="inline-flex min-h-11 items-center rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#F8FAF9]"
            >
              Contact Options
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
