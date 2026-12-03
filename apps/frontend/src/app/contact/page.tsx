import { Suspense } from "react";
import type { Metadata } from "next";
import {
  Clock,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
} from "lucide-react";
import { EnquiryForm } from "@/components/forms/EnquiryForm";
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
  const [settings, contactResult] = await Promise.all([
    getPublicSettings(),
    getCachedPage("contact"),
  ]);
  const page = contactResult.ok ? contactResult.data : null;

  return buildPageMetadata({
    title: page?.seoTitle ?? "Contact Us",
    description:
      page?.seoDescription ??
      "Contact Bolpur Shanti Foundation in Bolpur, Birbhum, West Bengal via telephone, WhatsApp, email, or confidential enquiry form.",
    path: "/contact",
    settings,
  });
}

async function ContactContent() {
  const previewToken = await getOptionalPreviewToken();
  const [settings, contactResult] = await Promise.all([
    getPublicSettings(),
    getPageWithOptionalDraft("contact", previewToken),
  ]);

  const contactPage = contactResult.ok ? contactResult.data : null;
  const sections = indexVisibleSections(contactPage?.sections);
  const introSection = sections.get("intro");

  const introHeading =
    introSection?.heading?.trim() || "Reach Our Bolpur Campus";
  const introSubheading =
    introSection?.subheading?.trim() ||
    "Confidential and supportive communication for individuals and families";
  const introContent = getSectionString(
    introSection?.bodyJson,
    "content",
    "Connect with our authorised office staff during verified office hours or send a confidential enquiry online.",
  );

  const { contact_info } = settings;
  const verifiedAddress = isVerifiedValue(contact_info.address)
    ? contact_info.address
    : `${contact_info.city}, ${contact_info.district}, ${contact_info.state}`;
  const verifiedPhones = contact_info.phones.filter((p) => isVerifiedValue(p));
  const verifiedWhatsapp = isVerifiedValue(contact_info.whatsappNumber)
    ? contact_info.whatsappNumber
    : null;
  const whatsappDigits = verifiedWhatsapp
    ? verifiedWhatsapp.replace(/\D/g, "")
    : "";
  const verifiedEmail = isVerifiedValue(contact_info.email)
    ? contact_info.email
    : null;
  const verifiedHours = isVerifiedValue(contact_info.officeHours)
    ? contact_info.officeHours
    : null;
  const verifiedMapLink = isVerifiedValue(contact_info.googleMapsLink)
    ? contact_info.googleMapsLink
    : null;
  const verifiedMapEmbed = isVerifiedValue(contact_info.googleMapsEmbedUrl)
    ? contact_info.googleMapsEmbedUrl
    : null;

  const isOffline = !contactResult.ok && contactResult.isOffline;

  return (
    <div className="bg-[#F8FAF9]">
      {/* Hero */}
      <section className="border-b border-[#D8E3E1] bg-gradient-to-b from-[#EEF4F3] to-[#F8FAF9]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <MapPin
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>
                {contact_info.city}, {contact_info.district},{" "}
                {contact_info.state}
              </span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {contactPage?.title || "Contact Us"}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {introSubheading}
            </p>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1200px] space-y-10 px-4 py-12 sm:px-6 lg:px-10">
        {isOffline ? (
          <BackendFallbackCard
            title="Live CMS contact notes are temporarily unavailable"
            description="You can still submit a confidential enquiry using the form below."
          />
        ) : null}

        <div className="grid gap-8 lg:grid-cols-12">
          {/* Contact Details Column */}
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 space-y-4">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
                {introHeading}
              </h2>
              <p className="text-sm leading-relaxed text-[#4A5D5B]">
                {introContent}
              </p>

              <dl className="space-y-4 border-t border-[#F1F5F9] pt-4 text-sm">
                <div className="flex items-start gap-3">
                  <MapPin
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                  <div>
                    <dt className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                      Campus Address
                    </dt>
                    <dd className="mt-0.5 leading-relaxed text-[#1A2423]">
                      {verifiedAddress}
                    </dd>
                  </div>
                </div>

                {verifiedPhones.length > 0 ? (
                  <div className="flex items-start gap-3">
                    <Phone
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <div>
                      <dt className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                        Telephone
                      </dt>
                      <dd className="mt-0.5 space-y-1">
                        {verifiedPhones.map((phone) => (
                          <a
                            key={phone}
                            href={`tel:${phone.replace(/[^\d+]/g, "")}`}
                            className="block font-semibold text-[#144542] hover:underline"
                          >
                            {phone}
                          </a>
                        ))}
                      </dd>
                    </div>
                  </div>
                ) : null}

                {verifiedWhatsapp && whatsappDigits.length >= 7 ? (
                  <div className="flex items-start gap-3">
                    <MessageCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <div>
                      <dt className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                        WhatsApp
                      </dt>
                      <dd className="mt-0.5">
                        <a
                          href={`https://wa.me/${whatsappDigits}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#144542] hover:underline"
                        >
                          <span>{verifiedWhatsapp}</span>
                          <ExternalLink
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </a>
                      </dd>
                    </div>
                  </div>
                ) : null}

                {verifiedEmail ? (
                  <div className="flex items-start gap-3">
                    <Mail
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <div>
                      <dt className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                        Official Email
                      </dt>
                      <dd className="mt-0.5">
                        <a
                          href={`mailto:${verifiedEmail}`}
                          className="break-all font-semibold text-[#144542] hover:underline"
                        >
                          {verifiedEmail}
                        </a>
                      </dd>
                    </div>
                  </div>
                ) : null}

                {verifiedHours ? (
                  <div className="flex items-start gap-3">
                    <Clock
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <div>
                      <dt className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                        Office Hours
                      </dt>
                      <dd className="mt-0.5 text-[#1A2423]">{verifiedHours}</dd>
                    </div>
                  </div>
                ) : null}
              </dl>

              {verifiedMapLink ? (
                <div className="pt-2">
                  <a
                    href={verifiedMapLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#1E5F5B] bg-[#F8FAF9] px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
                  >
                    <span>Open Location in Google Maps</span>
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              ) : null}
            </div>

            {verifiedMapEmbed ? (
              <div className="overflow-hidden rounded-xl border border-[#D8E3E1] bg-white">
                <iframe
                  title="Bolpur Shanti Foundation Campus Map"
                  src={verifiedMapEmbed}
                  className="h-64 w-full border-0"
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </div>
            ) : null}
          </div>

          {/* Contact / Enquiry Form Column */}
          <div className="lg:col-span-7">
            <EnquiryForm
              defaultCategory="GENERAL"
              sourcePage="/contact"
              heading="Send Us a Message"
              description="Use this form for general questions, appointment requests, or callback enquiries."
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function ContactFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="h-96 animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function ContactPage() {
  return (
    <Suspense fallback={<ContactFallback />}>
      <ContactContent />
    </Suspense>
  );
}
