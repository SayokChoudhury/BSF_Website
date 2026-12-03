import Link from "next/link";
import { ArrowRight, Compass } from "lucide-react";

const HELPFUL_ROUTES = [
  { label: "Homepage", href: "/" },
  { label: "Our Services", href: "/services" },
  { label: "Admission Process", href: "/process" },
  { label: "Contact Us", href: "/contact" },
] as const;

export default function NotFoundPage() {
  return (
    <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 lg:px-10">
      <div className="mx-auto max-w-2xl rounded-xl border border-[#D8E3E1] bg-white p-8 shadow-xs sm:p-10">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-[#EEF4F3] px-3.5 py-1 text-xs font-semibold text-[#144542]">
          <Compass className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
          <span>404 &middot; Page Not Found</span>
        </div>

        <h1 className="mt-5 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
          We could not find the page you requested
        </h1>

        <p className="mt-3 max-w-[60ch] text-base leading-relaxed text-[#4A5D5B]">
          The page may have been moved, renamed, or is no longer published. Use
          the links below to explore our services, learn about our admission
          process, or submit a confidential enquiry.
        </p>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Link
            href="/enquire"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
          >
            <span>Enquire Confidentially</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>

          <Link
            href="/"
            className="inline-flex min-h-12 items-center justify-center rounded-lg border-[1.5px] border-[#1E5F5B] bg-white px-5 py-2.5 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
          >
            Return to Homepage
          </Link>
        </div>

        <div className="mt-8 border-t border-[#D8E3E1] pt-6">
          <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
            Helpful Sections
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {HELPFUL_ROUTES.map((route) => (
              <Link
                key={route.href}
                href={route.href}
                className="inline-flex min-h-10 items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-3.5 py-2 text-sm font-medium text-[#144542] transition-colors hover:bg-[#EEF4F3]"
              >
                {route.label}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
