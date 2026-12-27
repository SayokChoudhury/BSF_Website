import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Newspaper,
  Search,
  ShieldCheck,
} from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { deferPrerenderOnOffline, getCachedBlogArticles } from "@/lib/cms-data";
import { getPublicSettings } from "@/lib/public-settings";
import { mediaFocusStyle } from "@/lib/media-focus";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildPageMetadata({
    title: "Recovery & Awareness Articles",
    description:
      "Educational articles on addiction recovery, family support, and counselling guidance from Bolpur Shanti Foundation.",
    path: "/blog",
    settings,
  });
}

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

function buildBlogHref(page: number, topic: string, search: string): string {
  const qs = new URLSearchParams();
  if (topic) qs.set("topic", topic);
  if (search) qs.set("search", search);
  if (page > 1) qs.set("page", String(page));
  const suffix = qs.toString();
  return suffix ? `/blog?${suffix}` : "/blog";
}

async function BlogListContent({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; topic?: string; search?: string }>;
}) {
  const resolved = await searchParams;
  const page = Math.max(1, Number(resolved.page) || 1);
  const activeTopic = resolved.topic?.trim() ?? "";
  const activeSearch = resolved.search?.trim() ?? "";

  const [allForTopicsResult, articlesResult] = await Promise.all([
    getCachedBlogArticles({ page: 1, limit: 50 }),
    getCachedBlogArticles({
      page,
      limit: 9,
      ...(activeTopic ? { topic: activeTopic } : {}),
      ...(activeSearch ? { search: activeSearch } : {}),
    }),
  ]);

  const isOffline = !articlesResult.ok && articlesResult.isOffline;
  await deferPrerenderOnOffline(isOffline);
  const allTopics = Array.from(
    new Set(
      (allForTopicsResult.ok ? allForTopicsResult.data : [])
        .map((a) => a.topic.trim())
        .filter(Boolean),
    ),
  );
  const articles = articlesResult.ok ? articlesResult.data : [];
  const meta = articlesResult.ok
    ? articlesResult.meta ?? {
        page: 1,
        limit: 9,
        total: articles.length,
        totalPages: 1,
      }
    : { page: 1, limit: 9, total: 0, totalPages: 1 };

  return (
    <div className="mx-auto max-w-[1200px] space-y-8 px-4 py-12 sm:px-6 lg:px-10">
      {/* Search & Topic Filters */}
      <div className="space-y-4 rounded-xl border border-[#D8E3E1] bg-white p-5">
        <form
          method="GET"
          action="/blog"
          className="flex flex-col gap-3 sm:flex-row"
        >
          {activeTopic ? (
            <input type="hidden" name="topic" value={activeTopic} />
          ) : null}
          <label htmlFor="blog-search-input" className="sr-only">
            Search articles
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
              aria-hidden="true"
            />
            <input
              id="blog-search-input"
              name="search"
              type="search"
              defaultValue={activeSearch}
              placeholder="Search articles by title, topic, or keyword..."
              className="h-11 w-full rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] pr-4 pl-10 text-sm text-[#1A2423] placeholder:text-[#4A5D5B] focus:border-[#1E5F5B] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15"
            />
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#1E5F5B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#2A7B76]"
            >
              Search
            </button>
            {activeSearch || activeTopic ? (
              <Link
                href="/blog"
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-4 py-2 text-sm font-medium text-[#144542] hover:bg-[#EEF4F3]"
              >
                Reset
              </Link>
            ) : null}
          </div>
        </form>

        {allTopics.length > 0 ? (
          <nav
            aria-label="Filter articles by topic"
            className="flex flex-wrap gap-2 pt-1"
          >
            <Link
              href={buildBlogHref(1, "", activeSearch)}
              className={`inline-flex min-h-9 items-center rounded-full border px-3.5 py-1 text-xs font-semibold transition-colors ${
                activeTopic === ""
                  ? "border-[#1E5F5B] bg-[#1E5F5B] text-white"
                  : "border-[#D8E3E1] bg-[#F8FAF9] text-[#144542] hover:bg-[#EEF4F3]"
              }`}
            >
              All Topics
            </Link>
            {allTopics.map((topic) => {
              const selected =
                topic.toLowerCase() === activeTopic.toLowerCase();
              return (
                <Link
                  key={topic}
                  href={buildBlogHref(1, topic, activeSearch)}
                  className={`inline-flex min-h-9 items-center rounded-full border px-3.5 py-1 text-xs font-semibold transition-colors ${
                    selected
                      ? "border-[#1E5F5B] bg-[#1E5F5B] text-white"
                      : "border-[#D8E3E1] bg-[#F8FAF9] text-[#144542] hover:bg-[#EEF4F3]"
                  }`}
                >
                  {topic}
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>

      {/* Articles Grid */}
      {isOffline ? (
        <BackendFallbackCard
          title="Articles are temporarily unavailable"
          description="We are unable to load recovery awareness articles right now. Please try again shortly."
        />
      ) : articles.length === 0 ? (
        <div className="rounded-xl border border-[#D8E3E1] bg-white p-10 text-center">
          <BookOpen
            className="mx-auto h-10 w-10 text-[#1E5F5B]/50"
            aria-hidden="true"
          />
          <p className="mt-3 text-base font-medium text-[#1A2423]">
            {activeTopic || activeSearch
              ? "No published articles match your current filter."
              : "Educational awareness articles will appear here once published."}
          </p>
          {activeTopic || activeSearch ? (
            <Link
              href="/blog"
              className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-4 py-2 text-sm font-semibold text-[#144542] hover:bg-[#EEF4F3]"
            >
              Clear Filters
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {articles.map((article) => {
            const publishedLabel = formatDate(article.publishedAt);
            return (
              <Link
                key={article.id}
                href={`/blog/${article.slug}`}
                className="group flex flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white transition-shadow hover:shadow-[0_4px_20px_-2px_rgba(26,36,35,0.06)]"
              >
                {article.coverMedia ? (
                  <div className="relative h-44 w-full overflow-hidden border-b border-[#D8E3E1] bg-[#EEF4F3]">
                    <Image
                      src={article.coverMedia.publicUrl}
                      alt={article.coverMedia.altText || article.title}
                      fill
                      sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      className="object-cover"
                      style={mediaFocusStyle(article.coverMedia)}
                    />
                  </div>
                ) : null}

                <div className="flex flex-1 flex-col justify-between p-6">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-full bg-[#EEF4F3] px-2.5 py-0.5 text-xs font-semibold text-[#144542]">
                        {article.topic}
                      </span>
                      {article.medicallyReviewed ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#B9E9E4] bg-[#F8FAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E5F5B]">
                          <ShieldCheck
                            className="h-3 w-3"
                            aria-hidden="true"
                          />
                          <span>Professionally Reviewed</span>
                        </span>
                      ) : null}
                    </div>

                    <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423] group-hover:text-[#1E5F5B]">
                      {article.title}
                    </h2>

                    <p className="text-sm leading-relaxed text-[#4A5D5B]">
                      {article.excerpt}
                    </p>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-[#F1F5F9] pt-3 text-xs text-[#4A5D5B]">
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{publishedLabel ?? article.authorName}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#1E5F5B] group-hover:underline">
                      <span>Read Article</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {meta.totalPages > 1 ? (
        <nav
          aria-label="Blog pagination"
          className="flex items-center justify-between border-t border-[#D8E3E1] pt-6 text-sm text-[#4A5D5B]"
        >
          <span>
            Page {meta.page} of {meta.totalPages}
          </span>
          <div className="flex items-center gap-2">
            {meta.page > 1 ? (
              <Link
                href={buildBlogHref(meta.page - 1, activeTopic, activeSearch)}
                className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-[#D8E3E1] bg-white px-3.5 py-2 font-semibold text-[#144542] hover:bg-[#EEF4F3]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous</span>
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={buildBlogHref(meta.page + 1, activeTopic, activeSearch)}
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

function BlogListFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="grid gap-6 md:grid-cols-3">
        <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
      </div>
    </div>
  );
}

export default function BlogPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; topic?: string; search?: string }>;
}) {
  return (
    <div>
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Newspaper
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>Awareness &amp; Recovery Guides</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Recovery Education &amp; Family Resources
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Responsible, stigma-free reading for individuals and families
              navigating addiction, counselling, and long-term recovery.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<BlogListFallback />}>
        <BlogListContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
