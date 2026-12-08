import type { Metadata } from "next";
import {
  FALLBACK_PUBLIC_SETTINGS,
  isVerifiedValue,
} from "@/lib/public-settings";
import type { PublicSettingsPayload } from "@/types/settings";

export interface BuildPageMetadataInput {
  title?: string | null;
  description?: string | null;
  path?: string;
  ogImageUrl?: string | null;
  type?: "website" | "article";
  noIndex?: boolean;
  settings?: PublicSettingsPayload;
}

export function resolveSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) {
    return "http://localhost:3000";
  }
  try {
    return new URL(raw).toString().replace(/\/$/, "");
  } catch {
    return "http://localhost:3000";
  }
}

function buildCanonicalUrl(path: string, siteUrl: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return new URL(normalizedPath, `${siteUrl}/`).toString();
}

function formatTemplatedTitle(rawTitle: string, template: string): string {
  if (template.includes("%s")) {
    return template.replace("%s", rawTitle);
  }
  return `${rawTitle} | ${template}`;
}

/**
 * Generates Next.js Metadata (title, description, canonical URL, Open Graph,
 * and optional noindex robots directives) using verified public settings.
 */
export function buildPageMetadata(input: BuildPageMetadataInput = {}): Metadata {
  const settings = input.settings ?? FALLBACK_PUBLIC_SETTINGS;
  const siteUrl = resolveSiteUrl();
  const canonical = buildCanonicalUrl(input.path ?? "/", siteUrl);

  const rawTitle = input.title?.trim();
  const resolvedDescription =
    input.description?.trim() || settings.seo_defaults.defaultDescription;
  const resolvedOgTitle = rawTitle
    ? formatTemplatedTitle(rawTitle, settings.seo_defaults.titleTemplate)
    : settings.seo_defaults.defaultTitle;

  const imageCandidate =
    input.ogImageUrl?.trim() || settings.seo_defaults.ogImageUrl || null;
  const images = imageCandidate ? [{ url: imageCandidate }] : undefined;

  const faviconUrl = settings.site_identity.faviconUrl?.trim() || null;
  const faviconVersion = settings.site_identity.faviconMediaId || faviconUrl;
  const iconHref = faviconUrl
    ? `/api/favicon?v=${encodeURIComponent(faviconVersion ?? "")}`
    : "/default-favicon.ico";

  return {
    metadataBase: new URL(`${siteUrl}/`),
    title: rawTitle || settings.seo_defaults.defaultTitle,
    description: resolvedDescription,
    icons: {
      icon: [{ url: iconHref }],
      shortcut: [{ url: iconHref }],
      apple: [{ url: iconHref }],
    },
    alternates: {
      canonical,
    },
    openGraph: {
      title: resolvedOgTitle,
      description: resolvedDescription,
      url: canonical,
      siteName: settings.site_identity.name,
      type: input.type ?? "website",
      locale: "en_IN",
      ...(images ? { images } : {}),
    },
    twitter: {
      card: images ? "summary_large_image" : "summary",
      title: resolvedOgTitle,
      description: resolvedDescription,
      ...(images ? { images } : {}),
    },
    ...(input.noIndex
      ? {
          robots: {
            index: false,
            follow: false,
          },
        }
      : {}),
  };
}

/**
 * Builds schema.org Organization JSON-LD strictly from verified, non-placeholder
 * foundation contact details and social links.
 */
export function buildOrganizationJsonLd(
  settings: PublicSettingsPayload = FALLBACK_PUBLIC_SETTINGS,
): Record<string, unknown> {
  const siteUrl = resolveSiteUrl();
  const { site_identity, contact_info, social_links, seo_defaults } = settings;

  const verifiedPhones = contact_info.phones
    .map((phone) => phone.trim())
    .filter((phone) => isVerifiedValue(phone));

  const verifiedEmail = isVerifiedValue(contact_info.email)
    ? contact_info.email.trim()
    : null;

  const verifiedStreet = isVerifiedValue(contact_info.address)
    ? contact_info.address.trim()
    : null;

  const verifiedHours = isVerifiedValue(contact_info.officeHours)
    ? contact_info.officeHours.trim()
    : null;

  const verifiedMap = isVerifiedValue(contact_info.googleMapsLink)
    ? contact_info.googleMapsLink.trim()
    : null;

  const sameAs = [
    social_links.facebook,
    social_links.instagram,
    social_links.youtube,
    social_links.linkedin,
  ].filter((url): url is string => isVerifiedValue(url));

  const address: Record<string, string> = {
    "@type": "PostalAddress",
    addressLocality: contact_info.city,
    addressRegion: contact_info.state,
    addressCountry: "IN",
    ...(verifiedStreet ? { streetAddress: verifiedStreet } : {}),
  };

  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: site_identity.name,
    description: seo_defaults.defaultDescription,
    url: siteUrl,
    foundingDate: String(site_identity.establishedYear),
    ...(site_identity.logoUrl ? { logo: site_identity.logoUrl } : {}),
    address,
    ...(verifiedPhones.length > 0 ? { telephone: verifiedPhones } : {}),
    ...(verifiedEmail ? { email: verifiedEmail } : {}),
    ...(verifiedHours ? { openingHours: verifiedHours } : {}),
    ...(verifiedMap ? { hasMap: verifiedMap } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}
