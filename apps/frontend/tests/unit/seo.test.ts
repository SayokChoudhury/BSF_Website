import { FALLBACK_PUBLIC_SETTINGS } from "@/lib/public-settings";
import { buildOrganizationJsonLd, buildPageMetadata } from "@/lib/seo";
import type { PublicSettingsPayload } from "@/types/settings";

describe("SEO Metadata & JSON-LD Builders", () => {
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://bolpurshantifoundation.org";
  });

  afterEach(() => {
    if (originalSiteUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    }
  });

  it("builds metadata with canonical URL, templated Open Graph title, and optional noindex", () => {
    const meta = buildPageMetadata({
      title: "Admission Process",
      description: "Transparent 8-step recovery process overview.",
      path: "/process",
      noIndex: true,
    });

    expect(meta.title).toBe("Admission Process");
    expect(meta.description).toBe(
      "Transparent 8-step recovery process overview.",
    );
    expect(meta.alternates?.canonical).toBe(
      "https://bolpurshantifoundation.org/process",
    );
    expect(meta.openGraph?.title).toBe(
      "Admission Process | Bolpur Shanti Foundation",
    );
    expect(meta.openGraph?.url).toBe(
      "https://bolpurshantifoundation.org/process",
    );
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it("excludes [PLACEHOLDER] and empty contact fields from Organization JSON-LD", () => {
    const settingsWithPlaceholders: PublicSettingsPayload = {
      ...FALLBACK_PUBLIC_SETTINGS,
      contact_info: {
        address: "[PLACEHOLDER] Street Address, Bolpur",
        city: "Bolpur",
        district: "Birbhum",
        state: "West Bengal",
        phones: ["[PLACEHOLDER] +91 00000 00000", "+91 98765 43210"],
        whatsappNumber: "[PLACEHOLDER]",
        email: "[PLACEHOLDER] info@example.com",
        officeHours: "[PLACEHOLDER] Mon-Sat",
        googleMapsEmbedUrl: "",
        googleMapsLink: "[PLACEHOLDER] https://maps.example",
      },
      social_links: {
        facebook: "[PLACEHOLDER]",
        instagram: "https://instagram.com/bolpurshanti",
        youtube: null,
        linkedin: null,
      },
    };

    const jsonLd = buildOrganizationJsonLd(settingsWithPlaceholders);
    const address = jsonLd.address as Record<string, string>;

    expect(jsonLd["@type"]).toBe("Organization");
    expect(jsonLd.name).toBe("Bolpur Shanti Foundation");
    expect(jsonLd.telephone).toEqual(["+91 98765 43210"]);
    expect(jsonLd.email).toBeUndefined();
    expect(jsonLd.openingHours).toBeUndefined();
    expect(jsonLd.hasMap).toBeUndefined();
    expect(address.streetAddress).toBeUndefined();
    expect(jsonLd.sameAs).toEqual(["https://instagram.com/bolpurshanti"]);
  });
});
