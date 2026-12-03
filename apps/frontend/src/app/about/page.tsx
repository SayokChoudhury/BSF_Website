import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  HeartHandshake,
  Landmark,
  Target,
  Users,
} from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
  getCachedPage,
  getPageWithOptionalDraft,
  getSectionString,
  getSectionStringArray,
  indexVisibleSections,
} from "@/lib/cms-data";
import { getOptionalPreviewToken } from "@/lib/preview-server";
import { getPublicSettings } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";

const DEFAULT_VALUES = [
  "Dignity and respect for every individual",
  "Confidentiality and ethical care",
  "Family engagement and community awareness",
] as const;

const DEFAULT_OBJECTIVES = [
  "Provide structured de-addiction rehabilitation and recovery support in a calm, safe setting.",
  "Guide families and guardians with accurate, stigma-free education on addiction and recovery.",
  "Maintain transparent admission procedures beginning with confidential enquiry and authorised assessment.",
  "Collaborate responsibly with community members, social workers, and healthcare professionals in Birbhum.",
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const [settings, aboutResult] = await Promise.all([
    getPublicSettings(),
    getCachedPage("about"),
  ]);

  const page = aboutResult.ok ? aboutResult.data : null;
  return buildPageMetadata({
    title: page?.seoTitle ?? "About Us",
    description:
      page?.seoDescription ??
      "Learn about Bolpur Shanti Foundation, established in 2018 in Bolpur, Birbhum, West Bengal.",
    path: "/about",
    settings,
  });
}

async function AboutContent() {
  const previewToken = await getOptionalPreviewToken();
  const [settings, aboutResult, homeResult] = await Promise.all([
    getPublicSettings(),
    getPageWithOptionalDraft("about", previewToken),
    getCachedPage("home"),
  ]);

  const aboutPage = aboutResult.ok ? aboutResult.data : null;
  const aboutSections = indexVisibleSections(aboutPage?.sections);
  const homeSections = indexVisibleSections(
    homeResult.ok ? homeResult.data.sections : undefined,
  );

  const historySection = aboutSections.get("history");
  const valuesSection = aboutSections.get("values");
  const objectivesSection = aboutSections.get("objectives");
  const managementSection = aboutSections.get("management");
  const visionMissionSection =
    aboutSections.get("vision_mission") ??
    homeSections.get("mission_vision");

  const historyHeading =
    historySection?.heading?.trim() ||
    `Our History Since ${settings.site_identity.establishedYear}`;
  const historySubheading =
    historySection?.subheading?.trim() ||
    "Serving Bolpur, Birbhum, and surrounding communities";
  const historyBody = getSectionString(
    historySection?.bodyJson,
    "content",
    `Established in ${settings.site_identity.establishedYear} in Bolpur, Birbhum, West Bengal, ${settings.site_identity.name} supports individuals affected by substance dependence and helps families navigate recovery with dignity and structured care.`,
  );

  const visionText = getSectionString(
    visionMissionSection?.bodyJson,
    "vision",
    "A supportive community where individuals affected by substance addiction and their families can access dignified, structured recovery support.",
  );
  const missionText = getSectionString(
    visionMissionSection?.bodyJson,
    "mission",
    "To provide compassionate rehabilitation, counselling, and family education rooted in confidentiality, respect, and responsible guidance.",
  );

  const valuesList = getSectionStringArray(valuesSection?.bodyJson, "values");
  const resolvedValues =
    valuesList.length > 0 ? valuesList : [...DEFAULT_VALUES];

  const objectivesList = getSectionStringArray(
    objectivesSection?.bodyJson,
    "objectives",
  );
  const resolvedObjectives =
    objectivesList.length > 0 ? objectivesList : [...DEFAULT_OBJECTIVES];

  const managementHeading =
    managementSection?.heading?.trim() || "Governance & Care Team";
  const managementBody = getSectionString(
    managementSection?.bodyJson,
    "content",
    "Our centre operates through structured institutional governance, dedicated counselling personnel, and verified team oversight.",
  );

  const isOffline = !aboutResult.ok && aboutResult.isOffline;

  return (
    <div className="bg-[#F8FAF9]">
      {/* Page Hero */}
      <section className="border-b border-[#D8E3E1] bg-gradient-to-b from-[#EEF4F3] to-[#F8FAF9]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <HeartHandshake
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>
                Established {settings.site_identity.establishedYear} &middot;{" "}
                {settings.contact_info.city}, {settings.contact_info.district}
              </span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {aboutPage?.title || `About ${settings.site_identity.name}`}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {settings.site_identity.tagline} dedicated to dignified recovery,
              counselling, and family guidance in West Bengal.
            </p>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1200px] space-y-12 px-4 py-12 sm:px-6 lg:px-10">
        {isOffline ? (
          <BackendFallbackCard
            title="Live CMS copy is temporarily unavailable"
            description="Displaying our core institutional overview while the backend connection recovers."
          />
        ) : null}

        {/* History Since 2018 */}
        <section className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-10">
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-2 lg:col-span-4">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
                <Landmark className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423]">
                {historyHeading}
              </h2>
              <p className="text-sm font-medium text-[#4A5D5B]">
                {historySubheading}
              </p>
            </div>
            <div className="lg:col-span-8">
              <p className="max-w-[68ch] whitespace-pre-line text-base leading-relaxed text-[#4A5D5B]">
                {historyBody}
              </p>
            </div>
          </div>
        </section>

        {/* Vision & Mission */}
        <section className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
              <Eye className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="mt-4 font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              Our Vision
            </h2>
            <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-[#4A5D5B]">
              {visionText}
            </p>
          </div>

          <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#EEF4F3] text-[#1E5F5B]">
              <Target className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="mt-4 font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              Our Mission
            </h2>
            <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-[#4A5D5B]">
              {missionText}
            </p>
          </div>
        </section>

        {/* Core Values & Objectives */}
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              {valuesSection?.heading?.trim() || "Core Values"}
            </h2>
            <ul className="mt-4 space-y-3">
              {resolvedValues.map((value) => (
                <li
                  key={value}
                  className="flex items-start gap-2.5 text-sm leading-relaxed text-[#1A2423]"
                >
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                  <span>{value}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              {objectivesSection?.heading?.trim() || "Key Objectives"}
            </h2>
            <ul className="mt-4 space-y-3">
              {resolvedObjectives.map((objective) => (
                <li
                  key={objective}
                  className="flex items-start gap-2.5 text-sm leading-relaxed text-[#4A5D5B]"
                >
                  <span
                    aria-hidden="true"
                    className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1E5F5B]"
                  />
                  <span>{objective}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Management & Team Overview */}
        <section className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6 sm:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl space-y-2">
              <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Leadership &amp; Staff</span>
              </div>
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423]">
                {managementHeading}
              </h2>
              <p className="text-sm leading-relaxed text-[#4A5D5B]">
                {managementBody}
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <Link
                href="/team"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
              >
                <span>Meet Our Team</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/process"
                className="inline-flex min-h-11 items-center rounded-lg border border-[#1E5F5B] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#F8FAF9]"
              >
                Explore Admission Process
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function AboutFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="h-48 animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function AboutPage() {
  return (
    <Suspense fallback={<AboutFallback />}>
      <AboutContent />
    </Suspense>
  );
}
