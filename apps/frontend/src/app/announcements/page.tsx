import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Megaphone,
  Pin,
} from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { ContentCarousel } from "@/components/shared/ContentCarousel";
import { deferPrerenderOnOffline, getCachedAnnouncements } from "@/lib/cms-data";
import { getPublicSettings } from "@/lib/public-settings";
import { mediaFocusStyle } from "@/lib/media-focus";
import { buildPageMetadata } from "@/lib/seo";
import type { AnnouncementType } from "@/types/api";

const TYPE_OPTIONS: ReadonlyArray<{
  value: "" | AnnouncementType;
  label: string;
}> = [
  { value: "", label: "All Updates" },
  { value: "NOTICE", label: "Notices" },
  { value: "EVENT", label: "Events" },
  { value: "AWARENESS_PROGRAMME", label: "Awareness Programmes" },
  { value: "UPDATE", label: "General Updates" },
];

const TYPE_LABEL_MAP: Record<AnnouncementType, string> = {
  NOTICE: "Notice",
  EVENT: "Event",
  AWARENESS_PROGRAMME: "Awareness Programme",
  UPDATE: "Update",
};

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildPageMetadata({
    title: "Announcements & Events",
    description:
      "Official notices, community awareness programmes, and events from Bolpur Shanti Foundation.",
    path: "/announcements",
    settings,
  });
}

function buildAnnouncementsHref(page: number, type: string): string {
  const qs = new URLSearchParams();
  if (type) qs.set("type", type);
  if (page > 1) qs.set("page", String(page));
  const suffix = qs.toString();
  return suffix ? `/announcements?${suffix}` : "/announcements";
}

async function AnnouncementsContent({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; type?: string }>;
}) {
  const resolved = await searchParams;
  const page = Math.max(1, Number(resolved.page) || 1);
  const rawType = resolved.type?.trim().toUpperCase() ?? "";
  const activeType = TYPE_OPTIONS.some((opt) => opt.value === rawType)
    ? (rawType as "" | AnnouncementType)
    : "";

  const result = await getCachedAnnouncements({
    page,
    limit: 9,
    ...(activeType ? { announcementType: activeType } : {}),
  });

  const isOffline = !result.ok && result.isOffline;
  await deferPrerenderOnOffline(isOffline);
  const announcements = result.ok ? result.data : [];
  const meta = result.ok
    ? result.meta ?? { page: 1, limit: 9, total: announcements.length, totalPages: 1 }
    : { page: 1, limit: 9, total: 0, totalPages: 1 };

  return (
    <div className="mx-auto max-w-[1200px] space-y-8 px-4 py-12 sm:px-6 lg:px-10">
      {/* Type Filter Chips */}
      <nav
        aria-label="Filter announcements by type"
        className="flex flex-wrap gap-2"
      >
        {TYPE_OPTIONS.map((opt) => {
          const isSelected = activeType === opt.value;
          return (
            <Link
              key={opt.label}
              href={buildAnnouncementsHref(1, opt.value)}
              className={`inline-flex min-h-10 items-center rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                isSelected
                  ? "border-[#1E5F5B] bg-[#1E5F5B] text-white"
                  : "border-[#D8E3E1] bg-white text-[#144542] hover:bg-[#EEF4F3]"
              }`}
            >
              {opt.label}
            </Link>
          );
        })}
      </nav>

      {/* Announcements List */}
      {isOffline ? (
        <BackendFallbackCard
          title="Announcements are temporarily unavailable"
          description="We are unable to load foundation notices right now. Please try again shortly or reach out to our office."
        />
      ) : announcements.length === 0 ? (
        <div className="rounded-xl border border-[#D8E3E1] bg-white p-10 text-center">
          <p className="text-base font-medium text-[#1A2423]">
            {activeType
              ? `No published ${TYPE_LABEL_MAP[activeType].toLowerCase()} items at this time.`
              : "No announcements have been published yet."}
          </p>
          {activeType ? (
            <Link
              href="/announcements"
              className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-4 py-2 text-sm font-semibold text-[#144542] hover:bg-[#EEF4F3]"
            >
              View All Announcements
            </Link>
          ) : null}
        </div>
      ) : (
        <ContentCarousel label="Published announcements">
          {announcements.map((item) => {
            const dateLabel = formatDate(item.eventStartAt ?? item.publishedAt);
            return (
              <Link
                key={item.id}
                href={`/announcements/${item.slug}`}
                className="bsf-card-lift group relative flex min-h-[300px] flex-col justify-between overflow-hidden rounded-xl border border-[#D8E3E1] bg-gradient-to-br from-[#1E5F5B] via-[#236E68] to-[#153D3A] p-6 text-white shadow-sm"
              >
                {item.coverMedia ? (
                  <Image
                    src={item.coverMedia.publicUrl}
                    alt=""
                    fill
                    sizes="(max-width: 640px) 84vw, (max-width: 1024px) 50vw, 33vw"
                    className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                    style={mediaFocusStyle(item.coverMedia)}
                  />
                ) : null}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-[#102D2B]/95 via-[#102D2B]/65 to-[#102D2B]/20"
                />
                <div className="relative z-10 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-white/15 px-2.5 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">
                      <Megaphone
                        className="h-3 w-3 text-white"
                        aria-hidden="true"
                      />
                      <span>{TYPE_LABEL_MAP[item.announcementType]}</span>
                    </span>
                    {item.isPinned ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200/70 bg-amber-100/90 px-2 py-0.5 text-[11px] font-semibold text-[#713F12]">
                        <Pin className="h-3 w-3" aria-hidden="true" />
                        <span>Pinned</span>
                      </span>
                    ) : null}
                  </div>

                  <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-white group-hover:text-[#DDF5F1]">
                    {item.title}
                  </h2>

                  <p className="text-sm leading-relaxed text-white/90">
                    {item.summary}
                  </p>
                </div>

                <div className="relative mt-5 flex items-center justify-between border-t border-white/25 pt-3 text-xs text-white/90">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{dateLabel ?? "Published"}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-white group-hover:underline">
                    <span>Read Notice</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </div>
              </Link>
            );
          })}
        </ContentCarousel>
      )}

      {/* Pagination */}
      {meta.totalPages > 1 ? (
        <nav
          aria-label="Announcements pagination"
          className="flex items-center justify-between border-t border-[#D8E3E1] pt-6 text-sm text-[#4A5D5B]"
        >
          <span>
            Page {meta.page} of {meta.totalPages}
          </span>
          <div className="flex items-center gap-2">
            {meta.page > 1 ? (
              <Link
                href={buildAnnouncementsHref(meta.page - 1, activeType)}
                className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-[#D8E3E1] bg-white px-3.5 py-2 font-semibold text-[#144542] hover:bg-[#EEF4F3]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous</span>
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={buildAnnouncementsHref(meta.page + 1, activeType)}
                className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-[#D8E3E1] bg-white px-3.5 py-2 font-semibold text-[#144542] hover:bg-[#EEF4F3]"
              >
                <span>Next</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

function AnnouncementsFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="grid gap-6 md:grid-cols-3">
        <div className="h-56 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-56 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-56 animate-pulse rounded-xl bg-[#EEF4F3]" />
      </div>
    </div>
  );
}

export default function AnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; type?: string }>;
}) {
  return (
    <div>
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Megaphone
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>News &amp; Notices</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Announcements &amp; Community Programmes
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Stay updated on awareness camps, family outreach workshops, and
              institutional notices from Bolpur Shanti Foundation.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<AnnouncementsFallback />}>
        <AnnouncementsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
