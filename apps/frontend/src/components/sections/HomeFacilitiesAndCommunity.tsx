import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  Calendar,
  Images,
  Megaphone,
  MessageSquareQuote,
  Pin,
} from "lucide-react";
import { getSectionString, resolveSafeCtaHref } from "@/lib/cms-data";
import type {
  AnnouncementView,
  GalleryItemView,
  PageSectionView,
  PublicTestimonialView,
} from "@/types/api";
import { mediaFocusStyle } from "@/lib/media-focus";
import { ContentCarousel } from "@/components/shared/ContentCarousel";

interface HomeFacilitiesAndCommunityProps {
  facilitiesSection?: PageSectionView;
  activitiesSection?: PageSectionView;
  testimonialsSection?: PageSectionView;
  announcementsSection?: PageSectionView;
  showFacilities?: boolean;
  showActivities?: boolean;
  showTestimonials?: boolean;
  showAnnouncements?: boolean;
  galleryItems: GalleryItemView[];
  testimonials: PublicTestimonialView[];
  announcements: AnnouncementView[];
}

function formatShortDate(iso: string | null): string | null {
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

export function HomeFacilitiesAndCommunity({
  facilitiesSection,
  activitiesSection,
  testimonialsSection,
  announcementsSection,
  showFacilities = true,
  showActivities = true,
  showTestimonials = true,
  showAnnouncements = true,
  galleryItems,
  testimonials,
  announcements,
}: HomeFacilitiesAndCommunityProps) {
  const infrastructurePhotos = galleryItems
    .filter(
      (item) =>
        item.category === "INFRASTRUCTURE" &&
        item.mediaType === "IMAGE" &&
        item.media !== null,
    )

  const activityPhotos = galleryItems
    .filter(
      (item) =>
        item.category !== "INFRASTRUCTURE" &&
        item.mediaType === "IMAGE" &&
        item.media !== null,
    )

  const facilitiesHeading =
    facilitiesSection?.heading?.trim() || "Facilities & Environment";
  const facilitiesBody = getSectionString(
    facilitiesSection?.bodyJson,
    "content",
    "Located in Bolpur, Birbhum, our campus is structured around calm daily routines, dedicated counselling spaces, and a respectful residential environment.",
  );
  const facilitiesCtaLabel = getSectionString(
    facilitiesSection?.bodyJson,
    "ctaLabel",
    "View Campus Gallery",
  );
  const facilitiesCtaHref = resolveSafeCtaHref(
    getSectionString(
      facilitiesSection?.bodyJson,
      "ctaHref",
      "/gallery?category=INFRASTRUCTURE",
    ),
    "/gallery?category=INFRASTRUCTURE",
  );

  const activitiesHeading =
    activitiesSection?.heading?.trim() || "Activities & Community Programmes";
  const activitiesBody = getSectionString(
    activitiesSection?.bodyJson,
    "content",
    "Daily group counselling, awareness workshops, wellness routines, and family engagement sessions form an essential part of structured recovery.",
  );
  const activitiesCtaLabel = getSectionString(
    activitiesSection?.bodyJson,
    "ctaLabel",
    "Explore Activities & Events",
  );
  const activitiesCtaHref = resolveSafeCtaHref(
    getSectionString(activitiesSection?.bodyJson, "ctaHref", "/gallery"),
    "/gallery",
  );

  const testimonialsEyebrow = getSectionString(
    testimonialsSection?.bodyJson,
    "eyebrow",
    "Verified Voices",
  );
  const testimonialsHeading =
    testimonialsSection?.heading?.trim() || "Family & Community Reflections";
  const testimonialsSubheading =
    testimonialsSection?.subheading?.trim() ||
    "Shared strictly with documented informed consent.";

  const announcementsEyebrow =
    announcementsSection?.subheading?.trim() || "Notices & Events";
  const announcementsHeading =
    announcementsSection?.heading?.trim() || "Latest Announcements";
  const announcementsCtaLabel = getSectionString(
    announcementsSection?.bodyJson,
    "ctaLabel",
    "All Announcements",
  );
  const announcementsCtaHref = resolveSafeCtaHref(
    getSectionString(
      announcementsSection?.bodyJson,
      "ctaHref",
      "/announcements",
    ),
    "/announcements",
  );

  return (
    <>
      {/* 7. Facilities & Infrastructure + 8. Activities & Programmes */}
      {showFacilities || showActivities ? (
      <section className="border-y border-[#D8E3E1]/80 bg-white/40">
        <div className="mx-auto max-w-[1200px] space-y-12 px-4 py-14 sm:px-6 lg:px-10">
          <div className="grid gap-8 lg:grid-cols-2">
            {/* Facilities */}
            {showFacilities ? (
            <div className="bsf-card-lift flex flex-col justify-between rounded-xl border border-[#D8E3E1] bg-[#F8FAF9]/92 p-6 backdrop-blur-sm sm:p-8">
              <div className="space-y-3">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
                  <Building2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423]">
                  {facilitiesHeading}
                </h2>
                <p className="max-w-[60ch] text-sm leading-relaxed text-[#4A5D5B]">
                  {facilitiesBody}
                </p>

                {infrastructurePhotos.length > 0 ? (
                  <ContentCarousel
                    label="Campus gallery"
                    className="pt-3"
                    itemClassName="w-[78%] sm:w-[calc((100%-3rem)/3)]"
                  >
                    {infrastructurePhotos.map((item) => (
                      <div
                        key={item.id}
                        className="relative aspect-[4/3] overflow-hidden rounded-lg border border-[#D8E3E1] bg-[#EEF4F3]"
                      >
                        {item.media ? (
                          <Image
                            src={item.media.publicUrl}
                            alt={item.media.altText || item.title}
                            fill
                            sizes="(max-width: 1024px) 30vw, 180px"
                            className="object-cover"
                            style={mediaFocusStyle(item.media)}
                          />
                        ) : null}
                      </div>
                    ))}
                  </ContentCarousel>
                ) : null}
              </div>

              <div className="pt-5">
                <Link
                  href={facilitiesCtaHref}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
                >
                  <span>{facilitiesCtaLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
            ) : null}

            {/* Activities & Programmes */}
            {showActivities ? (
            <div className="bsf-card-lift flex flex-col justify-between rounded-xl border border-[#D8E3E1] bg-[#F8FAF9]/92 p-6 backdrop-blur-sm sm:p-8">
              <div className="space-y-3">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
                  <Images className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423]">
                  {activitiesHeading}
                </h2>
                <p className="max-w-[60ch] text-sm leading-relaxed text-[#4A5D5B]">
                  {activitiesBody}
                </p>

                {activityPhotos.length > 0 ? (
                  <ContentCarousel
                    label="Activities and programmes gallery"
                    className="pt-3"
                    itemClassName="w-[78%] sm:w-[calc((100%-3rem)/3)]"
                  >
                    {activityPhotos.map((item) => (
                      <div
                        key={item.id}
                        className="relative aspect-[4/3] overflow-hidden rounded-lg border border-[#D8E3E1] bg-[#EEF4F3]"
                      >
                        {item.media ? (
                          <Image
                            src={item.media.publicUrl}
                            alt={item.media.altText || item.title}
                            fill
                            sizes="(max-width: 1024px) 30vw, 180px"
                            className="object-cover"
                            style={mediaFocusStyle(item.media)}
                          />
                        ) : null}
                      </div>
                    ))}
                  </ContentCarousel>
                ) : null}
              </div>

              <div className="pt-5">
                <Link
                  href={activitiesCtaHref}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
                >
                  <span>{activitiesCtaLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
            ) : null}
          </div>
        </div>
      </section>
      ) : null}

      {/* 9. Consent-Verified Testimonials (hidden cleanly if 0 published) */}
      {showTestimonials && testimonials.length > 0 ? (
        <section className="border-b border-[#D8E3E1]/80 bg-[#EEF4F3]/30">
          <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
                {testimonialsEyebrow}
              </p>
              <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
                {testimonialsHeading}
              </h2>
              <p className="mt-2 text-sm text-[#4A5D5B]">
                {testimonialsSubheading}
              </p>
            </div>

            <ContentCarousel label="Family and community reflections" className="mt-8">
              {testimonials.map((item) => (
                <blockquote
                  key={item.id}
                  className="bsf-card-lift flex h-full min-h-56 flex-col justify-between rounded-xl border border-[#D8E3E1] bg-white/92 p-6 backdrop-blur-sm"
                >
                  <div>
                    <MessageSquareQuote
                      className="h-5 w-5 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <p className="mt-3 text-sm leading-relaxed text-[#1A2423]">
                      &ldquo;{item.quote}&rdquo;
                    </p>
                  </div>
                  <footer className="mt-4 border-t border-[#F1F5F9] pt-3 text-xs">
                    <span className="font-semibold text-[#1A2423]">
                      {item.authorDisplayName}
                    </span>
                    {item.relationLabel ? (
                      <span className="ml-1.5 text-[#4A5D5B]">
                        &middot; {item.relationLabel}
                      </span>
                    ) : null}
                  </footer>
                </blockquote>
              ))}
            </ContentCarousel>
          </div>
        </section>
      ) : null}

      {/* 10. Latest Announcements */}
      {showAnnouncements ? (
      <section className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
              {announcementsEyebrow}
            </p>
            <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
              {announcementsHeading}
            </h2>
          </div>

          <Link
            href={announcementsCtaHref}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
          >
            <span>{announcementsCtaLabel}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-8">
          {announcements.length === 0 ? (
            <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 text-sm text-[#4A5D5B]">
              No active announcements at the moment. Check the{" "}
              <Link
                href="/announcements"
                className="font-semibold text-[#1E5F5B] underline"
              >
                announcements page
              </Link>{" "}
              for upcoming awareness programmes and community updates.
            </div>
          ) : (
            <ContentCarousel label="Latest announcements">
              {announcements.map((item) => {
                const dateLabel = formatShortDate(
                  item.eventStartAt ?? item.publishedAt,
                );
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
                          <span>{item.announcementType.replace(/_/g, " ")}</span>
                        </span>
                        {item.isPinned ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200/70 bg-amber-100/90 px-2 py-0.5 text-[11px] font-semibold text-[#713F12]">
                            <Pin className="h-3 w-3" aria-hidden="true" />
                            <span>Pinned</span>
                          </span>
                        ) : null}
                      </div>

                      <h3 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-semibold text-white group-hover:text-[#DDF5F1]">
                        {item.title}
                      </h3>

                      <p className="text-sm leading-relaxed text-white/90">
                        {item.summary}
                      </p>
                    </div>

                    <div className="relative mt-5 flex items-center justify-between border-t border-white/25 pt-3 text-xs text-white/90">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{dateLabel ?? "Published notice"}</span>
                      </span>
                      <span className="font-semibold text-white group-hover:underline">
                        Read &rarr;
                      </span>
                    </div>
                  </Link>
                );
              })}
            </ContentCarousel>
          )}
        </div>
      </section>
      ) : null}
    </>
  );
}
