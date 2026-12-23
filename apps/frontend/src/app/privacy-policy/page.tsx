import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Lock, ShieldCheck } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
  deferPrerenderOnOffline,
  getCachedPage,
  getPageWithOptionalDraft,
  getSectionString,
  indexVisibleSections,
} from "@/lib/cms-data";
import { getOptionalPreviewToken } from "@/lib/preview-server";
import { getPublicSettings, resolveContactDetails } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const [settings, result] = await Promise.all([
    getPublicSettings(),
    getCachedPage("privacy-policy"),
  ]);
  const page = result.ok ? result.data : null;

  return buildPageMetadata({
    title: page?.seoTitle ?? "Privacy Policy",
    description:
      page?.seoDescription ??
      "How Bolpur Shanti Foundation handles enquiry details, consent, confidentiality, and data deletion requests.",
    path: "/privacy-policy",
    settings,
  });
}

async function PrivacyContent() {
  const previewToken = await getOptionalPreviewToken();
  const [settings, result] = await Promise.all([
    getPublicSettings(),
    getPageWithOptionalDraft("privacy-policy", previewToken),
  ]);

  const page = result.ok ? result.data : null;
  const sections = indexVisibleSections(page?.sections);
  const useFallbackSections = page === null;

  const heroSection = sections.get("hero");
  const policySection = sections.get("policy");
  const dataCollectionSection = sections.get("data_collection");
  const consentPurposeSection = sections.get("consent_purpose");
  const confidentialitySection = sections.get("confidentiality");
  const retentionSection = sections.get("retention_deletion");
  const complianceSection = sections.get("compliance_note");

  const heroBadge = getSectionString(
    heroSection?.bodyJson,
    "badgeText",
    "Privacy & Data Protection",
  );
  const heroHeading = heroSection?.heading?.trim() || page?.title || "Privacy Policy";
  const heroSubheading =
    heroSection?.subheading?.trim() ||
    "How we protect confidentiality, limit data collection, and respect your privacy when you enquire online.";

  const cmsPolicyText = getSectionString(policySection?.bodyJson, "content");
  const showPolicy = useFallbackSections
    ? Boolean(cmsPolicyText)
    : Boolean(policySection) && Boolean(cmsPolicyText);
  const showDataCollection =
    useFallbackSections || Boolean(dataCollectionSection);
  const showConsentPurpose =
    useFallbackSections || Boolean(consentPurposeSection);
  const showConfidentiality =
    useFallbackSections || Boolean(confidentialitySection);
  const showRetention = useFallbackSections || Boolean(retentionSection);
  const showCompliance = useFallbackSections || Boolean(complianceSection);

  const dataCollectionHeading =
    dataCollectionSection?.heading?.trim() || "1. Minimal Data Collection";
  const dataCollectionBody = getSectionString(
    dataCollectionSection?.bodyJson,
    "content",
    "Our public enquiry forms collect only basic contact information (name, relationship, phone number, optional email, preferred contact method, and a brief enquiry note). We explicitly ask visitors not to submit medical diagnoses, clinical histories, or government ID numbers through public web forms.",
  );

  const consentHeading =
    consentPurposeSection?.heading?.trim() ||
    "2. Explicit Consent & Purpose Limitation";
  const consentBody = getSectionString(
    consentPurposeSection?.bodyJson,
    "content",
    `Enquiry details are collected only after you tick the explicit consent checkbox and are used solely by authorised ${settings.site_identity.name} staff to respond to your request.`,
  );

  const confidentialityHeading =
    confidentialitySection?.heading?.trim() ||
    "3. Confidentiality & Restricted Access";
  const confidentialityBody = getSectionString(
    confidentialitySection?.bodyJson,
    "content",
    "Submitted enquiries are never published or shared publicly. Access in the backend Admin Portal is restricted via role-based permissions and encrypted transport. Identifiable photos or testimonials are never published without documented informed consent.",
  );

  const retentionHeading =
    retentionSection?.heading?.trim() ||
    "4. Data Retention & Deletion Requests";
  const retentionBody = getSectionString(
    retentionSection?.bodyJson,
    "content",
    "Enquiry records are retained only as long as reasonably needed to handle your enquiry and institutional record-keeping obligations. You may request review, correction, or deletion of your submitted enquiry contact details by contacting our office.",
  );

  const complianceBody = getSectionString(
    complianceSection?.bodyJson,
    "content",
    "Aligned with Indian data protection principles including purpose limitation, explicit consent, and confidential access controls.",
  );

  const verifiedEmail = resolveContactDetails(settings.contact_info).email;
  const isOffline = !result.ok && result.isOffline;
  await deferPrerenderOnOffline(isOffline);

  return (
    <div className="bg-[#F8FAF9]">
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/60 to-[#F8FAF9]/40 backdrop-blur-[1px]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Lock className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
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
            title="Live policy text is temporarily unavailable"
            description="Displaying our standard confidentiality and minimal-data notice below."
          />
        ) : null}

        <div className="mx-auto max-w-3xl space-y-6 rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-10">
          {showPolicy ? (
            <section className="space-y-2 border-b border-[#F1F5F9] pb-6">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
                {policySection?.heading?.trim() ||
                  "Privacy & Confidentiality Notice"}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {cmsPolicyText}
              </p>
            </section>
          ) : null}

          {showDataCollection ? (
            <section className="space-y-2">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                {dataCollectionHeading}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {dataCollectionBody}
              </p>
            </section>
          ) : null}

          {showConsentPurpose ? (
            <section className="space-y-2">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                {consentHeading}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {consentBody}
              </p>
            </section>
          ) : null}

          {showConfidentiality ? (
            <section className="space-y-2">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                {confidentialityHeading}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {confidentialityBody}
              </p>
            </section>
          ) : null}

          {showRetention ? (
            <section className="space-y-2">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                {retentionHeading}
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B]">
                {retentionBody}
              </p>
              <p className="text-sm leading-relaxed text-[#4A5D5B]">
                {verifiedEmail ? (
                  <>
                    You can reach us directly by emailing{" "}
                    <a
                      href={`mailto:${verifiedEmail}`}
                      className="font-semibold text-[#1E5F5B] underline"
                    >
                      {verifiedEmail}
                    </a>{" "}
                    or via our{" "}
                  </>
                ) : (
                  <>Reach us via our </>
                )}
                <Link
                  href="/contact"
                  className="font-semibold text-[#1E5F5B] underline"
                >
                  Contact Us
                </Link>{" "}
                page.
              </p>
            </section>
          ) : null}

          {showCompliance ? (
            <div className="flex items-center gap-2 rounded-lg border border-[#D8E3E1] bg-[#EEF4F3] px-4 py-3 text-xs text-[#144542]">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{complianceBody}</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PrivacyFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="mx-auto h-72 max-w-3xl animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function PrivacyPolicyPage() {
  return (
    <Suspense fallback={<PrivacyFallback />}>
      <PrivacyContent />
    </Suspense>
  );
}
