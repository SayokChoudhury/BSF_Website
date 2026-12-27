import { Suspense } from "react";
import type { Metadata } from "next";
import { Images } from "lucide-react";
import { GalleryClientView } from "@/components/gallery/GalleryClientView";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { deferPrerenderOnOffline, getCachedGallery } from "@/lib/cms-data";
import { getPublicSettings } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";
import { resolveVideoThumbnailsMap } from "@/lib/video-thumbnail";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildPageMetadata({
    title: "Activity & Campus Gallery",
    description:
      "Consent-verified photos and highlights from Bolpur Shanti Foundation awareness camps, activities, and campus facilities.",
    path: "/gallery",
    settings,
  });
}

async function GalleryContent({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const [resolvedParams, galleryResult] = await Promise.all([
    searchParams,
    getCachedGallery(),
  ]);

  const isOffline = !galleryResult.ok && galleryResult.isOffline;
  await deferPrerenderOnOffline(isOffline);
  const items = galleryResult.ok ? galleryResult.data : [];
  const videoThumbnails = await resolveVideoThumbnailsMap(
    items
      .filter((item) => item.mediaType === "VIDEO_EMBED")
      .map((item) => item.externalVideoUrl),
  );

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      {isOffline ? (
        <BackendFallbackCard
          title="Gallery is temporarily unavailable"
          description="We are unable to load gallery items right now. Please check back shortly or contact our office."
        />
      ) : (
        <GalleryClientView
          items={items}
          initialCategory={resolvedParams.category ?? ""}
          videoThumbnails={videoThumbnails}
        />
      )}
    </div>
  );
}

function GalleryFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
      </div>
    </div>
  );
}

export default function GalleryPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  return (
    <div>
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Images
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>Consent-Verified Media</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Activities &amp; Campus Gallery
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Explore moments from our journey, featuring community awareness
              initiatives, centre activities, special events, and glimpses of
              the positive change we strive to create through recovery and compassion.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<GalleryFallback />}>
        <GalleryContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
