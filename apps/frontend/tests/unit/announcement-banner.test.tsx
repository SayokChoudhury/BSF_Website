import { render, screen } from "@testing-library/react";
import { AnnouncementBanner } from "@/components/layout/AnnouncementBanner";

describe("AnnouncementBanner", () => {
  it("renders banner text and CTA cleanly without a background image", () => {
    render(
      <AnnouncementBanner
        banner={{
          enabled: true,
          text: "Family Awareness Camp this Saturday",
          ctaLabel: "Read Notice",
          ctaUrl: "/announcements",
          backgroundImageMediaId: null,
          backgroundImageUrl: null,
        }}
      />,
    );

    expect(
      screen.getByText("Family Awareness Camp this Saturday"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read Notice" })).toHaveAttribute(
      "href",
      "/announcements",
    );
    expect(
      document.querySelector('img[aria-hidden="true"]'),
    ).not.toBeInTheDocument();
  });

  it("renders a mildly transparent background image layer beneath the announcement text when configured", () => {
    render(
      <AnnouncementBanner
        banner={{
          enabled: true,
          text: "Admissions Desk Open 9 AM - 6 PM",
          ctaLabel: null,
          ctaUrl: null,
          backgroundImageMediaId: "11111111-1111-4111-8111-111111111111",
          backgroundImageUrl: "https://cdn.example/banner.webp",
        }}
      />,
    );

    expect(
      screen.getByText("Admissions Desk Open 9 AM - 6 PM"),
    ).toBeInTheDocument();
    const bgImg = document.querySelector('img[aria-hidden="true"]');
    expect(bgImg).toBeInTheDocument();
    expect(bgImg).toHaveAttribute("src", "https://cdn.example/banner.webp");
    expect(bgImg).toHaveClass("opacity-25");
    expect(bgImg?.parentElement?.querySelector("div.z-10")).toHaveClass(
      "min-h-[84px]",
      "py-5",
    );
  });
});
