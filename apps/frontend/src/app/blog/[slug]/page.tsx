import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { RichTextContent } from "@/components/shared/RichTextContent";
import {
  deferPrerenderOnOffline,
  getBlogArticleBySlugWithOptionalDraft,
  getCachedBlogArticleBySlug,
} from "@/lib/cms-data";
import { getOptionalPreviewTokenForEntity } from "@/lib/preview-server";
import { getPublicSettings } from "@/lib/public-settings";
import { mediaFocusStyle } from "@/lib/media-focus";
import { buildPageMetadata } from "@/lib/seo";

interface BlogArticlePageProps {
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
}: BlogArticlePageProps): Promise<Metadata> {
  const { slug } = await params;
  const [settings, result] = await Promise.all([
    getPublicSettings(),
    getCachedBlogArticleBySlug(slug),
  ]);

  if (!result.ok) {
    return buildPageMetadata({
      title: "Recovery Article",
      path: `/blog/${slug}`,
      settings,
    });
  }

  const article = result.data;
  return buildPageMetadata({
    title: article.seoTitle ?? article.title,
    description: article.seoDescription ?? article.excerpt,
    path: `/blog/${article.slug}`,
    ogImageUrl: article.coverMedia?.publicUrl ?? null,
    type: "article",
    settings,
  });
}

async function BlogArticleContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const previewToken = await getOptionalPreviewTokenForEntity("blog", slug);
  const result = await getBlogArticleBySlugWithOptionalDraft(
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
          href="/blog"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to All Articles</span>
        </Link>
        <BackendFallbackCard
          title="Article is temporarily unavailable"
          description="We are unable to load this article right now. Please try again shortly."
        />
      </div>
    );
  }

  const article = result.data;
  const publishedLabel = formatDate(article.publishedAt);

  return (
    <div>
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 sm:py-14 lg:px-10">
          <nav aria-label="Breadcrumb" className="mb-5">
            <Link
              href="/blog"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>All Recovery Articles</span>
            </Link>
          </nav>

          <div className="max-w-3xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
                {article.topic}
              </span>

              {article.medicallyReviewed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9E9E4] bg-white px-3.5 py-1 text-xs font-semibold text-[#1E5F5B]">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    Professionally Reviewed
                    {article.reviewerName ? ` Â· ${article.reviewerName}` : ""}
                  </span>
                </span>
              ) : null}
            </div>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {article.title}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {article.excerpt}
            </p>

            <div className="flex flex-wrap gap-4 text-xs text-[#4A5D5B]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#1A2423]">
                <UserRound className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
                <span>{article.authorName}</span>
              </span>
              {publishedLabel ? (
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{publishedLabel}</span>
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
        <article className="mx-auto max-w-3xl space-y-6">
          {article.coverMedia ? (
            <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-[#D8E3E1] bg-[#EEF4F3]">
              <Image
                src={article.coverMedia.publicUrl}
                alt={article.coverMedia.altText || article.title}
                fill
                priority
                sizes="(max-width: 768px) 100vw, 768px"
                className="object-cover"
                style={mediaFocusStyle(article.coverMedia)}
              />
            </div>
          ) : null}

          <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
            <RichTextContent content={article.content} />
          </div>

          <aside
            role="note"
            className="rounded-xl border border-[#FDE68A] bg-[#FEF3C7] p-5 text-sm text-[#92400E]"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0"
                aria-hidden="true"
              />
              <p className="leading-relaxed text-[#78350F]">
                <strong>Educational Disclaimer:</strong> This article is
                intended for public education and family awareness only and does
                not replace an individual medical or clinical assessment.
              </p>
            </div>
          </aside>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6">
            <div className="space-y-1">
              <p className="font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]">
                Looking for support for yourself or a loved one?
              </p>
              <p className="text-sm text-[#4A5D5B]">
                Speak confidentially with our Bolpur counselling and intake team.
              </p>
            </div>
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

function BlogArticleFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="mx-auto h-64 max-w-3xl animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function BlogArticlePage({ params }: BlogArticlePageProps) {
  return (
    <Suspense fallback={<BlogArticleFallback />}>
      <BlogArticleContent params={params} />
    </Suspense>
  );
}
