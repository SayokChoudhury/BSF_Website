import {
  FALLBACK_PUBLIC_SETTINGS,
  resolveCampusContact,
} from "@/lib/public-settings";

describe("resolveCampusContact", () => {
  it("falls back to canonical campus address and Google Maps links when values are empty or placeholders", () => {
    const resolved = resolveCampusContact({
      ...FALLBACK_PUBLIC_SETTINGS.contact_info,
      address: "[PLACEHOLDER: Verified street address]",
      googleMapsLink: "[PLACEHOLDER]",
      googleMapsEmbedUrl: "",
    });

    expect(resolved.address).toBe(
      "Kalikapur Bus Stand, Bolpur Palitpur Road, Kalikapur, West Bengal 731204",
    );
    expect(resolved.googleMapsLink).toBe(
      "https://maps.app.goo.gl/hhPA67xL7ezK3w8j6",
    );
    expect(resolved.googleMapsEmbedUrl).toContain("google.com/maps/embed");
  });

  it("uses admin-verified contact address and Google Maps URLs when present", () => {
    const resolved = resolveCampusContact({
      ...FALLBACK_PUBLIC_SETTINGS.contact_info,
      address: "Custom Verified Campus Address",
      googleMapsLink: "https://maps.app.goo.gl/custom",
      googleMapsEmbedUrl: "https://www.google.com/maps/embed?pb=custom",
    });

    expect(resolved.address).toBe("Custom Verified Campus Address");
    expect(resolved.googleMapsLink).toBe("https://maps.app.goo.gl/custom");
    expect(resolved.googleMapsEmbedUrl).toBe(
      "https://www.google.com/maps/embed?pb=custom",
    );
  });
});
