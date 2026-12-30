import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Calendar, Megaphone, Pin } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { RichTextContent } from "@/components/shared/RichTextContent";
import {
  deferPrerenderOnOffline,
  getAnnouncementBySlugWithOptionalDraft,
  getCachedAnnouncementBySlug,
} from "@/lib/cms-data";
import { getOptionalPreviewTokenForEntity } from "@/lib/preview-server";
import { getPublicSettings } from "@/lib/public-settings";
import { mediaFocusStyle } from "@/lib/media-focus";
import { buildPageMetadata } from "@/lib/seo";

interface AnnouncementDetailPageProps {
  params: Promise<{ slug: string }>;
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "long",
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: AnnouncementDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const [settings, result] = await Promise.all([
    getPublicSettings(),
    getCachedAnnouncementBySlug(slug),
  ]);

  if (!result.ok) {
    return buildPageMetadata({
      title: "Announcement",
      path: `/announcements/${slug}`,
      settings,
    });
  }

  return buildPageMetadata({
    title: result.data.title,
    description: result.data.summary,
    path: `/announcements/${result.data.slug}`,
    ogImageUrl: result.data.coverMedia?.publicUrl ?? null,
    type: "article",
    settings,
  });
}

async function AnnouncementDetailContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const previewToken = await getOptionalPreviewTokenForEntity(
    "announcement",
    slug,
  );
  const result = await getAnnouncementBySlugWithOptionalDraft(
    slug,
    previewToken,
  );

  if (!result.ok) {
    if (!result.isOffline) {
      notFound();
    }
    await deferPrerenderOnOffline(true);
    return (
      <div className="mx-auto max-w-[1200px] space-y-6 px-4 py-12 sm:px-6 lg:px-10">
        <Link
          href="/announcements"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to All Announcements</span>
        </Link>
        <BackendFallbackCard
          title="Announcement details are temporarily unavailable"
          description="We are unable to load this announcement right now. Please try again shortly."
        />
      </div>
    );
  }

  const item = result.data;
  const publishedLabel = formatDate(item.publishedAt);
  const eventLabel = formatDate(item.eventStartAt);

  return (
    <div>
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 sm:py-14 lg:px-10">
          <nav aria-label="Breadcrumb" className="mb-5">
            <Link
              href="/announcements"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>All Announcements</span>
            </Link>
          </nav>

          <div className="max-w-3xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
                <Megaphone
                  className="h-3.5 w-3.5 text-[#1E5F5B]"
                  aria-hidden="true"
                />
                <span>{item.announcementType.replace(/_/g, " ")}</span>
              </span>
              {item.isPinned ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-3 py-1 text-xs font-semibold text-[#92400E]">
                  <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pinned Notice</span>
                </span>
              ) : null}
            </div>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {item.title}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {item.summary}
            </p>

            <div className="flex flex-wrap gap-4 text-xs text-[#4A5D5B]">
              {eventLabel ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#144542]">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Programme Date: {eventLabel}</span>
                </span>
              ) : null}
              {publishedLabel ? (
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Published: {publishedLabel}</span>
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
        <article className="mx-auto max-w-3xl space-y-6">
          {item.coverMedia ? (
            <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-[#D8E3E1] bg-[#EEF4F3]">
              <Image
                src={item.coverMedia.publicUrl}
                alt={item.coverMedia.altText || item.title}
                fill
                priority
                sizes="(max-width: 768px) 100vw, 768px"
                className="object-cover"
                style={mediaFocusStyle(item.coverMedia)}
              />
            </div>
          ) : null}

          <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
            <RichTextContent content={item.body} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6">
            <p className="text-sm font-medium text-[#1A2423]">
              Have questions about this notice or programme?
            </p>
            <Link
              href="/enquire"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#2A7B76]"
            >
              <span>Enquire Confidentially</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}

function AnnouncementDetailFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="mx-auto h-64 max-w-3xl animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function AnnouncementDetailPage({
  params,
}: AnnouncementDetailPageProps) {
  return (
    <Suspense fallback={<AnnouncementDetailFallback />}>
      <AnnouncementDetailContent params={params} />
    </Suspense>
  );
}
