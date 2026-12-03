import Link from "next/link";
import { Clock, HeartHandshake, Mail, MapPin, Phone } from "lucide-react";
import { isVerifiedValue } from "@/lib/public-settings";
import type { PublicSettingsPayload } from "@/types/settings";

interface SiteFooterProps {
  settings: PublicSettingsPayload;
}

const CARE_LINKS = [
  { label: "About the Foundation", href: "/about" },
  { label: "Our Services", href: "/services" },
  { label: "Admission Process", href: "/process" },
  { label: "Our Team", href: "/team" },
  { label: "Activity Gallery", href: "/gallery" },
  { label: "Announcements", href: "/announcements" },
  { label: "Recovery Resources", href: "/blog" },
] as const;

const SUPPORT_LINKS = [
  { label: "Enquire Now", href: "/enquire" },
  { label: "Support & Donate", href: "/donate" },
  { label: "Frequently Asked Questions", href: "/faq" },
  { label: "Contact Us", href: "/contact" },
  { label: "Privacy Policy", href: "/privacy-policy" },
  { label: "Terms of Use", href: "/terms" },
] as const;

export function SiteFooter({ settings }: SiteFooterProps) {
  const { site_identity, contact_info, social_links } = settings;

  const verifiedPhones = contact_info.phones.filter((phone) =>
    isVerifiedValue(phone),
  );
  const verifiedEmail = isVerifiedValue(contact_info.email)
    ? contact_info.email
    : null;
  const verifiedAddress = isVerifiedValue(contact_info.address)
    ? contact_info.address
    : `${contact_info.city}, ${contact_info.district}, ${contact_info.state}`;
  const verifiedOfficeHours = isVerifiedValue(contact_info.officeHours)
    ? contact_info.officeHours
    : null;

  const socialCandidates: Array<readonly [string, string | null]> = [
    ["Facebook", social_links.facebook],
    ["Instagram", social_links.instagram],
    ["YouTube", social_links.youtube],
    ["LinkedIn", social_links.linkedin],
  ];
  const activeSocials = socialCandidates.filter(
    (entry): entry is readonly [string, string] => Boolean(entry[1]),
  );

  return (
    <footer className="border-t border-[#D8E3E1] bg-[#EEF4F3] text-[#1A2423]">
      <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-12">
          {/* Brand & Mission */}
          <div className="space-y-4 lg:col-span-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1E5F5B] text-white">
                <HeartHandshake className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]">
                  {site_identity.name}
                </p>
                <p className="text-xs font-medium text-[#4A5D5B]">
                  {site_identity.tagline} &middot; Est.{" "}
                  {site_identity.establishedYear}
                </p>
              </div>
            </div>

            <p className="max-w-sm text-sm leading-relaxed text-[#4A5D5B]">
              Supporting individuals affected by substance addiction and guiding
              families in {contact_info.city}, {contact_info.district},{" "}
              {contact_info.state} with structured care, counselling, and
              dignified recovery support.
            </p>

            {activeSocials.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {activeSocials.map(([label, url]) => (
                  <a
                    key={label}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center rounded-lg border border-[#D8E3E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#144542] transition-colors hover:bg-[#F8FAF9]"
                  >
                    {label}
                  </a>
                ))}
              </div>
            ) : null}
          </div>

          {/* Care & Information */}
          <div className="space-y-3 lg:col-span-3">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-sm font-bold tracking-wide text-[#144542] uppercase">
              Care &amp; Information
            </h2>
            <ul className="space-y-2 text-sm">
              {CARE_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-[#4A5D5B] transition-colors hover:text-[#144542] hover:underline"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Support & Legal */}
          <div className="space-y-3 lg:col-span-2">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-sm font-bold tracking-wide text-[#144542] uppercase">
              Support &amp; Trust
            </h2>
            <ul className="space-y-2 text-sm">
              {SUPPORT_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-[#4A5D5B] transition-colors hover:text-[#144542] hover:underline"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Bolpur Campus Contact */}
          <div className="space-y-3 lg:col-span-3">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-sm font-bold tracking-wide text-[#144542] uppercase">
              Bolpur Campus
            </h2>
            <ul className="space-y-2.5 text-sm text-[#4A5D5B]">
              <li className="flex items-start gap-2.5">
                <MapPin
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                  aria-hidden="true"
                />
                <span>{verifiedAddress}</span>
              </li>

              {verifiedPhones.map((phone) => (
                <li key={phone} className="flex items-center gap-2.5">
                  <Phone
                    className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                  <a
                    href={`tel:${phone.replace(/[^\d+]/g, "")}`}
                    className="font-medium text-[#144542] hover:underline"
                  >
                    {phone}
                  </a>
                </li>
              ))}

              {verifiedEmail ? (
                <li className="flex items-center gap-2.5">
                  <Mail
                    className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                  <a
                    href={`mailto:${verifiedEmail}`}
                    className="break-all font-medium text-[#144542] hover:underline"
                  >
                    {verifiedEmail}
                  </a>
                </li>
              ) : null}

              {verifiedOfficeHours ? (
                <li className="flex items-start gap-2.5">
                  <Clock
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                  <span>{verifiedOfficeHours}</span>
                </li>
              ) : null}
            </ul>

            <Link
              href="/enquire"
              className="mt-2 inline-flex min-h-10 items-center justify-center rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-xs font-semibold text-[#1E5F5B] transition-colors hover:bg-[#1E5F5B] hover:text-white"
            >
              Submit a Confidential Enquiry
            </Link>
          </div>
        </div>

        {/* Ethical Disclaimer & Copyright */}
        <div className="mt-10 flex flex-col gap-3 border-t border-[#D8E3E1] pt-6 text-xs text-[#4A5D5B] sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-2xl leading-relaxed">
            Information on this website is for awareness and institutional
            guidance only and is not a substitute for an individual medical
            assessment. Enquiries are handled confidentially.
          </p>
          <p className="shrink-0 font-medium text-[#1A2423]">
            &copy; Est. {site_identity.establishedYear} {site_identity.name}
          </p>
        </div>
      </div>
    </footer>
  );
}
