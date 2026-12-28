import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  BriefcaseMedical,
  CheckCircle2,
  ShieldCheck,
} from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
  getSectionString,
  getSectionStringArray,
  resolveSafeCtaHref,
} from "@/lib/cms-data";
import type { PageSectionView, ServiceView } from "@/types/api";
import { mediaFocusStyle } from "@/lib/media-focus";
import { ContentCarousel } from "@/components/shared/ContentCarousel";

interface HomeServicesAndApproachProps {
  services: ServiceView[];
  servicesUnavailable: boolean;
  servicesSection?: PageSectionView;
  whyChooseUsSection?: PageSectionView;
  awarenessSection?: PageSectionView;
  showServices?: boolean;
  showWhyChooseUs?: boolean;
  showAwareness?: boolean;
}

const DEFAULT_PRINCIPLES = [
  {
    title: "Confidentiality First",
    description:
      "Every admission enquiry and family conversation is treated with strict privacy and dignity.",
  },
  {
    title: "Structured Recovery Routine",
    description:
      "Clear daily guidance, supportive counselling, and steady rehabilitation milestones.",
  },
  {
    title: "Family Involvement",
    description:
      "Educating parents, spouses, and guardians on addiction and sustainable long-term support.",
  },
  {
    title: "Honest & Ethical Guidance",
    description:
      "Transparent communication without exaggerated claims, grounded in individual assessment.",
  },
] as const;

