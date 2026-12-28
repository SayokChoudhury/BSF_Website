import { fireEvent, render, screen } from "@testing-library/react";
import { ContentCarousel } from "@/components/shared/ContentCarousel";

describe("ContentCarousel", () => {
  it("exposes labelled slides and moves one card with the next control", () => {
    render(
      <ContentCarousel label="Stories">
        <article>First story</article>
        <article>Second story</article>
        <article>Third story</article>
      </ContentCarousel>,
    );

    const region = screen.getByRole("region", { name: "Stories" });
    const viewport = screen.getByRole("group", { name: "Stories items" });
    expect(region).toHaveAttribute("aria-roledescription", "carousel");
    expect(screen.getAllByRole("group", { name: /of 3/ })).toHaveLength(3);

    Object.defineProperty(viewport, "clientWidth", {
      configurable: true,
      value: 300,
    });
    Object.defineProperty(viewport, "scrollWidth", {
      configurable: true,
      value: 700,
    });
    const scrollBy = vi.fn();
    Object.defineProperty(viewport, "scrollBy", {
      configurable: true,
      value: scrollBy,
    });
    fireEvent.scroll(viewport);

    const next = screen.getByRole("button", { name: "Next Stories item" });
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(scrollBy).toHaveBeenCalledWith({ left: 300, behavior: "smooth" });
  });

  it("omits navigation controls when there is only one item", () => {
    render(
      <ContentCarousel label="Single story">
        <article>Only story</article>
      </ContentCarousel>,
    );

    expect(screen.getByText("Only story")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Next Single story item" }),
    ).not.toBeInTheDocument();
  });
});
