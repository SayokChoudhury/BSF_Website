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
    backgroundImageMediaId: null,
    backgroundImageUrl: null,
    backgroundImageFocus: { focusX: 50, focusY: 50, zoom: 1 },
    backgroundImageDesktopMediaId: null,
    backgroundImageDesktopUrl: null,
    backgroundImageDesktopFocus: { focusX: 50, focusY: 50, zoom: 1 },
    backgroundImageMobileMediaId: null,
    backgroundImageMobileUrl: null,
    backgroundImageMobileFocus: { focusX: 50, focusY: 50, zoom: 1 },
    backgroundOpacity: 12,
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
      "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3654.310120557326!2d87.71118007518461!3d23.66486517872858!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x39f9c3334eabb141%3A0x456045241e5031f1!2sBolpur%20Shanti%20Foundation!5e0!3m2!1sen!2sin!4v1798196181078!5m2!1sen!2sin",
    googleMapsLink: "https://maps.app.goo.gl/Hx8QxezjzisvRviJ6",
  },
  social_links: {
    facebook: "https://tinyurl.com/bsf-facebook",
    instagram: null,
    youtube: "https://tinyurl.com/bsf-youtube",
    linkedin: null,
  },
  seo_defaults: {
    defaultTitle:
      "Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre",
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
    backgroundImageMediaId: null,
    backgroundImageUrl: null,
    backgroundImageFocus: { focusX: 50, focusY: 50, zoom: 1 },
    backgroundImageOpacity: 25,
  },
  site_availability: {
    maintenanceMode: false,
    title: "Website Temporarily Under Maintenance",
    message:
      "We are currently performing brief updates to serve you better. Our rehabilitation centre in Bolpur remains open and reachable by phone or email.",
    expectedBack: null,
  },
};

export function isVerifiedValue(
  value: string | null | undefined,
): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !trimmed.toUpperCase().startsWith("[PLACEHOLDER");
}

