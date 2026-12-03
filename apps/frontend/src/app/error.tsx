"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, HeartHandshake, RefreshCw } from "lucide-react";

interface GlobalErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ reset }: GlobalErrorPageProps) {
  return (
    <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 lg:px-10">
      <div className="mx-auto max-w-2xl rounded-xl border border-[#D8E3E1] bg-white p-8 shadow-xs sm:p-10">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[#EEF4F3] text-[#1E5F5B]">
          <HeartHandshake className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="mt-5 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
          We are temporarily unable to load this page
        </h1>

        <p className="mt-3 max-w-[60ch] text-base leading-relaxed text-[#4A5D5B]">
          Our information service may be undergoing brief maintenance or
          experiencing a temporary connection delay. You can retry loading this
          page or reach our team directly using our enquiry and contact pages.
        </p>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Try Again</span>
          </button>

          <Link
            href="/enquire"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border-[1.5px] border-[#1E5F5B] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
          >
            <span>Enquire Confidentially</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>

          <Link
            href="/"
            className="inline-flex min-h-12 items-center justify-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-5 py-2.5 text-sm font-medium text-[#1A2423] transition-colors hover:bg-[#EEF4F3]"
          >
            Return Home
          </Link>
        </div>
      </div>
    </section>
  );
}
