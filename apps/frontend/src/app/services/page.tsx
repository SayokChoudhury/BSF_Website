import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BriefcaseMedical, ShieldCheck } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { ContentCarousel } from "@/components/shared/ContentCarousel";
import { deferPrerenderOnOffline, getCachedServices } from "@/lib/cms-data";
import { getPublicSettings } from "@/lib/public-settings";
import { mediaFocusStyle } from "@/lib/media-focus";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildPageMetadata({
    title: "Rehabilitation Services",
    description:
      "Explore structured rehabilitation, counselling, family support, and recovery programmes at Bolpur Shanti Foundation.",
    path: "/services",
    settings,
  });
}

interface ServicesPageProps {
  searchParams: Promise<{ category?: string }>;
}

async function ServicesListContent({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const resolvedSearchParams = await searchParams;
  const activeCategory = resolvedSearchParams.category?.trim() ?? "";

  const [allServicesResult, filteredResult] = await Promise.all([
    getCachedServices(),
    activeCategory ? getCachedServices(activeCategory) : Promise.resolve(null),
  ]);

  const activeResult = filteredResult ?? allServicesResult;
  const isOffline = !activeResult.ok && activeResult.isOffline;
  await deferPrerenderOnOffline(isOffline);
  const allServices = allServicesResult.ok ? allServicesResult.data : [];
  const displayedServices = activeResult.ok ? activeResult.data : [];

  const categories = Array.from(
    new Set(allServices.map((item) => item.category.trim()).filter(Boolean)),
  );

  return (
    <div className="mx-auto max-w-[1200px] space-y-8 px-4 py-12 sm:px-6 lg:px-10">
      {/* Category Filters */}
      {categories.length > 0 ? (
        <nav
          aria-label="Filter services by category"
          className="flex flex-wrap gap-2"
        >
          <Link
            href="/services"
            className={`inline-flex min-h-10 items-center rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
              activeCategory === ""
                ? "border-[#1E5F5B] bg-[#1E5F5B] text-white"
                : "border-[#D8E3E1] bg-white text-[#144542] hover:bg-[#EEF4F3]"
            }`}
          >
            All Programmes
          </Link>
          {categories.map((category) => {
            const isSelected =
              category.toLowerCase() === activeCategory.toLowerCase();
            return (
              <Link
                key={category}
                href={`/services?category=${encodeURIComponent(category)}`}
                className={`inline-flex min-h-10 items-center rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                  isSelected
                    ? "border-[#1E5F5B] bg-[#1E5F5B] text-white"
                    : "border-[#D8E3E1] bg-white text-[#144542] hover:bg-[#EEF4F3]"
                }`}
              >
                {category}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {/* Services Grid / Fallback */}
      {isOffline ? (
        <BackendFallbackCard
          title="Services directory is temporarily unavailable"
          description="We could not retrieve our published programmes right now. You can submit a confidential enquiry and our Bolpur team will provide full programme guidance."
        />
      ) : displayedServices.length === 0 ? (
        <div className="rounded-xl border border-[#D8E3E1] bg-white p-8 text-center">
          <p className="text-base font-medium text-[#1A2423]">
            {activeCategory
              ? `No published services found under "${activeCategory}".`
              : "Published rehabilitation and counselling services will appear here once added in the Admin Portal."}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            {activeCategory ? (
              <Link
                href="/services"
                className="inline-flex min-h-11 items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-4 py-2 text-sm font-semibold text-[#144542] hover:bg-[#EEF4F3]"
              >
                Show All Programmes
              </Link>
            ) : null}
            <Link
              href="/enquire"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#2A7B76]"
            >
              <span>Submit a Confidential Enquiry</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <ContentCarousel label="Rehabilitation services">
          {displayedServices.map((service) => (
            <Link
              key={service.id}
              href={`/services/${service.slug}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white transition-shadow hover:shadow-[0_4px_20px_-2px_rgba(26,36,35,0.06)]"
            >
              {service.coverMedia ? (
                <div className="relative h-48 w-full overflow-hidden border-b border-[#D8E3E1] bg-[#EEF4F3]">
                  <Image
                    src={service.coverMedia.publicUrl}
                    alt={service.coverMedia.altText || service.title}
                    fill
                    sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    className="object-cover"
                    style={mediaFocusStyle(service.coverMedia)}
                  />
                </div>
              ) : null}

              <div className="flex flex-1 flex-col justify-between p-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4F3] px-3 py-1 text-xs font-semibold text-[#144542]">
                      <BriefcaseMedical
                        className="h-3.5 w-3.5 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <span>{service.category}</span>
                    </span>
                    {service.isClinical && service.clinicalReviewed ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#B9E9E4] bg-[#F8FAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E5F5B]">
                        <ShieldCheck
                          className="h-3 w-3"
                          aria-hidden="true"
                        />
                        <span>Clinically Reviewed</span>
                      </span>
                    ) : null}
                  </div>

                  <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-semibold text-[#1A2423] group-hover:text-[#1E5F5B]">
                    {service.title}
                  </h2>

                  <p className="text-sm leading-relaxed text-[#4A5D5B]">
                    {service.shortSummary}
                  </p>
                </div>

                <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] group-hover:underline">
                  <span>View Programme Details</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
            </Link>
          ))}
        </ContentCarousel>
      )}

      {/* Enquiry CTA */}
      <section className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6 sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-1.5">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              Need guidance choosing the right programme?
            </h2>
            <p className="text-sm leading-relaxed text-[#4A5D5B]">
              Speak confidentially with our intake and counselling team to
              understand which support pathway fits your or your family
              member&apos;s situation.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/enquire"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
            >
              <span>Enquire Confidentially</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/process"
              className="inline-flex min-h-11 items-center rounded-lg border border-[#1E5F5B] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#F8FAF9]"
            >
              Admission Process
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

function ServicesFallback() {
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

export default function ServicesPage({ searchParams }: ServicesPageProps) {
  return (
    <div>
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <BriefcaseMedical
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>Verified Support Programmes</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Our Rehabilitation &amp; Support Services
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Structured de-addiction programmes, counselling, family guidance,
              and recovery support in Bolpur, Birbhum.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<ServicesFallback />}>
        <ServicesListContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
