import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Compass } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
  deferPrerenderOnOffline,
  getCachedPage,
  getPageWithOptionalDraft,
  getSectionString,
  getSectionStringArray,
  indexVisibleSections,
  resolveSafeCtaHref,
} from "@/lib/cms-data";
import { getOptionalPreviewToken } from "@/lib/preview-server";
import { getPublicSettings } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";

const DEFAULT_DISCLAIMER =
  "Informational Overview Only: This process outline is provided for general guidance and does not substitute for an individual medical or clinical assessment by authorised personnel.";

const DEFAULT_PROCESS_STEPS = [
  "Initial enquiry",
  "Preliminary discussion",
  "Assessment by authorised personnel",
  "Admission-related procedures",
  "Individualised rehabilitation planning",
  "Counselling and recovery support",
  "Family engagement",
  "Discharge planning and follow-up (where available)",
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const [settings, processResult] = await Promise.all([
    getPublicSettings(),
    getCachedPage("process"),
  ]);

  const page = processResult.ok ? processResult.data : null;
  return buildPageMetadata({
    title: page?.seoTitle ?? "Rehabilitation Process",
    description:
      page?.seoDescription ??
      "Step-by-step overview of how enquiries, assessment, rehabilitation planning, and family engagement work at Bolpur Shanti Foundation.",
    path: "/process",
    settings,
  });
}

async function ProcessContent() {
  const previewToken = await getOptionalPreviewToken();
  const [settings, processResult] = await Promise.all([
    getPublicSettings(),
    getPageWithOptionalDraft("process", previewToken),
  ]);

  const processPage = processResult.ok ? processResult.data : null;
  const sections = indexVisibleSections(processPage?.sections);
  const useFallbackSections = processPage === null;
  const heroSection = sections.get("hero");
  const stepsSection = sections.get("steps");
  const ctaSection = sections.get("cta");

  const showSteps = useFallbackSections || Boolean(stepsSection);
  const showCta = useFallbackSections || Boolean(ctaSection);

  const heroBadge = getSectionString(
    heroSection?.bodyJson,
    "badgeText",
    "Admission & Care Pathway",
  );
  const heroHeading =
    heroSection?.heading?.trim() ||
    processPage?.title ||
    "Rehabilitation Process";
  const heroSubheading =
    heroSection?.subheading?.trim() ||
    stepsSection?.subheading?.trim() ||
    "Clear, supportive guidance for individuals and families";

  const sectionHeading =
    stepsSection?.heading?.trim() || "Our General Rehabilitation Journey";
  const disclaimerText = getSectionString(
    stepsSection?.bodyJson,
    "disclaimer",
    DEFAULT_DISCLAIMER,
  );
  const cmsSteps = getSectionStringArray(stepsSection?.bodyJson, "steps");
  const resolvedSteps =
    cmsSteps.length > 0 ? cmsSteps : [...DEFAULT_PROCESS_STEPS];

  const ctaHeading = ctaSection?.heading?.trim() || "Ready to take Stage 1?";
  const ctaBody = getSectionString(
    ctaSection?.bodyJson,
    "content",
    `Submit a confidential admission or counselling enquiry to speak with ${settings.site_identity.name} staff. No sensitive medical history or ID documents are collected in the online enquiry form.`,
  );
  const ctaPrimaryLabel = getSectionString(
    ctaSection?.bodyJson,
    "primaryCtaLabel",
    "Start Confidential Enquiry",
  );
  const ctaPrimaryHref = resolveSafeCtaHref(
    getSectionString(ctaSection?.bodyJson, "primaryCtaHref", "/enquire"),
    "/enquire",
  );
  const ctaSecondaryLabel = getSectionString(
    ctaSection?.bodyJson,
    "secondaryCtaLabel",
    "Read Admissions FAQs",
  );
  const ctaSecondaryHref = resolveSafeCtaHref(
    getSectionString(ctaSection?.bodyJson, "secondaryCtaHref", "/faq"),
    "/faq",
  );

  const isOffline = !processResult.ok && processResult.isOffline;
  await deferPrerenderOnOffline(isOffline);

  return (
    <div className="bg-[#F8FAF9]">
      {/* Page Hero */}
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/60 to-[#F8FAF9]/40 backdrop-blur-[1px]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Compass
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>{heroBadge}</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {heroHeading}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {heroSubheading}
            </p>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1200px] space-y-10 px-4 py-12 sm:px-6 lg:px-10">
        {isOffline ? (
          <BackendFallbackCard
            title="Live CMS process copy is temporarily unavailable"
            description="Displaying our standard 8-stage guidance outline while the backend connection recovers."
          />
        ) : null}

        {/* Mandatory Informational & Medical Assessment Disclaimer & Numbered Stages */}
        {showSteps ? (
          <>
            <aside
              role="note"
              aria-label="Medical assessment disclaimer"
              className="rounded-xl border border-[#FDE68A] bg-[#FEF3C7] p-5 text-[#92400E] sm:p-6"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-[#92400E]"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-[family-name:var(--font-plus-jakarta)] text-sm font-bold tracking-wide uppercase">
                    Important Informational Disclaimer
                  </p>
                  <p className="max-w-[75ch] text-sm leading-relaxed text-[#78350F]">
                    {disclaimerText}
                  </p>
                </div>
              </div>
            </aside>

            <section
              aria-labelledby="process-stages-heading"
              className="space-y-6"
            >
              <div>
                <h2
                  id="process-stages-heading"
                  className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423]"
                >
                  {sectionHeading}
                </h2>
                <p className="mt-1 text-sm text-[#4A5D5B]">
                  {resolvedSteps.length} structured stages from initial
                  confidential contact through ongoing follow-up where
                  available.
                </p>
              </div>

              <ol className="grid gap-4 md:grid-cols-2">
                {resolvedSteps.map((stepLabel, index) => (
                  <li
                    key={`${index + 1}-${stepLabel}`}
                    className="flex items-start gap-4 rounded-xl border border-[#D8E3E1] bg-white p-5 sm:p-6"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#B9E9E4] bg-[#EEF4F3] font-[family-name:var(--font-plus-jakarta)] text-sm font-bold text-[#144542]"
                    >
                      {index + 1}
                    </span>
                    <div className="space-y-1">
                      <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
                        Stage {index + 1}
                      </p>
                      <p className="font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#1A2423]">
                        {stepLabel}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          </>
        ) : null}

        {/* Next Step CTA */}
        {showCta ? (
        <section className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6 sm:p-8">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl space-y-1.5">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423] sm:text-2xl">
                {ctaHeading}
              </h2>
              <p className="text-sm leading-relaxed text-[#4A5D5B]">
                {ctaBody}
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <Link
                href={ctaPrimaryHref}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
              >
                <span>{ctaPrimaryLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href={ctaSecondaryHref}
                className="inline-flex min-h-11 items-center rounded-lg border border-[#1E5F5B] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#F8FAF9]"
              >
                {ctaSecondaryLabel}
              </Link>
            </div>
          </div>
        </section>
        ) : null}
      </div>
    </div>
  );
}

function ProcessFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="h-48 animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function ProcessPage() {
  return (
    <Suspense fallback={<ProcessFallback />}>
      <ProcessContent />
    </Suspense>
  );
}
