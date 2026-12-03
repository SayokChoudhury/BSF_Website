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
    address: "Bolpur, Birbhum, West Bengal",
    city: "Bolpur",
    district: "Birbhum",
    state: "West Bengal",
    phones: [],
    whatsappNumber: "",
    email: "",
    officeHours: "",
    googleMapsEmbedUrl: "",
    googleMapsLink: "",
  },
  social_links: {
    facebook: null,
    instagram: null,
    youtube: null,
    linkedin: null,
  },
  seo_defaults: {
    defaultTitle: "Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre",
    titleTemplate: "%s | Bolpur Shanti Foundation",
    defaultDescription:
      "Bolpur Shanti Foundation (Est. 2018) supports individuals and families in Bolpur, Birbhum, West Bengal with structured rehabilitation, counselling, and recovery guidance.",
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
