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
import {
  getPublicSettings,
  isVerifiedValue,
  resolveCampusContact,
} from "@/lib/public-settings";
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
  const useFallbackSections = contactPage === null;
  const heroSection = sections.get("hero");
  const introSection = sections.get("intro");
  const enquirySection = sections.get("enquiry_form");

  const showIntro = useFallbackSections || Boolean(introSection);
  const showEnquiryForm = useFallbackSections || Boolean(enquirySection);

  const heroBadge = getSectionString(
    heroSection?.bodyJson,
    "badgeText",
    `${settings.contact_info.city}, ${settings.contact_info.district}, ${settings.contact_info.state}`,
  );
  const heroHeading =
    heroSection?.heading?.trim() || contactPage?.title || "Contact Us";
  const heroSubheading =
    heroSection?.subheading?.trim() ||
    introSection?.subheading?.trim() ||
    "Confidential and supportive communication for individuals and families";

  const introHeading =
    introSection?.heading?.trim() || "Reach Our Bolpur Campus";
  const introContent = getSectionString(
    introSection?.bodyJson,
    "content",
    "Connect with our authorised office staff during verified office hours or send a confidential enquiry online.",
  );

  const enquiryHeading =
    enquirySection?.heading?.trim() || "Send Us a Message";
  const enquiryDescription =
    enquirySection?.subheading?.trim() ||
    "Use this form for general questions, appointment requests, or callback enquiries.";

  const { contact_info } = settings;
  const {
    address: verifiedAddress,
    googleMapsLink: verifiedMapLink,
    googleMapsEmbedUrl: verifiedMapEmbed,
  } = resolveCampusContact(contact_info);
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
              <span>{heroBadge}</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {heroHeading}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {heroSubheading}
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
          {showIntro ? (
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 space-y-4">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
                {introHeading}
              </h2>
              <p className="text-sm leading-relaxed text-[#4A5D5B]">
                {introContent}
              </p>

              <dl className="space-y-4 border-t border-[#F1F5F9] pt-4 text-sm">
                <div>
                  <dt className="flex items-center gap-2.5 text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    <MapPin
                      className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <span>Campus Address</span>
                  </dt>
                  <dd className="mt-1 pl-6.5 leading-relaxed text-[#1A2423]">
                    {verifiedAddress}
                  </dd>
                </div>

                {verifiedPhones.length > 0 ? (
                  <div>
                    <dt className="flex items-center gap-2.5 text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                      <Phone
                        className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <span>Telephone</span>
                    </dt>
                    <dd className="mt-1 space-y-1 pl-6.5">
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
                ) : null}

                {verifiedWhatsapp && whatsappDigits.length >= 7 ? (
                  <div>
                    <dt className="flex items-center gap-2.5 text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                      <MessageCircle
                        className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <span>WhatsApp</span>
                    </dt>
                    <dd className="mt-1 pl-6.5">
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
                ) : null}

                {verifiedEmail ? (
                  <div>
                    <dt className="flex items-center gap-2.5 text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                      <Mail
                        className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <span>Official Email</span>
                    </dt>
                    <dd className="mt-1 pl-6.5">
                      <a
                        href={`mailto:${verifiedEmail}`}
                        className="break-all font-semibold text-[#144542] hover:underline"
                      >
                        {verifiedEmail}
                      </a>
                    </dd>
                  </div>
                ) : null}

                {verifiedHours ? (
                  <div>
                    <dt className="flex items-center gap-2.5 text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                      <Clock
                        className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <span>Office Hours</span>
                    </dt>
                    <dd className="mt-1 pl-6.5 text-[#1A2423]">{verifiedHours}</dd>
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
          ) : null}

          {/* Contact / Enquiry Form Column */}
          {showEnquiryForm ? (
          <div className={showIntro ? "lg:col-span-7" : "lg:col-span-12"}>
            <EnquiryForm
              defaultCategory="GENERAL"
              sourcePage="/contact"
              heading={enquiryHeading}
              description={enquiryDescription}
            />
          </div>
          ) : null}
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
