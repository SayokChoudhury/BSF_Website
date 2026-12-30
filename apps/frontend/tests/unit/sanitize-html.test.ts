import { sanitizeRichHtml } from "@/lib/sanitize-html";

describe("sanitizeRichHtml (POST-M6)", () => {
  it("does not double-escape already-escaped entities in href query strings", () => {
    const clean = sanitizeRichHtml(
      '<a href="https://example.org/search?a=1&b=2&amp;c=3">Link</a>',
    );
    expect(clean).toBe(
      '<a href="https://example.org/search?a=1&amp;b=2&amp;c=3">Link</a>',
    );
    expect(clean).not.toContain("&amp;amp;");
  });

  it("still strips scripts and unsafe schemes", () => {
    const clean = sanitizeRichHtml(
      '<script>alert(1)</script><a href="javascript:alert(1)">Bad</a>',
    );
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("javascript:");
  });
});
