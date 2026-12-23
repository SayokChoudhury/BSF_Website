import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, FileText } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
  deferPrerenderOnOffline,
  getCachedPage,
  getPageWithOptionalDraft,
  getSectionString,
  indexVisibleSections,
} from "@/lib/cms-data";
import { getOptionalPreviewToken } from "@/lib/preview-server";
import { getPublicSettings } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const [settings, result] = await Promise.all([
    getPublicSettings(),
    getCachedPage("terms"),
  ]);
  const page = result.ok ? result.data : null;

  return buildPageMetadata({
    title: page?.seoTitle ?? "Terms & Disclaimers",
    description:
      page?.seoDescription ??
      "Website terms of use and informational disclaimers for Bolpur Shanti Foundation.",
    path: "/terms",
    settings,
  });
}

async function TermsContent() {
  const previewToken = await getOptionalPreviewToken();
  const [settings, result] = await Promise.all([
    getPublicSettings(),
    getPageWithOptionalDraft("terms", previewToken),
  ]);

  const page = result.ok ? result.data : null;
  const sections = indexVisibleSections(page?.sections);
  const useFallbackSections = page === null;

  const heroSection = sections.get("hero");
  const termsSection = sections.get("terms");
  const disclaimerSection = sections.get("medical_disclaimer");
  const purposeSection = sections.get("informational_purpose");
  const admissionsSection = sections.get("assessment_admissions");
  const acceptableUseSection = sections.get("acceptable_use");

  const heroBadge = getSectionString(
    heroSection?.bodyJson,
    "badgeText",
    "Terms & Disclaimers",
  );
  const heroHeading =
    heroSection?.heading?.trim() || page?.title || "Terms of Use & Disclaimers";
  const heroSubheading =
    heroSection?.subheading?.trim() ||
    "Institutional terms and important informational boundaries for visitors using our website.";

  const cmsTermsText = getSectionString(termsSection?.bodyJson, "content");
  const showTerms = useFallbackSections
    ? Boolean(cmsTermsText)
    : Boolean(termsSection) && Boolean(cmsTermsText);
  const showMedicalDisclaimer =
    useFallbackSections || Boolean(disclaimerSection);
  const showPurpose = useFallbackSections || Boolean(purposeSection);
  const showAdmissions = useFallbackSections || Boolean(admissionsSection);
  const showAcceptableUse =
    useFallbackSections || Boolean(acceptableUseSection);

  const medicalDisclaimerHeading =
    disclaimerSection?.heading?.trim() || "Not Medical Advice";
  const medicalDisclaimerBody = getSectionString(
    disclaimerSection?.bodyJson,
    "content",
    "Content on this website is for institutional awareness and general guidance only. It does not constitute medical advice, clinical diagnosis, or emergency intervention.",
  );

  const purposeHeading =
    purposeSection?.heading?.trim() || "1. Informational Purpose";
  const purposeBody = getSectionString(
    purposeSection?.bodyJson,
    "content",
    `This website is operated by ${settings.site_identity.name} to provide accurate public information about our programmes, admission enquiry process, and awareness resources.`,
  );

  const admissionsHeading =
    admissionsSection?.heading?.trim() ||
    "2. Assessment & Admission Decisions";
  const admissionsBody = getSectionString(
    admissionsSection?.bodyJson,
    "content",
    "Submitting an online enquiry does not guarantee admission or constitute a clinical relationship. Suitability and care planning require an individual assessment by authorised personnel.",
  );

  const acceptableUseHeading =
    acceptableUseSection?.heading?.trim() || "3. Acceptable Use & Privacy";
  const acceptableUseBody = getSectionString(
    acceptableUseSection?.bodyJson,
    "content",
    "Visitors agree not to misuse public forms, attempt unauthorised access, or submit false information. Use of submitted contact data is governed by our Privacy Policy.",
  );

  const isOffline = !result.ok && result.isOffline;
  await deferPrerenderOnOffline(isOffline);

  return (
    <div className="bg-[#F8FAF9]">
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/60 to-[#F8FAF9]/40 backdrop-blur-[1px]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <FileText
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

      <div className="mx-auto max-w-[1200px] space-y-8 px-4 py-12 sm:px-6 lg:px-10">
        {isOffline ? (
          <BackendFallbackCard
            title="Live terms copy is temporarily unavailable"
            description="Displaying our standard website terms and informational disclaimer below."
          />
        ) : null}

        <div className="mx-auto max-w-3xl space-y-6 rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-10">
          {showTerms ? (
            <section className="space-y-2 border-b border-[#F1F5F9] pb-6">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
                {termsSection?.heading?.trim() ||
                  "Terms of Use & Informational Disclaimer"}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {cmsTermsText}
              </p>
            </section>
          ) : null}

          {showMedicalDisclaimer ? (
            <aside
              role="note"
              className="rounded-xl border border-[#FDE68A] bg-[#FEF3C7] p-4 text-sm text-[#92400E]"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <p className="leading-relaxed text-[#78350F]">
                  <strong>{medicalDisclaimerHeading}:</strong>{" "}
                  {medicalDisclaimerBody}
                </p>
              </div>
            </aside>
          ) : null}

          {showPurpose ? (
            <section className="space-y-2">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                {purposeHeading}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {purposeBody}
              </p>
            </section>
          ) : null}

          {showAdmissions ? (
            <section className="space-y-2">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                {admissionsHeading}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {admissionsBody}
              </p>
            </section>
          ) : null}

          {showAcceptableUse ? (
            <section className="space-y-2">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                {acceptableUseHeading}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {acceptableUseBody}{" "}
                <Link
                  href="/privacy-policy"
                  className="font-semibold text-[#1E5F5B] underline"
                >
                  Read our Privacy Policy
                </Link>
                .
              </p>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function TermsFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="mx-auto h-72 max-w-3xl animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function TermsPage() {
  return (
    <Suspense fallback={<TermsFallback />}>
      <TermsContent />
    </Suspense>
  );
}