export function HomeServicesAndApproach({
  services,
  servicesUnavailable,
  servicesSection,
  whyChooseUsSection,
  awarenessSection,
  showServices = true,
  showWhyChooseUs = true,
  showAwareness = true,
}: HomeServicesAndApproachProps) {
  const featuredServices = services;

  const servicesEyebrow = getSectionString(
    servicesSection?.bodyJson,
    "eyebrow",
    "Programmes & Care",
  );
  const servicesHeading =
    servicesSection?.heading?.trim() || "Rehabilitation Services Overview";
  const servicesSubheading =
    servicesSection?.subheading?.trim() ||
    "Explore our verified support programmes, counselling sessions, and recovery pathways.";
  const servicesCtaLabel = getSectionString(
    servicesSection?.bodyJson,
    "ctaLabel",
    "View All Services",
  );
  const servicesCtaHref = resolveSafeCtaHref(
    getSectionString(servicesSection?.bodyJson, "ctaHref", "/services"),
    "/services",
  );

  const whyEyebrow = getSectionString(
    whyChooseUsSection?.bodyJson,
    "eyebrow",
    "Our Standards",
  );
  const whyHeading =
    whyChooseUsSection?.heading?.trim() || "Why Families Trust Our Approach";
  const whySubheading =
    whyChooseUsSection?.subheading?.trim() ||
    "Calm, structured care designed to reduce fear and support lasting recovery.";
  const customPrinciples = getSectionStringArray(
    whyChooseUsSection?.bodyJson,
    "points",
  );

  const awarenessEyebrow =
    awarenessSection?.subheading?.trim() || "Education & Family Guidance";
  const awarenessHeading =
    awarenessSection?.heading?.trim() ||
    "Understanding Recovery & Family Support";
  const awarenessBody = getSectionString(
    awarenessSection?.bodyJson,
    "content",
    "Addiction is a complex health and behavioural challenge—not a personal failing. Reliable information helps individuals and families take informed, timely steps toward structured assessment and care.",
  );
  const awarenessDisclaimer = getSectionString(
    awarenessSection?.bodyJson,
    "disclaimer",
    "Educational guidance only: Information shared on this platform supports family awareness and does not replace an individual medical or clinical assessment.",
  );
  const awarenessPrimaryLabel = getSectionString(
    awarenessSection?.bodyJson,
    "primaryCtaLabel",
    "Read Recovery Articles",
  );
  const awarenessPrimaryHref = resolveSafeCtaHref(
    getSectionString(awarenessSection?.bodyJson, "primaryCtaHref", "/blog"),
    "/blog",
  );
  const awarenessSecondaryLabel = getSectionString(
    awarenessSection?.bodyJson,
    "secondaryCtaLabel",
    "Browse Frequently Asked Questions",
  );
  const awarenessSecondaryHref = resolveSafeCtaHref(
    getSectionString(awarenessSection?.bodyJson, "secondaryCtaHref", "/faq"),
    "/faq",
  );

  return (
    <>
      {/* 4. Rehabilitation Services Overview */}
      {showServices ? (
      <section className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
              {servicesEyebrow}
            </p>
            <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
              {servicesHeading}
            </h2>
            <p className="mt-2 max-w-[65ch] text-base text-[#4A5D5B]">
              {servicesSubheading}
            </p>
          </div>

          <Link
            href={servicesCtaHref}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
          >
            <span>{servicesCtaLabel}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-8">
          {servicesUnavailable ? (
            <BackendFallbackCard
              title="Services directory is temporarily unavailable"
              description="We are unable to load our programmes list right now. You can still submit a confidential enquiry and our Bolpur team will share programme details directly."
            />
          ) : featuredServices.length === 0 ? (
            <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 text-sm text-[#4A5D5B]">
              Published service profiles will appear here once finalised in the
              Admin Portal. Meanwhile, please reach out via{" "}
              <Link
                href="/enquire"
                className="font-semibold text-[#1E5F5B] underline"
              >
                our confidential enquiry form
              </Link>{" "}
              for programme guidance.
            </div>
          ) : (
            <ContentCarousel label="Featured rehabilitation services">
              {featuredServices.map((service) => (
                <Link
                  key={service.id}
                  href={`/services/${service.slug}`}
                  className="bsf-card-lift group flex flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white/92 backdrop-blur-sm"
                >
                  {service.coverMedia ? (
                    <div className="relative h-44 w-full overflow-hidden border-b border-[#D8E3E1] bg-[#EEF4F3]">
                      <Image
                        src={service.coverMedia.publicUrl}
                        alt={service.coverMedia.altText || service.title}
                        fill
                        sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
                        className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                        style={mediaFocusStyle(service.coverMedia)}
                      />
                    </div>
                  ) : null}

                  <div className="flex flex-1 flex-col justify-between p-6">
                    <div className="space-y-3">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4F3] px-3 py-1 text-xs font-semibold text-[#144542]">
                        <BriefcaseMedical
                          className="h-3.5 w-3.5 text-[#1E5F5B]"
                          aria-hidden="true"
                        />
                        <span>{service.category}</span>
                      </span>

                      <h3 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-semibold text-[#1A2423] group-hover:text-[#1E5F5B]">
                        {service.title}
                      </h3>

                      <p className="text-sm leading-relaxed text-[#4A5D5B]">
                        {service.shortSummary}
                      </p>
                    </div>

                    <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] group-hover:underline">
                      <span>Read programme details</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              ))}
            </ContentCarousel>
          )}
        </div>
      </section>
      ) : null}

      {/* 5. Why Choose Us */}
      {showWhyChooseUs ? (
      <section className="border-y border-[#D8E3E1]/80 bg-white/40">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
              {whyEyebrow}
            </p>
            <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
              {whyHeading}
            </h2>
            <p className="mt-2 text-base text-[#4A5D5B]">{whySubheading}</p>
          </div>

          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {customPrinciples.length > 0
              ? customPrinciples.map((point) => {
                  const separatorIdx = point.indexOf(" — ");
                  const hasTitle = separatorIdx > 0;
                  const pointTitle = hasTitle
                    ? point.slice(0, separatorIdx).trim()
                    : null;
                  const pointBody = hasTitle
                    ? point.slice(separatorIdx + 3).trim()
                    : point;

                  return (
                    <div
                      key={point}
                      className="bsf-card-lift rounded-xl border border-[#D8E3E1] bg-[#F8FAF9]/92 p-5 backdrop-blur-sm"
                    >
                      {hasTitle ? (
                        <>
                          <ShieldCheck
                            className="h-5 w-5 text-[#1E5F5B]"
                            aria-hidden="true"
                          />
                          <h3 className="mt-3 font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#1A2423]">
                            {pointTitle}
                          </h3>
                          <p className="mt-1.5 text-sm leading-relaxed text-[#4A5D5B]">
                            {pointBody}
                          </p>
                        </>
                      ) : (
                        <>
                          <CheckCircle2
                            className="h-5 w-5 text-[#1E5F5B]"
                            aria-hidden="true"
                          />
                          <p className="mt-3 text-sm leading-relaxed font-medium text-[#1A2423]">
                            {pointBody}
                          </p>
                        </>
                      )}
                    </div>
                  );
                })
              : DEFAULT_PRINCIPLES.map((item) => (
                  <div
                    key={item.title}
                    className="bsf-card-lift rounded-xl border border-[#D8E3E1] bg-[#F8FAF9]/92 p-5 backdrop-blur-sm"
                  >
                    <ShieldCheck
                      className="h-5 w-5 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <h3 className="mt-3 font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#1A2423]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#4A5D5B]">
                      {item.description}
                    </p>
                  </div>
                ))}
          </div>
        </div>
      </section>
      ) : null}

      {/* 6. Recovery & Awareness Info */}
      {showAwareness ? (
      <section className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
        <div className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3]/85 p-6 shadow-[0_2px_16px_-4px_rgba(20,69,66,0.06)] backdrop-blur-sm sm:p-10">
          <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
            <div className="space-y-4 lg:col-span-8">
              <div className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#144542]">
                <BookOpen className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
                <span>{awarenessEyebrow}</span>
              </div>

              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
                {awarenessHeading}
              </h2>

              <p className="max-w-[68ch] text-base leading-relaxed text-[#4A5D5B]">
                {awarenessBody}
              </p>

              <p className="rounded-lg border border-[#FDE68A] bg-[#FEF3C7] px-4 py-2.5 text-xs leading-relaxed font-medium text-[#92400E]">
                {awarenessDisclaimer}
              </p>
            </div>

            <div className="flex flex-col gap-3 lg:col-span-4">
              <Link
                href={awarenessPrimaryHref}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
              >
                <span>{awarenessPrimaryLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href={awarenessSecondaryHref}
                className="inline-flex min-h-12 items-center justify-center rounded-lg border border-[#1E5F5B] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#F8FAF9]"
              >
                {awarenessSecondaryLabel}
              </Link>
            </div>
          </div>
        </div>
      </section>
      ) : null}
    </>
  );
}
