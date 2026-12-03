import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Lock, ShieldCheck } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
  getCachedPage,
  getPageWithOptionalDraft,
  getSectionString,
  indexVisibleSections,
} from "@/lib/cms-data";
import { getOptionalPreviewToken } from "@/lib/preview-server";
import { getPublicSettings, isVerifiedValue } from "@/lib/public-settings";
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
  const policySection = sections.get("policy");
  const cmsPolicyText = getSectionString(policySection?.bodyJson, "content");

  const verifiedEmail = isVerifiedValue(settings.contact_info.email)
    ? settings.contact_info.email
    : null;
  const isOffline = !result.ok && result.isOffline;

  return (
    <div className="mx-auto max-w-[1200px] space-y-8 px-4 py-12 sm:px-6 lg:px-10">
      {isOffline ? (
        <BackendFallbackCard
          title="Live policy text is temporarily unavailable"
          description="Displaying our standard confidentiality and minimal-data notice below."
        />
      ) : null}

      <div className="mx-auto max-w-3xl space-y-6 rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-10">
        {cmsPolicyText ? (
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

        <section className="space-y-2">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
            1. Minimal Data Collection
          </h2>
          <p className="text-sm leading-relaxed text-[#4A5D5B]">
            Our public enquiry forms collect only basic contact information
            (name, relationship, phone number, optional email, preferred contact
            method, and a brief enquiry note). We explicitly ask visitors{" "}
            <strong>not</strong> to submit medical diagnoses, clinical
            histories, or government ID numbers through public web forms.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
            2. Explicit Consent &amp; Purpose Limitation
          </h2>
          <p className="text-sm leading-relaxed text-[#4A5D5B]">
            Enquiry details are collected only after you tick the explicit
            consent checkbox and are used solely by authorised{" "}
            {settings.site_identity.name} staff to respond to your request.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
            3. Confidentiality &amp; Restricted Access
          </h2>
          <p className="text-sm leading-relaxed text-[#4A5D5B]">
            Submitted enquiries are never published or shared publicly. Access in
            the backend Admin Portal is restricted via role-based permissions
            and encrypted transport. Identifiable photos or testimonials are
            never published without documented informed consent.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
            4. Data Retention &amp; Deletion Requests
          </h2>
          <p className="text-sm leading-relaxed text-[#4A5D5B]">
            Enquiry records are retained only as long as reasonably needed to
            handle your enquiry and institutional record-keeping obligations. You
            may request review, correction, or deletion of your submitted
            enquiry contact details{" "}
            {verifiedEmail ? (
              <>
                by emailing{" "}
                <a
                  href={`mailto:${verifiedEmail}`}
                  className="font-semibold text-[#1E5F5B] underline"
                >
                  {verifiedEmail}
                </a>{" "}
                or{" "}
              </>
            ) : null}
            via our{" "}
            <Link
              href="/contact"
              className="font-semibold text-[#1E5F5B] underline"
            >
              Contact Us
            </Link>{" "}
            page.
          </p>
        </section>

        <div className="flex items-center gap-2 rounded-lg border border-[#D8E3E1] bg-[#EEF4F3] px-4 py-3 text-xs text-[#144542]">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Aligned with Indian data protection principles including purpose
            limitation, explicit consent, and confidential access controls.
          </span>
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
    <div className="bg-[#F8FAF9]">
      <section className="border-b border-[#D8E3E1] bg-gradient-to-b from-[#EEF4F3] to-[#F8FAF9]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Lock className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
              <span>Privacy &amp; Data Protection</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Privacy Policy
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              How we protect confidentiality, limit data collection, and respect
              your privacy when you enquire online.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<PrivacyFallback />}>
        <PrivacyContent />
      </Suspense>
    </div>
  );
}
