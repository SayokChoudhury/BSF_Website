import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, HelpCircle } from "lucide-react";
import { FaqAccordionClient } from "@/components/faq/FaqAccordionClient";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { deferPrerenderOnOffline, getCachedFaqs } from "@/lib/cms-data";
import { getPublicSettings } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildPageMetadata({
    title: "Frequently Asked Questions",
    description:
      "Answers to common questions from individuals and families about rehabilitation, counselling, and enquiries at Bolpur Shanti Foundation.",
    path: "/faq",
    settings,
  });
}

async function FaqContent() {
  const result = await getCachedFaqs();
  const isOffline = !result.ok && result.isOffline;
  await deferPrerenderOnOffline(isOffline);
  const groups = result.ok ? result.data : [];

  return (
    <div className="mx-auto max-w-[1200px] space-y-10 px-4 py-12 sm:px-6 lg:px-10">
      {isOffline ? (
        <BackendFallbackCard
          title="FAQs are temporarily unavailable"
          description="We are unable to load frequently asked questions right now. Please contact our Bolpur team directly using the enquiry form."
        />
      ) : (
        <FaqAccordionClient groups={groups} />
      )}

      <section className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6 sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-1.5">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              Still have a question?
            </h2>
            <p className="text-sm leading-relaxed text-[#4A5D5B]">
              Reach out confidentially and an authorised staff member will
              guide you patiently.
            </p>
          </div>
          <Link
            href="/enquire"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
          >
            <span>Submit an Enquiry</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  );
}

function FaqFallback() {
  return (
    <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-12 sm:px-6 lg:px-10">
      <div className="h-14 animate-pulse rounded-xl bg-[#EEF4F3]" />
      <div className="h-64 animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function FaqPage() {
  return (
    <div className="bg-[#F8FAF9]">
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/60 to-[#F8FAF9]/40 backdrop-blur-[1px]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <HelpCircle
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>Guidance &amp; Answers</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Frequently Asked Questions
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Clear answers about rehabilitation care, family involvement, and
              confidential admission enquiries.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<FaqFallback />}>
        <FaqContent />
      </Suspense>
    </div>
  );
}
