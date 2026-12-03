import Link from "next/link";
import { ArrowRight, Compass, Eye, HeartHandshake, Target } from "lucide-react";
import { getSectionString } from "@/lib/cms-data";
import type { PageSectionView } from "@/types/api";

interface HomeHeroAndIntroProps {
  heroSection?: PageSectionView;
  introSection?: PageSectionView;
  missionVisionSection?: PageSectionView;
  establishedYear: number;
}

export function HomeHeroAndIntro({
  heroSection,
  introSection,
  missionVisionSection,
  establishedYear,
}: HomeHeroAndIntroProps) {
  const heroHeading =
    heroSection?.heading?.trim() ||
    "Compassionate Support Toward Lasting Recovery";
  const heroSubheading =
    heroSection?.subheading?.trim() ||
    `Bolpur Shanti Foundation — Supporting individuals and families in Bolpur, Birbhum since ${establishedYear}.`;
  const primaryCtaLabel = getSectionString(
    heroSection?.bodyJson,
    "primaryCtaLabel",
    "Submit an Enquiry",
  );
  const primaryCtaHref = getSectionString(
    heroSection?.bodyJson,
    "primaryCtaHref",
    "/enquire",
  );
  const secondaryCtaLabel = getSectionString(
    heroSection?.bodyJson,
    "secondaryCtaLabel",
    "Explore Programmes",
  );
  const secondaryCtaHref = getSectionString(
    heroSection?.bodyJson,
    "secondaryCtaHref",
    "/services",
  );

  const introHeading =
    introSection?.heading?.trim() || "About Bolpur Shanti Foundation";
  const introSubheading =
    introSection?.subheading?.trim() ||
    `Established in ${establishedYear} in Bolpur, Birbhum, West Bengal`;
  const introContent = getSectionString(
    introSection?.bodyJson,
    "content",
    "Bolpur Shanti Foundation is a de-addiction and rehabilitation centre dedicated to helping individuals rebuild stability while guiding families with clarity, dignity, and structured recovery support.",
  );

  const mvHeading =
    missionVisionSection?.heading?.trim() || "Our Vision & Mission";
  const visionText = getSectionString(
    missionVisionSection?.bodyJson,
    "vision",
    "A supportive community in Bolpur and Birbhum where individuals affected by addiction and their families can access dignified, compassionate recovery guidance.",
  );
  const missionText = getSectionString(
    missionVisionSection?.bodyJson,
    "mission",
    "To provide structured rehabilitation support, responsible counselling, and family education in a safe, respectful environment.",
  );

  return (
    <>
      {/* 1. Hero Section */}
      <section className="border-b border-[#D8E3E1] bg-gradient-to-b from-[#EEF4F3] to-[#F8FAF9]">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 sm:py-20 lg:px-10">
          <div className="max-w-3xl space-y-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1.5 text-xs font-semibold tracking-wide text-[#144542]">
              <HeartHandshake
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>
                Established {establishedYear} &middot; Bolpur, Birbhum, West
                Bengal
              </span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl lg:text-5xl lg:leading-[1.15]">
              {heroHeading}
            </h1>

            <p className="max-w-[68ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {heroSubheading}
            </p>

            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center">
              <Link
                href={primaryCtaHref}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#1E5F5B] px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-[#2A7B76]"
              >
                <span>{primaryCtaLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href={secondaryCtaHref}
                className="inline-flex min-h-12 items-center justify-center rounded-lg border-[1.5px] border-[#1E5F5B] bg-white px-6 py-3 text-base font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
              >
                {secondaryCtaLabel}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Foundation Intro */}
      <section className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
        <div className="grid gap-8 rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-10 lg:grid-cols-12 lg:items-center">
          <div className="space-y-3 lg:col-span-5">
            <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
              Who We Are
            </p>
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
              {introHeading}
            </h2>
            <p className="text-sm font-medium text-[#4A5D5B]">
              {introSubheading}
            </p>
          </div>

          <div className="space-y-4 lg:col-span-7">
            <p className="max-w-[68ch] text-base leading-relaxed text-[#4A5D5B]">
              {introContent}
            </p>
            <div className="flex flex-wrap gap-4 pt-1">
              <Link
                href="/about"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
              >
                <span>Read our full story</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/process"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#144542] hover:underline"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>How our admission process works</span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Mission & Vision */}
      <section className="border-y border-[#D8E3E1] bg-[#EEF4F3]/60">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
          <div className="mb-8 max-w-2xl">
            <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
              Guiding Purpose
            </p>
            <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
              {mvHeading}
            </h2>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
                <Eye className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-[family-name:var(--font-plus-jakarta)] text-xl font-semibold text-[#1A2423]">
                Our Vision
              </h3>
              <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-[#4A5D5B]">
                {visionText}
              </p>
            </div>

            <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
                <Target className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-[family-name:var(--font-plus-jakarta)] text-xl font-semibold text-[#1A2423]">
                Our Mission
              </h3>
              <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-[#4A5D5B]">
                {missionText}
              </p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
