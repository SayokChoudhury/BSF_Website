import Link from "next/link";
import { ArrowRight, Clock, Mail, MapPin, Phone } from "lucide-react";
import { isVerifiedValue } from "@/lib/public-settings";
import type { PublicContactInfo } from "@/types/settings";

interface HomeContactAndCtaProps {
  contactInfo: PublicContactInfo;
}

export function HomeContactAndCta({ contactInfo }: HomeContactAndCtaProps) {
  const verifiedAddress = isVerifiedValue(contactInfo.address)
    ? contactInfo.address
    : `${contactInfo.city}, ${contactInfo.district}, ${contactInfo.state}`;
  const verifiedPhones = contactInfo.phones.filter((p) => isVerifiedValue(p));
  const verifiedEmail = isVerifiedValue(contactInfo.email)
    ? contactInfo.email
    : null;
  const verifiedHours = isVerifiedValue(contactInfo.officeHours)
    ? contactInfo.officeHours
    : null;
  const verifiedMapLink = isVerifiedValue(contactInfo.googleMapsLink)
    ? contactInfo.googleMapsLink
    : null;

  return (
    <>
      {/* 11. Contact Summary */}
      <section className="border-t border-[#D8E3E1] bg-white">
        <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-10">
          <div className="grid gap-8 rounded-xl border border-[#D8E3E1] bg-[#F8FAF9] p-6 sm:p-10 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
                Reach Our Bolpur Office
              </p>
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423] sm:text-3xl">
                Contact Summary
              </h2>
              <p className="text-sm leading-relaxed text-[#4A5D5B]">
                Individuals and family members can reach out confidentially
                for admission guidance, counselling enquiries, or institutional
                visits in {contactInfo.city}, {contactInfo.district}.
              </p>
              <div className="pt-2 flex flex-wrap gap-3">
                <Link
                  href="/contact"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
                >
                  <span>Full Contact Page</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                {verifiedMapLink ? (
                  <a
                    href={verifiedMapLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center rounded-lg border border-[#D8E3E1] bg-white px-4 py-2 text-sm font-medium text-[#144542] transition-colors hover:bg-[#EEF4F3]"
                  >
                    Open in Google Maps
                  </a>
                ) : null}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  <span>Location</span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[#1A2423]">
                  {verifiedAddress}
                </p>
              </div>

              <div className="rounded-lg border border-[#D8E3E1] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1E5F5B] uppercase">
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>Telephone</span>
                </div>
                {verifiedPhones.length > 0 ? (
                  <div className="mt-2 space-y-1">
                    {verifiedPhones.map((phone) => (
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
                  <span>Official Email</span>
                </div>
                {verifiedEmail ? (
                  <a
                    href={`mailto:${verifiedEmail}`}
                    className="mt-2 block break-all text-sm font-semibold text-[#144542] hover:underline"
                  >
                    {verifiedEmail}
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
                  <span>Office Hours</span>
                </div>
                <p className="mt-2 text-sm text-[#1A2423]">
                  {verifiedHours ?? "Verified hours displayed once published."}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 12. Call-to-Action */}
      <section className="bg-[#144542] text-white">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-14 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-10">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-white sm:text-3xl">
              Taking the First Step Begins with a Safe Conversation
            </h2>
            <p className="text-base leading-relaxed text-[#E0F5F2]">
              Whether you are seeking guidance for yourself or a family member,
              our team responds with patience, confidentiality, and clarity.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/enquire"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-white px-6 py-3 text-base font-semibold text-[#144542] transition-colors hover:bg-[#EEF4F3]"
            >
              <span>Enquire Confidentially</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/process"
              className="inline-flex min-h-12 items-center justify-center rounded-lg border border-white/40 px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-white/10"
            >
              View Admission Process
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
