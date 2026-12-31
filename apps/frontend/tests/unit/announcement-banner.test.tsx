import { fireEvent, render, screen } from "@testing-library/react";
import { AnnouncementBanner } from "@/components/layout/AnnouncementBanner";

describe("AnnouncementBanner", () => {
  it("renders banner text and CTA over the branded background without an image", () => {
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
      screen.queryByTestId("announcement-banner-background"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("region")).toHaveClass("md:min-h-[144px]");
  });

  it("renders a translucent cover background and falls back cleanly on image load error", () => {
    render(
      <AnnouncementBanner
        banner={{
          enabled: true,
          text: "Admissions Desk Open 9 AM - 6 PM",
          ctaLabel: null,
          ctaUrl: null,
          backgroundImageMediaId: "11111111-1111-4111-8111-111111111111",
          backgroundImageUrl: "https://cdn.example/banner.webp",
          backgroundImageOpacity: 30,
          backgroundImageFocus: { focusX: 46, focusY: 19, zoom: 1.6 },
        }}
      />,
    );

    expect(
      screen.getByText("Admissions Desk Open 9 AM - 6 PM"),
    ).toBeInTheDocument();
    const background = screen.getByTestId("announcement-banner-background");
    expect(background).toBeInTheDocument();
    expect(background).toHaveAttribute(
      "src",
      "https://cdn.example/banner.webp",
    );
    expect(background).toHaveClass("object-cover");
    expect(background).toHaveAttribute("alt", "");
    expect(background).toHaveStyle({ opacity: "0.3" });
    expect(background).toHaveStyle({
      objectPosition: "46% 19%",
      transform: "translate(2.4%, 18.6%) scale(1.6)",
      transformOrigin: "center",
    });

    fireEvent.error(background);
    expect(
      screen.queryByTestId("announcement-banner-background"),
    ).not.toBeInTheDocument();
  });
});
