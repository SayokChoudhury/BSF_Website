import Link from "next/link";
import { ArrowRight, Clock, Mail, MapPin, Phone } from "lucide-react";
import { getSectionString, resolveSafeCtaHref } from "@/lib/cms-data";
import { isVerifiedValue, resolveCampusContact } from "@/lib/public-settings";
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
  const { address: verifiedAddress, googleMapsLink: verifiedMapLink } =
    resolveCampusContact(contactInfo);
  const verifiedPhones = contactInfo.phones.filter((p) => isVerifiedValue(p));
  const verifiedEmail = isVerifiedValue(contactInfo.email)
    ? contactInfo.email
    : null;
  const verifiedHours = isVerifiedValue(contactInfo.officeHours)
    ? contactInfo.officeHours
    : null;

  const contactEyebrow =
    contactSection?.subheading?.trim() || "Reach Our Bolpur Office";
  const contactHeading = contactSection?.heading?.trim() || "Contact Summary";
  const contactDescription = getSectionString(
    contactSection?.bodyJson,
    "content",
    `Individuals and family members can reach out confidentially for admission guidance, counselling enquiries, or institutional visits in ${contactInfo.city}, ${contactInfo.district}.`,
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
  const mapCtaLabel = getSectionString(
    contactSection?.bodyJson,
    "mapCtaLabel",
    "Open in Google Maps",
  );
  const customMapHref = getSectionString(
    contactSection?.bodyJson,
    "mapCtaHref",
    "",
  );
  const resolvedMapHref = customMapHref
    ? resolveSafeCtaHref(customMapHref, verifiedMapLink ?? "")
    : verifiedMapLink;

  const locationLabel = getSectionString(
    contactSection?.bodyJson,
    "locationLabel",
    "Location",
  );
  const resolvedLocation = getSectionString(
    contactSection?.bodyJson,
    "locationText",
    verifiedAddress,
  );

  const telephoneLabel = getSectionString(
    contactSection?.bodyJson,
    "telephoneLabel",
    "Telephone",
  );
  const customTelephoneRaw = getSectionString(
    contactSection?.bodyJson,
    "telephoneText",
    "",
  );
  const resolvedPhones = customTelephoneRaw
    ? customTelephoneRaw
        .split(",")
        .map((phone) => phone.trim())
        .filter(Boolean)
    : verifiedPhones;

  const emailLabel = getSectionString(
    contactSection?.bodyJson,
    "emailLabel",
    "Official Email",
  );
  const resolvedEmail = getSectionString(
    contactSection?.bodyJson,
    "emailAddress",
    verifiedEmail ?? "",
  );

  const officeHoursLabel = getSectionString(
    contactSection?.bodyJson,
    "officeHoursLabel",
    "Office Hours",
  );
  const resolvedHours = getSectionString(
    contactSection?.bodyJson,
    "officeHoursText",
    verifiedHours ?? "",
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
      <section className="border-t border-[#D8E3E1] bg-white">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
          <div className="grid gap-8 rounded-xl border border-[#D8E3E1] bg-[#F8FAF9] p-6 sm:p-10 lg:grid-cols-12">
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
                {resolvedMapHref ? (
                  <a
                    href={resolvedMapHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center rounded-lg border border-[#D8E3E1] bg-white px-4 py-2 text-sm font-medium text-[#144542] transition-colors hover:bg-[#EEF4F3]"
                  >
                    {mapCtaLabel}
                  </a>
                ) : null}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  <span>{locationLabel}</span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[#1A2423]">
                  {resolvedLocation}
                </p>
              </div>

              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>{telephoneLabel}</span>
                </div>
                {resolvedPhones.length > 0 ? (
                  <div className="mt-2 space-y-1">
                    {resolvedPhones.map((phone) => (
                      <a
                        key={phone}
                        href={`tel:${phone.replace(/[^\d+]/g, "")}`}
                        className="block text-sm font-semibold text-[#144542] hover:underline"
                      >
                        {phone}
                      </a>
                    ))}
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
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>{emailLabel}</span>
                </div>
                {resolvedEmail ? (
                  <a
                    href={`mailto:${resolvedEmail}`}
                    className="mt-2 block break-all text-sm font-semibold text-[#144542] hover:underline"
                  >
                    {resolvedEmail}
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
                  <span>{officeHoursLabel}</span>
                </div>
                <p className="mt-2 text-sm text-[#1A2423]">
                  {resolvedHours || "Verified hours displayed once published."}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
      ) : null}

      {/* 12. Call-to-Action */}
      {showCta ? (
      <section className="bg-[#144542] text-white">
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
