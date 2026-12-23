import Link from "next/link";
import {
  ArrowRight,
  Clock,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
} from "lucide-react";
import { getSectionString, resolveSafeCtaHref } from "@/lib/cms-data";
import { resolveContactSummaryTiles } from "@/lib/public-settings";
import type { PageSectionView } from "@/types/api";
import type { PublicContactInfo } from "@/types/settings";

interface HomeContactAndCtaProps {
  contactInfo: PublicContactInfo;
  contactSection?: PageSectionView;
  ctaSection?: PageSectionView;
  showContact?: boolean;
  showCta?: boolean;
}

export function HomeContactAndCta({
  contactInfo,
  contactSection,
  ctaSection,
  showContact = true,
  showCta = true,
}: HomeContactAndCtaProps) {
  const tiles = resolveContactSummaryTiles(
    contactInfo,
    contactSection?.bodyJson,
  );

  const contactEyebrow =
    contactSection?.subheading?.trim() || `Reach Our ${tiles.city} Office`;
  const contactHeading = contactSection?.heading?.trim() || "Contact Summary";
  const contactDescription = getSectionString(
    contactSection?.bodyJson,
    "content",
    `Individuals and family members can reach out confidentially for admission guidance, counselling enquiries, or institutional visits in ${tiles.city}, ${tiles.district}.`,
  );
  const contactCtaLabel = getSectionString(
    contactSection?.bodyJson,
    "ctaLabel",
    "Full Contact Page",
  );
  const contactCtaHref = resolveSafeCtaHref(
    getSectionString(contactSection?.bodyJson, "ctaHref", "/contact"),
    "/contact",
  );

  const ctaHeading =
    ctaSection?.heading?.trim() ||
    "Taking the First Step Begins with a Safe Conversation";
  const ctaBody = getSectionString(
    ctaSection?.bodyJson,
    "content",
    "Whether you are seeking guidance for yourself or a family member, our team responds with patience, confidentiality, and clarity.",
  );
  const ctaPrimaryLabel = getSectionString(
    ctaSection?.bodyJson,
    "primaryCtaLabel",
    "Enquire Confidentially",
  );
  const ctaPrimaryHref = resolveSafeCtaHref(
    getSectionString(ctaSection?.bodyJson, "primaryCtaHref", "/enquire"),
    "/enquire",
  );
  const ctaSecondaryLabel = getSectionString(
    ctaSection?.bodyJson,
    "secondaryCtaLabel",
    "View Admission Process",
  );
  const ctaSecondaryHref = resolveSafeCtaHref(
    getSectionString(ctaSection?.bodyJson, "secondaryCtaHref", "/process"),
    "/process",
  );

  return (
    <>
      {/* 11. Contact Summary */}
      {showContact ? (
      <section className="border-t border-[#D8E3E1]/80 bg-white/40">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
          <div className="grid gap-8 rounded-xl border border-[#D8E3E1] bg-[#F8FAF9]/90 p-6 shadow-[0_2px_16px_-4px_rgba(20,69,66,0.06)] backdrop-blur-sm sm:p-10 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
                {contactEyebrow}
              </p>
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
                {contactHeading}
              </h2>
              <p className="text-sm leading-relaxed text-[#4A5D5B]">
                {contactDescription}
              </p>
              <div className="pt-2 flex flex-wrap gap-3">
                <Link
                  href={contactCtaHref}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
                >
                  <span>{contactCtaLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                {tiles.mapHref ? (
                  <a
                    href={tiles.mapHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center rounded-lg border border-[#D8E3E1] bg-white px-4 py-2 text-sm font-medium text-[#144542] transition-colors hover:bg-[#EEF4F3]"
                  >
                    {tiles.mapCtaLabel}
                  </a>
                ) : null}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4 sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                    <MapPin className="h-4 w-4" aria-hidden="true" />
                    <span>{tiles.locationLabel}</span>
                  </div>
                  {tiles.mapHref ? (
                    <a
                      href={tiles.mapHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E5F5B] hover:underline"
                    >
                      <span>{tiles.mapCtaLabel}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[#1A2423]">
                  {tiles.address}
                </p>
                <p className="mt-1 text-xs font-medium text-[#4A5D5B]">
                  {tiles.regionFull}
                </p>
              </div>

              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>{tiles.telephoneLabel}</span>
                </div>
                {tiles.phones.length > 0 ? (
                  <div className="mt-2 space-y-1">
                    {tiles.phones.map((phone) =>
                      phone.href ? (
                        <a
                          key={phone.display}
                          href={phone.href}
                          className="block text-sm font-semibold text-[#144542] hover:underline"
                        >
                          {phone.display}
                        </a>
                      ) : (
                        <p
                          key={phone.display}
                          className="text-sm font-semibold text-[#144542]"
                        >
                          {phone.display}
                        </p>
                      ),
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-[#4A5D5B]">
                    Please use our{" "}
                    <Link
                      href="/enquire"
                      className="font-semibold text-[#1E5F5B] underline"
                    >
                      confidential enquiry form
                    </Link>{" "}
                    for a callback.
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  <span>{tiles.whatsappLabel}</span>
                </div>
                {tiles.whatsappNumber ? (
                  tiles.whatsappHref ? (
                    <a
                      href={tiles.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-[#144542] hover:underline"
                    >
                      <span>{tiles.whatsappNumber}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <p className="mt-2 text-sm font-semibold text-[#144542]">
                      {tiles.whatsappNumber}
                    </p>
                  )
                ) : (
                  <p className="mt-2 text-sm text-[#4A5D5B]">
                    Reach us via our{" "}
                    <Link
                      href="/enquire"
                      className="font-semibold text-[#1E5F5B] underline"
                    >
                      confidential enquiry form
                    </Link>
                    .
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>{tiles.emailLabel}</span>
                </div>
                {tiles.email ? (
                  <a
                    href={`mailto:${tiles.email}`}
                    className="mt-2 block break-all text-sm font-semibold text-[#144542] hover:underline"
                  >
                    {tiles.email}
                  </a>
                ) : (
                  <p className="mt-2 text-sm text-[#4A5D5B]">
                    Direct messages are received via{" "}
                    <Link
                      href="/enquire"
                      className="font-semibold text-[#1E5F5B] underline"
                    >
                      /enquire
                    </Link>
                    .
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  <span>{tiles.officeHoursLabel}</span>
                </div>
                <p className="mt-2 text-sm text-[#1A2423]">
                  {tiles.officeHours ||
                    "Verified hours displayed once published."}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
      ) : null}

      {/* 12. Call-to-Action */}
      {showCta ? (
      <section className="bg-[#144542]/95 text-white backdrop-blur-[2px]">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-14 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-10">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-white sm:text-3xl">
              {ctaHeading}
            </h2>
            <p className="text-base leading-relaxed text-[#E0F5F2]">
              {ctaBody}
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href={ctaPrimaryHref}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-white px-6 py-3 text-base font-semibold text-[#144542] transition-colors hover:bg-[#EEF4F3]"
            >
              <span>{ctaPrimaryLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href={ctaSecondaryHref}
              className="inline-flex min-h-12 items-center justify-center rounded-lg border border-white/40 px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-white/10"
            >
              {ctaSecondaryLabel}
            </Link>
          </div>
        </div>
      </section>
      ) : null}
    </>
  );
}
