import { render, screen, within } from "@testing-library/react";
import { HomeFacilitiesAndCommunity } from "@/components/sections/HomeFacilitiesAndCommunity";
import type { AnnouncementView } from "@/types/api";

function makeAnnouncement(
  id: string,
  title: string,
  coverMedia: AnnouncementView["coverMedia"],
): AnnouncementView {
  return {
    id,
    slug: id,
    title,
    summary: `${title} summary`,
    body: "<p>Announcement details.</p>",
    announcementType: "NOTICE",
    eventStartAt: null,
    coverMediaId: coverMedia?.id ?? null,
    coverMedia,
    isPinned: false,
    status: "PUBLISHED",
    publishedAt: "2026-12-01T00:00:00.000Z",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

describe("Home announcements carousel", () => {
  it("uses each announcement image as a full-tile background with readable overlay", () => {
    const image = {
      id: "media-1",
      publicUrl: "https://cdn.example/camp.webp",
      altText: "Community camp",
      width: 1800,
      height: 1200,
      focusX: 42,
      focusY: 31,
      zoom: 1.2,
    };
    render(
      <HomeFacilitiesAndCommunity
        showFacilities={false}
        showActivities={false}
        showTestimonials={false}
        showAnnouncements
        galleryItems={[]}
        testimonials={[]}
        announcements={[
          makeAnnouncement("camp", "Community Camp", image),
          makeAnnouncement("notice", "Important Notice", null),
        ]}
      />,
    );

    const carousel = screen.getByRole("region", { name: "Latest announcements" });
    const campLink = within(carousel).getByRole("link", {
      name: /community camp/i,
    });
    const background = campLink.querySelector("img")!;
    expect(background.getAttribute("src")).toContain(
      encodeURIComponent(image.publicUrl),
    );
    expect(background).toHaveClass("object-cover");
    expect(background).toHaveStyle({
      objectPosition: "42% 31%",
      transform: "translate(1.6%, 3.8%) scale(1.2)",
      transformOrigin: "center",
    });
    expect(campLink).toHaveClass("relative", "overflow-hidden");
    expect(
      within(carousel).getByRole("link", { name: /important notice/i }),
    ).toHaveClass("bg-gradient-to-br");
    expect(
      within(carousel).getByRole("button", { name: "Next Latest announcements item" }),
    ).toBeInTheDocument();
  });
});
