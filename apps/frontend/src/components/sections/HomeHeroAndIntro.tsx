import Link from "next/link";
import { ArrowRight, Compass, Eye, HeartHandshake, Target } from "lucide-react";
import {
  DEFAULT_VISION_MISSION,
  getSectionString,
  resolveSafeCtaHref,
} from "@/lib/cms-data";
import type { PageSectionView } from "@/types/api";

interface HomeHeroAndIntroProps {
  heroSection?: PageSectionView;
  introSection?: PageSectionView;
  missionVisionSection?: PageSectionView;
  showHero?: boolean;
  showIntro?: boolean;
  showMissionVision?: boolean;
  establishedYear: number;
  regionFull?: string;
}

export function HomeHeroAndIntro({
  heroSection,
  introSection,
  missionVisionSection,
  showHero = true,
  showIntro = true,
  showMissionVision = true,
  establishedYear,
  regionFull = "Bolpur, Birbhum, West Bengal",
}: HomeHeroAndIntroProps) {
  const heroBadge = getSectionString(
    heroSection?.bodyJson,
    "badgeText",
    `Established ${establishedYear} · ${regionFull}`,
  );
  const heroHeading =
    heroSection?.heading?.trim() ||
    "Compassionate Support Toward Lasting Recovery";
  const heroSubheading =
    heroSection?.subheading?.trim() ||
    `Bolpur Shanti Foundation — Supporting individuals and families all over India since ${establishedYear}.`;
  const primaryCtaLabel = getSectionString(
    heroSection?.bodyJson,
    "primaryCtaLabel",
    "Submit an Enquiry",
  );
  const primaryCtaHref = resolveSafeCtaHref(
    getSectionString(heroSection?.bodyJson, "primaryCtaHref", "/enquire"),
    "/enquire",
  );
  const secondaryCtaLabel = getSectionString(
    heroSection?.bodyJson,
    "secondaryCtaLabel",
    "Explore Programmes",
  );
  const secondaryCtaHref = resolveSafeCtaHref(
    getSectionString(heroSection?.bodyJson, "secondaryCtaHref", "/services"),
    "/services",
  );

  const introEyebrow = getSectionString(
    introSection?.bodyJson,
    "eyebrow",
    "Who We Are",
  );
  const introHeading =
    introSection?.heading?.trim() || "About Bolpur Shanti Foundation";
  const introSubheading =
    introSection?.subheading?.trim() ||
    `Established in ${establishedYear} in ${regionFull}`;
  const introContent = getSectionString(
    introSection?.bodyJson,
    "content",
    "Bolpur Shanti Foundation is a de-addiction and rehabilitation centre dedicated to helping individuals rebuild stability while guiding families with clarity, dignity, and structured recovery support.",
  );

  const mvEyebrow = getSectionString(
    missionVisionSection?.bodyJson,
    "eyebrow",
    "Guiding Purpose",
  );
  const mvHeading =
    missionVisionSection?.heading?.trim() || DEFAULT_VISION_MISSION.heading;
  const visionHeading = getSectionString(
    missionVisionSection?.bodyJson,
    "visionHeading",
    DEFAULT_VISION_MISSION.visionHeading,
  );
  const visionText = getSectionString(
    missionVisionSection?.bodyJson,
    "vision",
    DEFAULT_VISION_MISSION.vision,
  );
  const missionHeading = getSectionString(
    missionVisionSection?.bodyJson,
    "missionHeading",
    DEFAULT_VISION_MISSION.missionHeading,
  );
  const missionText = getSectionString(
    missionVisionSection?.bodyJson,
    "mission",
    DEFAULT_VISION_MISSION.mission,
  );

  return (
    <>
      {/* 1. Hero Section */}
      {showHero ? (
      <section className="relative border-b border-[#D8E3E1]/80 bg-[radial-gradient(ellipse_at_top_right,rgba(30,95,91,0.06),transparent_55%),linear-gradient(180deg,rgba(238,244,243,0.38)_0%,rgba(248,250,249,0.18)_100%)]">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 sm:py-20 lg:px-10">
          <div className="max-w-3xl space-y-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white/90 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-[#144542] shadow-[0_1px_4px_rgba(20,69,66,0.05)] backdrop-blur-sm">
              <HeartHandshake
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>{heroBadge}</span>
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
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#1E5F5B] px-6 py-3 text-base font-semibold text-white shadow-[0_4px_14px_-2px_rgba(30,95,91,0.32)] transition-all hover:-translate-y-0.5 hover:bg-[#2A7B76] hover:shadow-[0_6px_18px_-2px_rgba(30,95,91,0.38)]"
              >
                <span>{primaryCtaLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href={secondaryCtaHref}
                className="inline-flex min-h-12 items-center justify-center rounded-lg border-[1.5px] border-[#1E5F5B] bg-white/90 px-6 py-3 text-base font-semibold text-[#1E5F5B] backdrop-blur-sm transition-all hover:-translate-y-0.5 hover:bg-[#EEF4F3]"
              >
                {secondaryCtaLabel}
              </Link>
            </div>
          </div>
        </div>
      </section>
      ) : null}

      {/* 2. Foundation Intro */}
      {showIntro ? (
      <section className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
        <div className="bsf-card-lift grid gap-8 rounded-xl border border-[#D8E3E1] bg-white/92 p-6 shadow-[0_2px_16px_-4px_rgba(20,69,66,0.06)] backdrop-blur-sm sm:p-10 lg:grid-cols-12 lg:items-center">
          <div className="space-y-3 lg:col-span-5">
            <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
              {introEyebrow}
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
      ) : null}

      {/* 3. Mission & Vision */}
      {showMissionVision ? (
      <section className="border-y border-[#D8E3E1]/80 bg-[#EEF4F3]/30">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
          <div className="mb-8 max-w-2xl">
            <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
              {mvEyebrow}
            </p>
            <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
              {mvHeading}
            </h2>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            <div className="bsf-card-lift rounded-xl border border-[#D8E3E1] bg-white/92 p-6 backdrop-blur-sm sm:p-8">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
                <Eye className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-[family-name:var(--font-plus-jakarta)] text-xl font-semibold text-[#1A2423]">
                {visionHeading}
              </h3>
              <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-[#4A5D5B]">
                {visionText}
              </p>
            </div>

            <div className="bsf-card-lift rounded-xl border border-[#D8E3E1] bg-white/92 p-6 backdrop-blur-sm sm:p-8">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
                <Target className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-[family-name:var(--font-plus-jakarta)] text-xl font-semibold text-[#1A2423]">
                {missionHeading}
              </h3>
              <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-[#4A5D5B]">
                {missionText}
              </p>
            </div>
          </div>
        </div>
      </section>
      ) : null}
    </>
  );
}
