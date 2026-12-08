import {
  FALLBACK_PUBLIC_SETTINGS,
  resolveCampusContact,
  resolveContactDetails,
  resolveContactSummaryTiles,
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

describe("resolveContactDetails", () => {
  it("resolves verified phones, WhatsApp link, email, office hours, and region cleanly", () => {
    const resolved = resolveContactDetails({
      ...FALLBACK_PUBLIC_SETTINGS.contact_info,
      phones: ["[PLACEHOLDER: phone]", "+91 86375 28332", " +91 90000 11111 "],
      whatsappNumber: "+91 86375-28332",
      email: "  contact@bolpurshantifoundation.org  ",
      officeHours: "Mon-Sat, 9:00 AM - 6:00 PM",
    });

    expect(resolved.phones).toEqual(["+91 86375 28332", "+91 90000 11111"]);
    expect(resolved.primaryPhone).toBe("+91 86375 28332");
    expect(resolved.whatsappNumber).toBe("+91 86375-28332");
    expect(resolved.whatsappHref).toBe("https://wa.me/918637528332");
    expect(resolved.email).toBe("contact@bolpurshantifoundation.org");
    expect(resolved.officeHours).toBe("Mon-Sat, 9:00 AM - 6:00 PM");
    expect(resolved.regionShort).toBe("Bolpur, Birbhum");
    expect(resolved.regionFull).toBe("Bolpur, Birbhum, West Bengal");
  });

  it("suppresses placeholder phone, WhatsApp, email, and office hours", () => {
    const resolved = resolveContactDetails({
      ...FALLBACK_PUBLIC_SETTINGS.contact_info,
      phones: ["[PLACEHOLDER: Official office telephone]"],
      whatsappNumber: "[PLACEHOLDER: Official WhatsApp number]",
      email: "[PLACEHOLDER: Official contact email]",
      officeHours: "[PLACEHOLDER: Verified office hours]",
    });

    expect(resolved.phones).toEqual([]);
    expect(resolved.primaryPhone).toBeNull();
    expect(resolved.whatsappNumber).toBeNull();
    expect(resolved.whatsappHref).toBeNull();
    expect(resolved.email).toBeNull();
    expect(resolved.officeHours).toBeNull();
  });
});

describe("resolveContactSummaryTiles", () => {
  it("resolves all 5 tile groups from Admin Settings when section overrides are blank or placeholders", () => {
    const tiles = resolveContactSummaryTiles(
      {
        ...FALLBACK_PUBLIC_SETTINGS.contact_info,
        address: "Kalikapur Bus Stand, Bolpur",
        city: "Bolpur",
        district: "Birbhum",
        state: "West Bengal",
        phones: ["+91 86375 28332"],
        whatsappNumber: "+91 86375 28332",
        email: "contact@bolpurshantifoundation.org",
        officeHours: "Mon-Sat, 9:00 AM - 6:00 PM",
        googleMapsLink: "https://maps.app.goo.gl/hhPA67xL7ezK3w8j6",
      },
      {
        locationLabel: "Location",
        locationText: "",
        telephoneLabel: "Telephone",
        telephoneText: "[PLACEHOLDER: phone]",
        whatsappLabel: "",
        whatsappText: "",
        emailLabel: "Official Email",
        emailAddress: "[PLACEHOLDER: email]",
        officeHoursLabel: "Office Hours",
        officeHoursText: "",
        mapCtaLabel: "Open in Google Maps",
        mapCtaHref: "",
      },
    );

    expect(tiles.address).toBe("Kalikapur Bus Stand, Bolpur");
    expect(tiles.regionFull).toBe("Bolpur, Birbhum, West Bengal");
    expect(tiles.phones).toEqual([
      { display: "+91 86375 28332", href: "tel:+918637528332" },
    ]);
    expect(tiles.whatsappLabel).toBe("WhatsApp");
    expect(tiles.whatsappNumber).toBe("+91 86375 28332");
    expect(tiles.whatsappHref).toBe("https://wa.me/918637528332");
    expect(tiles.email).toBe("contact@bolpurshantifoundation.org");
    expect(tiles.officeHours).toBe("Mon-Sat, 9:00 AM - 6:00 PM");
    expect(tiles.mapHref).toBe("https://maps.app.goo.gl/hhPA67xL7ezK3w8j6");
  });

  it("supports verified custom labels and values from contact_summary while rejecting invalid email/map URLs", () => {
    const tiles = resolveContactSummaryTiles(
      {
        ...FALLBACK_PUBLIC_SETTINGS.contact_info,
        phones: ["[PLACEHOLDER: phone]"],
        whatsappNumber: "[PLACEHOLDER: whatsapp]",
        email: "fallback@bolpurshantifoundation.org",
        officeHours: "[PLACEHOLDER: hours]",
      },
      {
        locationLabel: "Campus Address",
        locationText: "Verified Override Street, Bolpur",
        telephoneLabel: "Helpline",
        telephoneText: "+91 3463 255100, +91 98765 43210",
        whatsappLabel: "WhatsApp Helpline",
        whatsappText: "+91 98765-43210",
        emailLabel: "Desk Email",
        emailAddress: "not-a-valid-email",
        officeHoursLabel: "Visiting Hours",
        officeHoursText: "Daily, 10:00 AM - 5:00 PM",
        mapCtaHref: "javascript:alert(1)",
      },
    );

    expect(tiles.locationLabel).toBe("Campus Address");
    expect(tiles.address).toBe("Verified Override Street, Bolpur");
    expect(tiles.telephoneLabel).toBe("Helpline");
    expect(tiles.phones).toEqual([
      { display: "+91 3463 255100", href: "tel:+913463255100" },
      { display: "+91 98765 43210", href: "tel:+919876543210" },
    ]);
    expect(tiles.whatsappLabel).toBe("WhatsApp Helpline");
    expect(tiles.whatsappHref).toBe("https://wa.me/919876543210");
    expect(tiles.email).toBe("fallback@bolpurshantifoundation.org");
    expect(tiles.officeHoursLabel).toBe("Visiting Hours");
    expect(tiles.officeHours).toBe("Daily, 10:00 AM - 5:00 PM");
    expect(tiles.mapHref).toBe("https://maps.app.goo.gl/hhPA67xL7ezK3w8j6");
  });
});
