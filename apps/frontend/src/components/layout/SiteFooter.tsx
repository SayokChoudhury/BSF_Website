import Link from "next/link";
import {
  Clock,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
} from "lucide-react";
import { BrandLogoMark } from "@/components/layout/BrandLogoMark";
import { FooterCampusMap } from "@/components/layout/FooterCampusMap";
import { isVerifiedValue, resolveContactDetails } from "@/lib/public-settings";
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

type SocialPlatformKey = "facebook" | "youtube" | "instagram" | "linkedin";

interface SocialPlatformMeta {
  key: SocialPlatformKey;
  label: string;
}

const SOCIAL_PLATFORMS: readonly SocialPlatformMeta[] = [
  { key: "youtube", label: "YouTube" },
  { key: "facebook", label: "Facebook" },
  { key: "instagram", label: "Instagram" },
  { key: "linkedin", label: "LinkedIn" },
];

function SocialBrandIcon({ platform }: { platform: SocialPlatformKey }) {
  switch (platform) {
    case "youtube":
      return (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5 shrink-0"
          aria-hidden="true"
        >
          <path
            fill="#FF0000"
            d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814Z"
          />
          <path fill="#FFFFFF" d="M9.545 15.568V8.432L15.818 12l-6.273 3.568Z" />
        </svg>
      );
    case "facebook":
      return (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5 shrink-0"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="12" fill="#1877F2" />
          <path
            fill="#FFFFFF"
            d="M16.671 15.469 17.203 12h-3.328V9.75c0-.949.465-1.875 1.957-1.875h1.515V4.922s-1.375-.234-2.688-.234c-2.742 0-4.534 1.662-4.534 4.672V12H7.08v3.469h3.045V23.85a12.11 12.11 0 0 0 3.75 0v-8.381h2.796Z"
          />
        </svg>
      );
    case "instagram":
      return (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5 shrink-0"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="bsf-ig-grad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#FD5949" />
              <stop offset="50%" stopColor="#D6249F" />
              <stop offset="100%" stopColor="#285AEB" />
            </linearGradient>
          </defs>
          <rect width="24" height="24" rx="6" fill="url(#bsf-ig-grad)" />
          <circle
            cx="12"
            cy="12"
            r="4.2"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="1.9"
          />
          <circle cx="17.4" cy="6.6" r="1.2" fill="#FFFFFF" />
        </svg>
      );
    case "linkedin":
      return (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5 shrink-0"
          aria-hidden="true"
        >
          <rect width="24" height="24" rx="4" fill="#0A66C2" />
          <path
            fill="#FFFFFF"
            d="M6.94 8.5a1.56 1.56 0 1 1 0-3.12 1.56 1.56 0 0 1 0 3.12ZM5.6 18.4h2.68V9.85H5.6v8.55Zm4.5 0h2.68v-4.74c0-1.25.24-2.46 1.79-2.46 1.53 0 1.55 1.43 1.55 2.54v4.66h2.68v-5.2c0-2.55-.55-4.51-3.53-4.51-1.43 0-2.39.79-2.78 1.53h-.04V9.85h-2.57c.04.78 0 8.55 0 8.55Z"
          />
        </svg>
      );
  }
}

export function SiteFooter({ settings }: SiteFooterProps) {
  const { site_identity, contact_info, social_links } = settings;

  const {
    address: verifiedAddress,
    city,
    phones: verifiedPhones,
    whatsappNumber: verifiedWhatsapp,
    whatsappHref,
    email: verifiedEmail,
    officeHours: verifiedOfficeHours,
    googleMapsLink: resolvedMapLink,
    googleMapsEmbedUrl: resolvedMapEmbed,
  } = resolveContactDetails(contact_info);

  const activeSocials = SOCIAL_PLATFORMS.flatMap((platform) => {
    const rawUrl = social_links[platform.key];
    if (!isVerifiedValue(rawUrl)) {
      return [];
    }
    const trimmed = rawUrl.trim();
    if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) {
      return [];
    }
    return [{ ...platform, url: trimmed }];
  });

  return (
    <footer className="relative z-10 border-t border-[#D8E3E1] bg-[#EEF4F3]/90 text-[#1A2423] backdrop-blur-[2px]">
      <div className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6 lg:px-10">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-12">
          {/* Brand & Mission */}
          <div className="space-y-4 md:col-span-2 lg:col-span-3">
            <div className="flex items-center gap-3">
              <BrandLogoMark
                siteIdentity={site_identity}
                surfaceClassName="bg-white"
              />
              <div>
                <p className="font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]">
                  {site_identity.name}
                </p>
                <p className="text-xs font-medium text-[#4A5D5B]">
                  {site_identity.tagline} &middot; Estd.{" "}
                  {site_identity.establishedYear}
                </p>
              </div>
            </div>

            <p className="max-w-sm text-sm leading-relaxed text-[#4A5D5B]">
              Supporting individuals affected by substance addiction and guiding
              families all over India with structured care, counselling, and
              dignified recovery support.
            </p>

            {activeSocials.length > 0 ? (
              <div className="space-y-2 pt-1">
                <p className="text-xs font-semibold tracking-wide text-[#144542] uppercase">
                  Connect With Us
                </p>
                <div className="flex flex-wrap gap-2.5">
                  {activeSocials.map((social) => (
                    <a
                      key={social.key}
                      href={social.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Follow ${site_identity.name} on ${social.label}`}
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#D8E3E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#144542] shadow-2xs transition-all hover:border-[#1E5F5B]/50 hover:bg-[#F8FAF9]"
                    >
                      <SocialBrandIcon platform={social.key} />
                      <span>{social.label}</span>
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* Care & Information */}
          <div className="space-y-3 lg:col-span-2">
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

          {/* Bolpur Campus Contact & Side-by-Side Compact Map */}
          <div className="space-y-3 md:col-span-2 lg:col-span-5">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-sm font-bold tracking-wide text-[#144542] uppercase">
              {city} Campus
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
              <ul className="space-y-2 text-sm text-[#4A5D5B]">
                <li className="flex items-start gap-2">
                  <MapPin
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                  <span>{verifiedAddress}</span>
                </li>

                {verifiedPhones.map((phone) => (
                  <li key={phone} className="flex items-center gap-2">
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

                {verifiedWhatsapp && whatsappHref ? (
                  <li className="flex items-center gap-2">
                    <MessageCircle
                      className="h-4 w-4 shrink-0 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#144542] hover:underline"
                    >
                      <span>WhatsApp: {verifiedWhatsapp}</span>
                      <ExternalLink
                        className="h-3 w-3 shrink-0"
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ) : null}

                {verifiedEmail ? (
                  <li className="flex items-center gap-2">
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
                  <li className="flex items-start gap-2">
                    <Clock
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
                      aria-hidden="true"
                    />
                    <span>{verifiedOfficeHours}</span>
                  </li>
                ) : null}
              </ul>

              <div className="space-y-2.5">
                <FooterCampusMap
                  embedUrl={resolvedMapEmbed}
                  mapsLinkUrl={resolvedMapLink}
                  locationLabel={verifiedAddress}
                  siteName={site_identity.name}
                />

                <Link
                  href="/enquire"
                  className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-[#1E5F5B] bg-white px-3 py-2 text-xs font-semibold text-[#1E5F5B] transition-colors hover:bg-[#1E5F5B] hover:text-white"
                >
                  Submit a Confidential Enquiry
                </Link>
              </div>
            </div>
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
            &copy; Estd. {site_identity.establishedYear} {site_identity.name}
          </p>
        </div>
      </div>
    </footer>
  );
}
