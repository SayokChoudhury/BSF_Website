import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Clock,
  ExternalLink,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  ShieldCheck,
} from "lucide-react";
import { EnquiryForm } from "@/components/forms/EnquiryForm";
import { getPublicSettings, resolveContactDetails } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";
import { ENQUIRY_CATEGORIES } from "@/lib/validators";
import type { EnquiryCategory } from "@/types/api";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildPageMetadata({
    title: "Enquire Confidentially",
    description:
      "Submit a confidential admission, counselling, donation, or general enquiry to Bolpur Shanti Foundation.",
    path: "/enquire",
    settings,
  });
}

function resolveCategoryParam(raw?: string): EnquiryCategory {
  const upper = raw?.trim().toUpperCase();
  if (
    upper &&
    (ENQUIRY_CATEGORIES as readonly string[]).includes(upper)
  ) {
    return upper as EnquiryCategory;
  }
  return "ADMISSION";
}

async function EnquireContent({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const [resolvedParams, settings] = await Promise.all([
    searchParams,
    getPublicSettings(),
  ]);

  const defaultCategory = resolveCategoryParam(resolvedParams.category);
  const {
    city,
    phones: verifiedPhones,
    whatsappNumber: verifiedWhatsapp,
    whatsappHref,
    email: verifiedEmail,
    officeHours: verifiedHours,
  } = resolveContactDetails(settings.contact_info);

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <EnquiryForm
            defaultCategory={defaultCategory}
            sourcePage="/enquire"
          />
        </div>

        <aside className="space-y-5 lg:col-span-4">
          <div className="rounded-xl border border-[#D8E3E1] bg-white p-6">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
              What Happens After You Enquire
            </h2>
            <ol className="mt-4 space-y-3 text-sm text-[#4A5D5B]">
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EEF4F3] text-xs font-bold text-[#144542]">
                  1
                </span>
                <span>
                  You receive a unique reference code immediately upon
                  submission.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EEF4F3] text-xs font-bold text-[#144542]">
                  2
                </span>
                <span>
                  An authorised staff member reviews your request confidentially.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EEF4F3] text-xs font-bold text-[#144542]">
                  3
                </span>
                <span>
                  We reach out via your preferred method to guide you on
                  assessment and next steps.
                </span>
              </li>
            </ol>

            <Link
              href="/process"
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5F5B] hover:underline"
            >
              <span>Read the 8-stage process</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#144542] uppercase">
              <ShieldCheck className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
              <span>Direct Support</span>
            </div>

            {verifiedPhones.length > 0 ? (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#4A5D5B]">
                  Office Telephone
                </p>
                {verifiedPhones.map((phone) => (
                  <a
                    key={phone}
                    href={`tel:${phone.replace(/[^\d+]/g, "")}`}
                    className="flex items-center gap-2 text-sm font-semibold text-[#144542] hover:underline"
                  >
                    <Phone className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
                    <span>{phone}</span>
                  </a>
                ))}
              </div>
            ) : null}

            {verifiedWhatsapp && whatsappHref ? (
              <div className="space-y-1">
                <p className="text-xs font-medium text-[#4A5D5B]">WhatsApp</p>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#144542] hover:underline"
                >
                  <MessageCircle className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
                  <span>{verifiedWhatsapp}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            ) : null}

            {verifiedEmail ? (
              <div className="space-y-1">
                <p className="text-xs font-medium text-[#4A5D5B]">
                  Official Email
                </p>
                <a
                  href={`mailto:${verifiedEmail}`}
                  className="flex items-center gap-2 break-all text-sm font-semibold text-[#144542] hover:underline"
                >
                  <Mail className="h-4 w-4 shrink-0 text-[#1E5F5B]" aria-hidden="true" />
                  <span>{verifiedEmail}</span>
                </a>
              </div>
            ) : null}

            {verifiedPhones.length === 0 && !whatsappHref && !verifiedEmail ? (
              <p className="text-sm text-[#4A5D5B]">
                Submit the enquiry form to request a confidential callback from
                our {city} campus team.
              </p>
            ) : null}

            {verifiedHours ? (
              <p className="flex items-center gap-2 pt-1 text-xs text-[#4A5D5B]">
                <Clock className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
                <span>{verifiedHours}</span>
              </p>
            ) : null}

            <div className="pt-2">
              <Link
                href="/contact"
                className="text-xs font-semibold text-[#1E5F5B] hover:underline"
              >
                View Bolpur campus address &amp; contact options &rarr;
              </Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function EnquireFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="h-96 animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function EnquirePage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  return (
    <div className="bg-[#F8FAF9]">
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/60 to-[#F8FAF9]/40 backdrop-blur-[1px]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Lock className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
              <span>Confidential &amp; Respectful Intake</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Submit a Confidential Enquiry
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Whether you are enquiring for yourself, a family member,
              counselling, or institutional support, our team handles every
              message privately.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<EnquireFallback />}>
        <EnquireContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
