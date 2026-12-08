import { cacheLife, cacheTag } from "next/cache";
import { fetchPublicSettingsResult } from "@/lib/api-client";
import type { PublicSettingsPayload } from "@/types/settings";

export const FALLBACK_PUBLIC_SETTINGS: PublicSettingsPayload = {
  site_identity: {
    name: "Bolpur Shanti Foundation",
    tagline: "De-addiction and Rehabilitation Centre",
    establishedYear: 2018,
    logoMediaId: null,
    faviconMediaId: null,
    logoUrl: null,
    faviconUrl: null,
  },
  contact_info: {
    address:
      "Kalikapur Bus Stand, Bolpur Palitpur Road, Kalikapur, West Bengal 731204",
    city: "Bolpur",
    district: "Birbhum",
    state: "West Bengal",
    phones: [],
    whatsappNumber: "",
    email: "",
    officeHours: "",
    googleMapsEmbedUrl:
      "https://www.google.com/maps/embed?origin=mfe&pb=!1m3!2m1!1s23.6648652,87.713755!6i16!3m1!1sen!5m1!1sen",
    googleMapsLink: "https://maps.app.goo.gl/hhPA67xL7ezK3w8j6",
  },
  social_links: {
    facebook: "https://tinyurl.com/bsf-facebook",
    instagram: null,
    youtube: "https://tinyurl.com/bsf-youtube",
    linkedin: null,
  },
  seo_defaults: {
    defaultTitle: "Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre",
    titleTemplate: "%s | Bolpur Shanti Foundation",
    defaultDescription:
      "Bolpur Shanti Foundation (Estd. 2018) supports individuals and families in Bolpur, Birbhum, West Bengal with structured rehabilitation, counselling, and recovery guidance.",
    ogImageMediaId: null,
    ogImageUrl: null,
  },
  donation_info: {
    enabled: true,
    introText:
      "Contact our Bolpur office to learn how institutional and community supporters can contribute to recovery and family awareness programmes.",
    bankDetailsAuthorized: false,
    bankDetails: null,
  },
  announcement_banner: {
    enabled: false,
    text: "",
    ctaLabel: null,
    ctaUrl: null,
  },
};

export function isVerifiedValue(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !trimmed.toUpperCase().startsWith("[PLACEHOLDER");
}

/**
 * Resolves verified campus address and Google Maps URLs consistently across
 * the footer, home Contact Summary, and /contact page.
 */
export function resolveCampusContact(
  contactInfo: PublicSettingsPayload["contact_info"],
): {
  address: string;
  googleMapsLink: string;
  googleMapsEmbedUrl: string;
} {
  const address = isVerifiedValue(contactInfo.address)
    ? contactInfo.address.trim()
    : FALLBACK_PUBLIC_SETTINGS.contact_info.address;

  const rawMapLink = isVerifiedValue(contactInfo.googleMapsLink)
    ? contactInfo.googleMapsLink.trim()
    : "";
  const googleMapsLink =
    rawMapLink.startsWith("https://") || rawMapLink.startsWith("http://")
      ? rawMapLink
      : FALLBACK_PUBLIC_SETTINGS.contact_info.googleMapsLink;

  const rawMapEmbed = isVerifiedValue(contactInfo.googleMapsEmbedUrl)
    ? contactInfo.googleMapsEmbedUrl.trim()
    : "";
  const googleMapsEmbedUrl = rawMapEmbed.startsWith("https://")
    ? rawMapEmbed
    : FALLBACK_PUBLIC_SETTINGS.contact_info.googleMapsEmbedUrl;

  return {
    address,
    googleMapsLink,
    googleMapsEmbedUrl,
  };
}

/**
 * Fetches public foundation settings from the Backend REST API with Next.js
 * cache tags and returns safe defaults if the Backend is temporarily unreachable.
 */
export async function getPublicSettings(): Promise<PublicSettingsPayload> {
  "use cache";
  cacheLife("minutes");
  cacheTag("settings");

  const result = await fetchPublicSettingsResult();
  if (!result.ok) {
    return FALLBACK_PUBLIC_SETTINGS;
  }

  const data = result.data;
  return {
    site_identity: {
      ...FALLBACK_PUBLIC_SETTINGS.site_identity,
      ...data.site_identity,
    },
    contact_info: {
      ...FALLBACK_PUBLIC_SETTINGS.contact_info,
      ...data.contact_info,
    },
    social_links: {
      ...FALLBACK_PUBLIC_SETTINGS.social_links,
      ...data.social_links,
    },
    seo_defaults: {
      ...FALLBACK_PUBLIC_SETTINGS.seo_defaults,
      ...data.seo_defaults,
    },
    donation_info: {
      ...FALLBACK_PUBLIC_SETTINGS.donation_info,
      ...data.donation_info,
    },
    announcement_banner: {
      ...FALLBACK_PUBLIC_SETTINGS.announcement_banner,
      ...data.announcement_banner,
    },
  };
}
