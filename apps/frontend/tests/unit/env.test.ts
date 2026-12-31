import { getCanonicalSiteOrigin } from "@/lib/env";

describe("getCanonicalSiteOrigin", () => {
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;

  afterEach(() => {
    if (originalSiteUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    }

    if (originalApiUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_URL;
    } else {
      process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    }
  });

  it("returns only the configured canonical origin", () => {
    process.env.NEXT_PUBLIC_SITE_URL =
      "https://bolpurshantifoundation.in/some/path/";
    process.env.NEXT_PUBLIC_API_URL =
      "https://admin.bolpurshantifoundation.in";

    expect(getCanonicalSiteOrigin()).toBe("https://bolpurshantifoundation.in");
  });

  it("rejects non-HTTP protocols", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "ftp://bolpurshantifoundation.in";
    process.env.NEXT_PUBLIC_API_URL =
      "https://admin.bolpurshantifoundation.in";

    expect(() => getCanonicalSiteOrigin()).toThrow(
      "NEXT_PUBLIC_SITE_URL must use http or https",
    );
  });

  it("rejects credentials in the configured URL", () => {
    process.env.NEXT_PUBLIC_SITE_URL =
      "https://user:password@bolpurshantifoundation.in";
    process.env.NEXT_PUBLIC_API_URL =
      "https://admin.bolpurshantifoundation.in";

    expect(() => getCanonicalSiteOrigin()).toThrow(
      "NEXT_PUBLIC_SITE_URL must not contain credentials",
    );
  });
});