function isValidEmail(value: string | null | undefined): value is string {
  if (!isVerifiedValue(value)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function toTelHref(phone: string | null | undefined): string | null {
  if (!isVerifiedValue(phone)) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 6) return null;
  const cleaned = phone.trim().replace(/[^\d+]/g, "");
  return cleaned ? `tel:${cleaned}` : null;
}

export function toWhatsappHref(
  value: string | null | undefined,
): string | null {
  if (!isVerifiedValue(value)) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 ? `https://wa.me/${digits}` : null;
}

/**
 * Removes Google Maps' optional `!4v<timestamp>` generation marker from `pb=`
 * embed URLs while preserving the raw encoding of all other parameters.
 */
export function normalizeGoogleMapsEmbedUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const isGoogleMapsHost =
      /^(?:(?:www|maps)\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/i.test(
        parsed.hostname,
      );
    if (
      !isGoogleMapsHost ||
      !parsed.pathname.startsWith("/maps/embed") ||
      !parsed.searchParams.has("pb")
    ) {
      return url;
    }

    return url.replace(
      /([?&]pb=)([^&#]*)/,
      (_match, prefix: string, pbValue: string) =>
        `${prefix}${pbValue.replace(/!4v\d+/g, "")}`,
    );
  } catch {
    return url;
  }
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
  const candidateMapEmbed = rawMapEmbed.startsWith("https://")
    ? rawMapEmbed
    : FALLBACK_PUBLIC_SETTINGS.contact_info.googleMapsEmbedUrl;
  const googleMapsEmbedUrl = normalizeGoogleMapsEmbedUrl(candidateMapEmbed);

  return {
    address,
    googleMapsLink,
    googleMapsEmbedUrl,
  };
}

export interface ResolvedContactDetails {
  address: string;
  city: string;
  district: string;
  state: string;
  regionShort: string;
  regionFull: string;
  phones: string[];
  primaryPhone: string | null;
  whatsappNumber: string | null;
  whatsappHref: string | null;
  email: string | null;
  officeHours: string | null;
  googleMapsLink: string;
  googleMapsEmbedUrl: string;
}

/**
 * Resolves all verified fields from settings.contact_info so Header, Footer,
 * Homepage Contact Summary, /contact, and /enquire consume one consistent source.
 */
export function resolveContactDetails(
  contactInfo: PublicSettingsPayload["contact_info"],
): ResolvedContactDetails {
  const { address, googleMapsLink, googleMapsEmbedUrl } =
    resolveCampusContact(contactInfo);

  const city = isVerifiedValue(contactInfo.city)
    ? contactInfo.city.trim()
    : FALLBACK_PUBLIC_SETTINGS.contact_info.city;
  const district = isVerifiedValue(contactInfo.district)
    ? contactInfo.district.trim()
    : FALLBACK_PUBLIC_SETTINGS.contact_info.district;
  const state = isVerifiedValue(contactInfo.state)
    ? contactInfo.state.trim()
    : FALLBACK_PUBLIC_SETTINGS.contact_info.state;

  const phones = contactInfo.phones
    .filter((phone) => isVerifiedValue(phone))
    .map((phone) => phone.trim());
  const primaryPhone = phones[0] ?? null;

  const whatsappNumber = isVerifiedValue(contactInfo.whatsappNumber)
    ? contactInfo.whatsappNumber.trim()
    : null;
  const whatsappHref = toWhatsappHref(whatsappNumber);

  const email = isValidEmail(contactInfo.email)
    ? contactInfo.email.trim()
    : null;
  const officeHours = isVerifiedValue(contactInfo.officeHours)
    ? contactInfo.officeHours.trim()
    : null;

  return {
    address,
    city,
    district,
    state,
    regionShort: `${city}, ${district}`,
    regionFull: `${city}, ${district}, ${state}`,
    phones,
    primaryPhone,
    whatsappNumber,
    whatsappHref,
    email,
    officeHours,
    googleMapsLink,
    googleMapsEmbedUrl,
  };
}

export interface ContactSummaryPhoneItem {
  display: string;
  href: string | null;
}

export interface ResolvedContactSummaryTiles {
  city: string;
  district: string;
  state: string;
  regionShort: string;
  regionFull: string;
  locationLabel: string;
  address: string;
  mapHref: string;
  mapCtaLabel: string;
  telephoneLabel: string;
  phones: ContactSummaryPhoneItem[];
  whatsappLabel: string;
  whatsappNumber: string | null;
  whatsappHref: string | null;
  emailLabel: string;
  email: string | null;
  officeHoursLabel: string;
  officeHours: string | null;
}

function toBodyRecord(bodyJson: unknown): Record<string, unknown> | undefined {
  if (
    typeof bodyJson === "object" &&
    bodyJson !== null &&
    !Array.isArray(bodyJson)
  ) {
    return bodyJson as Record<string, unknown>;
  }
  return undefined;
}

function readSectionString(
  bodyJson: Record<string, unknown> | undefined,
  key: string,
): string | null {
  const raw = bodyJson?.[key];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return isVerifiedValue(trimmed) ? trimmed : null;
}

function isSafeExternalOrRelativeUrl(value: string): boolean {
  return (
    value.startsWith("https://") ||
    value.startsWith("http://") ||
    value.startsWith("/")
  );
}

/**
 * Resolves verified Contact Summary tile labels and values, preferring verified
 * section overrides when provided and falling back to Admin Settings
 * (Bolpur Contact & Map).
 */
export function resolveContactSummaryTiles(
  contactInfo: PublicSettingsPayload["contact_info"],
  rawBodyJson?: unknown,
): ResolvedContactSummaryTiles {
  const details = resolveContactDetails(contactInfo);
  const bodyJson = toBodyRecord(rawBodyJson);

  const rawMapOverride = readSectionString(bodyJson, "mapCtaHref");
  const mapHref =
    rawMapOverride && isSafeExternalOrRelativeUrl(rawMapOverride)
      ? rawMapOverride
      : details.googleMapsLink;

  const customPhoneRaw = readSectionString(bodyJson, "telephoneText");
  const customPhones = customPhoneRaw
    ? customPhoneRaw
        .split(",")
        .map((item) => item.trim())
        .filter((item) => isVerifiedValue(item))
    : [];
  const rawPhones = customPhones.length > 0 ? customPhones : details.phones;
  const phones = rawPhones.map((display) => ({
    display,
    href: toTelHref(display),
  }));

  const customWhatsapp =
    readSectionString(bodyJson, "whatsappText") ??
    readSectionString(bodyJson, "whatsappNumber");
  const whatsappNumber = customWhatsapp ?? details.whatsappNumber;
  const whatsappHref = toWhatsappHref(whatsappNumber);

  const customEmail = readSectionString(bodyJson, "emailAddress");
  const email = isValidEmail(customEmail) ? customEmail : details.email;

  const officeHours =
    readSectionString(bodyJson, "officeHoursText") ?? details.officeHours;

  return {
    city: details.city,
    district: details.district,
    state: details.state,
    regionShort: details.regionShort,
    regionFull: details.regionFull,
    locationLabel: readSectionString(bodyJson, "locationLabel") ?? "Location",
    address: readSectionString(bodyJson, "locationText") ?? details.address,
    mapHref,
    mapCtaLabel:
      readSectionString(bodyJson, "mapCtaLabel") ?? "Open in Google Maps",
    telephoneLabel:
      readSectionString(bodyJson, "telephoneLabel") ?? "Telephone",
    phones,
    whatsappLabel: readSectionString(bodyJson, "whatsappLabel") ?? "WhatsApp",
    whatsappNumber,
    whatsappHref,
    emailLabel: readSectionString(bodyJson, "emailLabel") ?? "Official Email",
    email,
    officeHoursLabel:
      readSectionString(bodyJson, "officeHoursLabel") ?? "Office Hours",
    officeHours,
  };
}

let lastKnownGoodSettings: PublicSettingsPayload | null = null;

function mergeSettingsWithDefaults(
  data: PublicSettingsPayload,
): PublicSettingsPayload {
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
    site_availability: {
      ...FALLBACK_PUBLIC_SETTINGS.site_availability!,
      ...data.site_availability,
    },
  };
}

async function fetchCachedPublicSettings(): Promise<PublicSettingsPayload> {
  "use cache";
  cacheLife("cms");
  cacheTag("settings");

  const result = await fetchPublicSettingsResult();
  if (!result.ok) {
    // Offline static builds cannot reach the backend and need deterministic
    // fallback settings during prerender; at runtime, throw so transient
    // backend blips never poison the "use cache" entry with missing logos.
    if (process.env.NEXT_PHASE === "phase-production-build") {
      return FALLBACK_PUBLIC_SETTINGS;
    }
    throw new Error(
      `Public settings fetch failed (${result.code || result.status})`,
    );
  }

  return mergeSettingsWithDefaults(result.data);
}

/**
 * Fetches public foundation settings from the Backend REST API with Next.js
 * cache tags and returns safe defaults if the Backend is temporarily unreachable.
 */
export async function getPublicSettings(): Promise<PublicSettingsPayload> {
  try {
    const resolved = await fetchCachedPublicSettings();
    if (
      resolved.site_identity.logoUrl ||
      resolved.site_identity.faviconUrl ||
      resolved.contact_info.phones.length > 0
    ) {
      lastKnownGoodSettings = resolved;
    }
    return resolved;
  } catch {
    return lastKnownGoodSettings ?? FALLBACK_PUBLIC_SETTINGS;
  }
}
