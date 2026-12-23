import { draftMode } from "next/headers";
import { Eye, LogOut } from "lucide-react";

/**
 * Displays a persistent Draft Preview Mode bar at the top of the page when
 * Next.js Draft Mode is active, with a POST form to exit safely without
 * prefetch side effects.
 */
export async function DraftPreviewBanner() {
  const { isEnabled } = await draftMode();
  if (!isEnabled) {
    return null;
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      className="relative z-10 border-b border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]"
    >
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-10">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>Draft Preview Mode</strong> &mdash; You are viewing
            unpublished CMS draft content.
          </span>
        </div>

        <form method="POST" action="/api/exit-preview">
          <button
            type="submit"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#92400E] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Exit Preview</span>
          </button>
        </form>
      </div>
    </aside>
  );
}
