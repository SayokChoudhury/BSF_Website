import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, FileText } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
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
  const termsSection = sections.get("terms");
  const cmsTermsText = getSectionString(termsSection?.bodyJson, "content");
  const isOffline = !result.ok && result.isOffline;

  return (
    <div className="mx-auto max-w-[1200px] space-y-8 px-4 py-12 sm:px-6 lg:px-10">
      {isOffline ? (
        <BackendFallbackCard
          title="Live terms copy is temporarily unavailable"
          description="Displaying our standard website terms and informational disclaimer below."
        />
      ) : null}

      <div className="mx-auto max-w-3xl space-y-6 rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-10">
        {cmsTermsText ? (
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
              <strong>Not Medical Advice:</strong> Content on this website is
              for institutional awareness and general guidance only. It does not
              constitute medical advice, clinical diagnosis, or emergency
              intervention.
            </p>
          </div>
        </aside>

        <section className="space-y-2">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
            1. Informational Purpose
          </h2>
          <p className="text-sm leading-relaxed text-[#4A5D5B]">
            This website is operated by {settings.site_identity.name} to provide
            accurate public information about our programmes, admission enquiry
            process, and awareness resources.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
            2. Assessment &amp; Admission Decisions
          </h2>
          <p className="text-sm leading-relaxed text-[#4A5D5B]">
            Submitting an online enquiry does not guarantee admission or
            constitute a clinical relationship. Suitability and care planning
            require an individual assessment by authorised personnel.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
            3. Acceptable Use &amp; Privacy
          </h2>
          <p className="text-sm leading-relaxed text-[#4A5D5B]">
            Visitors agree not to misuse public forms, attempt unauthorised
            access, or submit false information. Use of submitted contact data
            is governed by our{" "}
            <Link
              href="/privacy-policy"
              className="font-semibold text-[#1E5F5B] underline"
            >
              Privacy Policy
            </Link>
            .
          </p>
        </section>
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
    <div className="bg-[#F8FAF9]">
      <section className="border-b border-[#D8E3E1] bg-gradient-to-b from-[#EEF4F3] to-[#F8FAF9]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <FileText
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>Terms &amp; Disclaimers</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Terms of Use &amp; Disclaimers
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Institutional terms and important informational boundaries for
              visitors using our website.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<TermsFallback />}>
        <TermsContent />
      </Suspense>
    </div>
  );
}
