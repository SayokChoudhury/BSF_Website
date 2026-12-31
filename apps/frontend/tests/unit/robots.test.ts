import robots from "@/app/robots";

describe("robots.txt favicon crawling rules", () => {
  it("allows the favicon endpoint while keeping other API routes disallowed", () => {
    const result = robots();
    const rules = result.rules as Array<{
      userAgent?: string | string[];
      allow?: string | string[];
      disallow?: string | string[];
    }>;

    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      userAgent: "*",
      allow: ["/", "/api/favicon"],
      disallow: ["/api/", "/preview"],
    });
  });
});
