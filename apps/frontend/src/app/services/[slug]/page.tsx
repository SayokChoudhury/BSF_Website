import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BriefcaseMedical,
  ShieldCheck,
} from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { ContentCarousel } from "@/components/shared/ContentCarousel";
import {
  deferPrerenderOnOffline,
  getCachedServiceBySlug,
  getCachedServices,
  getServiceBySlugWithOptionalDraft,
} from "@/lib/cms-data";
import { getOptionalPreviewTokenForEntity } from "@/lib/preview-server";
import { getPublicSettings } from "@/lib/public-settings";
import { mediaFocusStyle } from "@/lib/media-focus";
import { buildPageMetadata } from "@/lib/seo";

interface ServiceDetailPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: ServiceDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const [settings, serviceResult] = await Promise.all([
    getPublicSettings(),
    getCachedServiceBySlug(slug),
  ]);

  if (!serviceResult.ok) {
    return buildPageMetadata({
      title: "Service Details",
      path: `/services/${slug}`,
      settings,
    });
  }

  return buildPageMetadata({
    title: serviceResult.data.title,
    description: serviceResult.data.shortSummary,
    path: `/services/${serviceResult.data.slug}`,
    ogImageUrl: serviceResult.data.coverMedia?.publicUrl ?? null,
    settings,
  });
}

async function ServiceDetailContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const previewToken = await getOptionalPreviewTokenForEntity("service", slug);
  const [serviceResult, allServicesResult] = await Promise.all([
    getServiceBySlugWithOptionalDraft(slug, previewToken),
    getCachedServices(),
  ]);

  if (!serviceResult.ok) {
    if (!serviceResult.isOffline) {
      notFound();
    }
    await deferPrerenderOnOffline(true);
    return (
      <div className="mx-auto max-w-[1200px] space-y-6 px-4 py-12 sm:px-6 lg:px-10">
        <Link
          href="/services"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to All Services</span>
        </Link>
        <BackendFallbackCard
          title="Programme details are temporarily unavailable"
          description="We are unable to load this programme right now. Please try again shortly or submit an enquiry for assistance."
        />
      </div>
    );
  }

  const service = serviceResult.data;
  const relatedServices = (
    allServicesResult.ok ? allServicesResult.data : []
  )
    .filter((item) => item.slug !== service.slug)

  return (
    <div>
      {/* Breadcrumb & Header */}
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 sm:py-14 lg:px-10">
          <nav aria-label="Breadcrumb" className="mb-5">
            <Link
              href="/services"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>All Rehabilitation Services</span>
            </Link>
          </nav>

          <div className="max-w-3xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
                <BriefcaseMedical
                  className="h-3.5 w-3.5 text-[#1E5F5B]"
                  aria-hidden="true"
                />
                <span>{service.category}</span>
              </span>

              {service.isClinical && service.clinicalReviewed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9E9E4] bg-white px-3.5 py-1 text-xs font-semibold text-[#1E5F5B]">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clinically Reviewed Programme</span>
                </span>
              ) : null}
            </div>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {service.title}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {service.shortSummary}
            </p>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <div className="mx-auto w-full min-w-0 max-w-[1200px] space-y-10 px-4 py-12 sm:px-6 lg:px-10">
        <div className="grid min-w-0 grid-cols-1 gap-8 lg:grid-cols-12">
          <article className="min-w-0 space-y-6 lg:col-span-8">
            {service.coverMedia ? (
              <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-[#D8E3E1] bg-[#EEF4F3]">
                <Image
                  src={service.coverMedia.publicUrl}
                  alt={service.coverMedia.altText || service.title}
                  fill
                  priority
                  sizes="(max-width: 1024px) 100vw, 760px"
                  className="object-cover"
                  style={mediaFocusStyle(service.coverMedia)}
                />
              </div>
            ) : null}

            <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
                Programme Overview
              </h2>
              <div className="mt-4 max-w-[68ch] whitespace-pre-line text-base leading-relaxed text-[#4A5D5B]">
                {service.description}
              </div>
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
                  <strong>Informational Notice:</strong> Programme suitability
                  and care planning are determined only after an individual
                  assessment by authorised personnel.
                </p>
              </div>
            </aside>
          </article>

          {/* Sidebar CTA */}
          <aside className="min-w-0 space-y-5 lg:col-span-4">
            <div className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                Interested in this programme?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#4A5D5B]">
                Reach out confidentially to discuss how this programme fits your
                or your loved one&apos;s needs and learn about next steps.
              </p>

              <div className="mt-5 space-y-3">
                <Link
                  href="/enquire"
                  className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-[#1E5F5B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
                >
                  <span>Enquire About This Service</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/process"
                  className="flex min-h-11 w-full items-center justify-center rounded-lg border border-[#1E5F5B] bg-white px-4 py-2.5 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#F8FAF9]"
                >
                  View Admission Process
                </Link>
              </div>
            </div>

            {relatedServices.length > 0 ? (
              <div className="rounded-xl border border-[#D8E3E1] bg-white p-6">
                <h2 className="font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]">
                  Other Programmes
                </h2>
                <ContentCarousel
                  label="Other programmes"
                  className="mt-3"
                  itemClassName="w-[82%] sm:w-[calc((100%-1.25rem)/2)]"
                >
                  {relatedServices.map((other) => (
                    <div key={other.id}>
                      <Link
                        href={`/services/${other.slug}`}
                        className="block rounded-lg border border-[#F1F5F9] bg-[#F8FAF9] p-3 text-sm transition-colors hover:border-[#D8E3E1] hover:bg-[#EEF4F3]"
                      >
                        <span className="font-semibold text-[#1A2423]">
                          {other.title}
                        </span>
                        <span className="mt-0.5 block text-xs text-[#4A5D5B]">
                          {other.category}
                        </span>
                      </Link>
                    </div>
                  ))}
                </ContentCarousel>
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  );
}

function ServiceDetailFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function ServiceDetailPage({ params }: ServiceDetailPageProps) {
  return (
    <Suspense fallback={<ServiceDetailFallback />}>
      <ServiceDetailContent params={params} />
    </Suspense>
  );
}
