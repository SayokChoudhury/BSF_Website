"use client";

import * as React from "react";
import Image from "next/image";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Images,
  Play,
  Video,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { mediaFocusStyle } from "@/lib/media-focus";
import { ContentCarousel } from "@/components/shared/ContentCarousel";
import type { GalleryCategory, GalleryItemView } from "@/types/api";

interface GalleryFilterTab {
  value: "" | GalleryCategory;
  label: string;
}

const GALLERY_TABS: readonly GalleryFilterTab[] = [
  { value: "", label: "All" },
  { value: "ACTIVITIES", label: "Activities" },
  { value: "AWARENESS", label: "Awareness" },
  { value: "EVENTS", label: "Events" },
  { value: "CELEBRATIONS", label: "Celebrations" },
  { value: "INFRASTRUCTURE", label: "Infrastructure" },
];

const CATEGORY_LABEL_MAP: Record<GalleryCategory, string> = {
  ACTIVITIES: "Activities",
  AWARENESS: "Awareness",
  EVENTS: "Events",
  CELEBRATIONS: "Celebrations",
  INFRASTRUCTURE: "Infrastructure",
};

function formatEventDate(iso: string | null): string | null {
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

interface GalleryClientViewProps {
  items: GalleryItemView[];
  initialCategory?: string;
  videoThumbnails?: Record<string, string>;
}

function VideoEmbedMediaCard({
  title,
  externalVideoUrl,
  thumbnailUrl,
}: {
  title: string;
  externalVideoUrl: string | null;
  thumbnailUrl?: string;
}) {
  const [thumbFailed, setThumbFailed] = React.useState(false);

  if (thumbnailUrl && !thumbFailed && externalVideoUrl) {
    return (
      <a
        href={externalVideoUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Watch ${title} (opens external video)`}
        className="group relative block aspect-[4/3] w-full overflow-hidden border-b border-[#D8E3E1] bg-[#1A2423]"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={thumbnailUrl}
          alt={title}
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          onError={() => setThumbFailed(true)}
          onLoad={(event) => {
            const img = event.currentTarget;
            if (
              thumbnailUrl.includes("i.ytimg.com") &&
              img.naturalWidth === 120 &&
              img.naturalHeight === 90
            ) {
              setThumbFailed(true);
            }
          }}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1A2423]/75 via-[#1A2423]/15 to-transparent" />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-white/95 text-[#144542] shadow-md transition-transform duration-200 group-hover:scale-105">
            <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
          </span>
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-white">
          <span>Watch Programme Video</span>
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </div>
      </a>
    );
  }

  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 border-b border-[#D8E3E1] bg-[#EEF4F3] p-6 text-center">
      <Video className="h-10 w-10 text-[#1E5F5B]" aria-hidden="true" />
      {externalVideoUrl ? (
        <a
          href={externalVideoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-xs font-semibold text-[#1E5F5B] hover:bg-[#F8FAF9]"
        >
          <span>Watch Programme Video</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      ) : null}
    </div>
  );
}

export function GalleryClientView({
  items,
  initialCategory = "",
  videoThumbnails = {},
}: GalleryClientViewProps) {
  const normalizedInitial = GALLERY_TABS.some(
    (tab) => tab.value === initialCategory.toUpperCase(),
  )
    ? (initialCategory.toUpperCase() as "" | GalleryCategory)
    : "";

  const [selectedCategory, setSelectedCategory] = React.useState<
    "" | GalleryCategory
  >(normalizedInitial);
  const [lightboxIndex, setLightboxIndex] = React.useState<number | null>(null);

  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const triggerButtonRef = React.useRef<HTMLButtonElement | null>(null);

  const filteredItems = React.useMemo(() => {
    if (!selectedCategory) return items;
    return items.filter((item) => item.category === selectedCategory);
  }, [items, selectedCategory]);

  const lightboxImages = React.useMemo(
    () =>
      filteredItems.filter(
        (item) => item.mediaType === "IMAGE" && item.media !== null,
      ),
    [filteredItems],
  );

  const activeLightboxItem =
    lightboxIndex !== null ? lightboxImages[lightboxIndex] ?? null : null;

  const closeLightbox = React.useCallback(() => {
    setLightboxIndex(null);
    requestAnimationFrame(() => {
      triggerButtonRef.current?.focus();
    });
  }, []);

  React.useEffect(() => {
    if (lightboxIndex === null) return;

    closeButtonRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLightbox();
      } else if (event.key === "ArrowRight" && lightboxImages.length > 1) {
        event.preventDefault();
        setLightboxIndex((prev) =>
          prev === null ? null : (prev + 1) % lightboxImages.length,
        );
      } else if (event.key === "ArrowLeft" && lightboxImages.length > 1) {
        event.preventDefault();
        setLightboxIndex((prev) =>
          prev === null
            ? null
            : (prev - 1 + lightboxImages.length) % lightboxImages.length,
        );
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [lightboxIndex, lightboxImages.length, closeLightbox]);

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = GALLERY_TABS[(index + 1) % GALLERY_TABS.length];
      setSelectedCategory(next.value);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      const prev =
        GALLERY_TABS[(index - 1 + GALLERY_TABS.length) % GALLERY_TABS.length];
      setSelectedCategory(prev.value);
    }
  }

  return (
    <div className="space-y-8">
      {/* Category Filter Tabs */}
      <div
        role="tablist"
        aria-label="Gallery categories"
        className="flex flex-wrap gap-2"
      >
        {GALLERY_TABS.map((tab, index) => {
          const isSelected = selectedCategory === tab.value;
          return (
            <button
              key={tab.label}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => {
                setSelectedCategory(tab.value);
                setLightboxIndex(null);
              }}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={cn(
                "inline-flex min-h-10 items-center rounded-full border px-4 py-1.5 text-sm font-medium transition-colors",
                isSelected
                  ? "border-[#1E5F5B] bg-[#1E5F5B] text-white"
                  : "border-[#D8E3E1] bg-white text-[#144542] hover:bg-[#EEF4F3]",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Gallery Grid */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-[#D8E3E1] bg-white p-10 text-center">
          <Images
            className="mx-auto h-10 w-10 text-[#1E5F5B]/50"
            aria-hidden="true"
          />
          <p className="mt-3 text-base font-medium text-[#1A2423]">
            {selectedCategory
              ? `No consent-approved items found under ${CATEGORY_LABEL_MAP[selectedCategory]}.`
              : "Consent-approved gallery photos and programme media will appear here once published."}
          </p>
        </div>
      ) : (
        <ContentCarousel label="Gallery items">
          {filteredItems.map((item) => {
            const eventDateLabel = formatEventDate(item.eventDate);
            const imageIdx =
              item.mediaType === "IMAGE" && item.media
                ? lightboxImages.findIndex((img) => img.id === item.id)
                : -1;

            return (
              <article
                key={item.id}
                className="flex h-full flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white"
              >
                {item.mediaType === "IMAGE" && item.media ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      triggerButtonRef.current = e.currentTarget;
                      setLightboxIndex(imageIdx >= 0 ? imageIdx : 0);
                    }}
                    aria-label={`Open full view of ${item.title}`}
                    className="group relative aspect-[4/3] w-full overflow-hidden border-b border-[#D8E3E1] bg-[#EEF4F3] text-left"
                  >
                    <Image
                      src={item.media.publicUrl}
                      alt={item.media.altText || item.title}
                      fill
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      className="object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      style={mediaFocusStyle(item.media)}
                    />
                  </button>
                ) : (
                  <VideoEmbedMediaCard
                    title={item.title}
                    externalVideoUrl={item.externalVideoUrl}
                    thumbnailUrl={
                      item.externalVideoUrl
                        ? videoThumbnails[item.externalVideoUrl]
                        : undefined
                    }
                  />
                )}

                <div className="flex flex-1 flex-col justify-between p-5">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center rounded-full bg-[#EEF4F3] px-2.5 py-0.5 text-xs font-semibold text-[#144542]">
                        {CATEGORY_LABEL_MAP[item.category]}
                      </span>
                      {eventDateLabel ? (
                        <span className="inline-flex items-center gap-1 text-xs text-[#4A5D5B]">
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                          <span>{eventDateLabel}</span>
                        </span>
                      ) : null}
                    </div>

                    <h2 className="font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]">
                      {item.title}
                    </h2>

                    {item.caption ? (
                      <p className="text-sm leading-relaxed text-[#4A5D5B]">
                        {item.caption}
                      </p>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </ContentCarousel>
      )}

      {/* Accessible Image Lightbox Modal */}
      {activeLightboxItem && activeLightboxItem.media ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gallery-lightbox-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/80 p-4 backdrop-blur-[2px]"
          onClick={closeLightbox}
        >
          <div
            className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#D8E3E1] bg-[#F8FAF9] px-5 py-3.5">
              <div className="min-w-0 pr-4">
                <span className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
                  {CATEGORY_LABEL_MAP[activeLightboxItem.category]}
                </span>
                <h2
                  id="gallery-lightbox-title"
                  className="truncate font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]"
                >
                  {activeLightboxItem.title}
                </h2>
              </div>

              <button
                ref={closeButtonRef}
                type="button"
                onClick={closeLightbox}
                aria-label="Close image preview"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#D8E3E1] bg-white text-[#1A2423] hover:bg-[#EEF4F3]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="relative flex h-[55vh] w-full items-center justify-center bg-[#1A2423]">
              <Image
                src={activeLightboxItem.media.publicUrl}
                alt={
                  activeLightboxItem.media.altText || activeLightboxItem.title
                }
                fill
                sizes="(max-width: 1024px) 100vw, 896px"
                className="object-contain"
              />

              {lightboxImages.length > 1 ? (
                <>
                  <button
                    type="button"
                    aria-label="Previous image"
                    onClick={() =>
                      setLightboxIndex((prev) =>
                        prev === null
                          ? 0
                          : (prev - 1 + lightboxImages.length) %
                            lightboxImages.length,
                      )
                    }
                    className="absolute left-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-[#1A2423] shadow hover:bg-white"
                  >
                    <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next image"
                    onClick={() =>
                      setLightboxIndex((prev) =>
                        prev === null ? 0 : (prev + 1) % lightboxImages.length,
                      )
                    }
                    className="absolute right-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-[#1A2423] shadow hover:bg-white"
                  >
                    <ChevronRight className="h-5 w-5" aria-hidden="true" />
                  </button>
                </>
              ) : null}
            </div>

            {activeLightboxItem.caption || activeLightboxItem.eventDate ? (
              <div className="border-t border-[#D8E3E1] bg-white px-5 py-3.5 text-sm text-[#4A5D5B]">
                {activeLightboxItem.caption ? (
                  <p>{activeLightboxItem.caption}</p>
                ) : null}
                {activeLightboxItem.eventDate ? (
                  <p className="mt-1 text-xs text-[#4A5D5B]">
                    {formatEventDate(activeLightboxItem.eventDate)}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
