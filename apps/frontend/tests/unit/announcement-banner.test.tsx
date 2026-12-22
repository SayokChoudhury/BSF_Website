import { fireEvent, render, screen } from "@testing-library/react";
import { AnnouncementBanner } from "@/components/layout/AnnouncementBanner";

describe("AnnouncementBanner", () => {
  it("renders banner text and CTA cleanly without an announcement thumbnail", () => {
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
      screen.queryByAltText("Announcement notice thumbnail"),
    ).not.toBeInTheDocument();
  });

  it("renders a crisp right-aligned object-cover thumbnail and falls back cleanly on image load error", () => {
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
    const thumbnail = screen.getByAltText("Announcement notice thumbnail");
    expect(thumbnail).toBeInTheDocument();
    expect(thumbnail).toHaveAttribute("src", "https://cdn.example/banner.webp");
    expect(thumbnail).toHaveClass("object-cover");
    expect(thumbnail).not.toHaveClass("opacity-25");

    fireEvent.error(thumbnail);
    expect(
      screen.queryByAltText("Announcement notice thumbnail"),
    ).not.toBeInTheDocument();
  });
});
