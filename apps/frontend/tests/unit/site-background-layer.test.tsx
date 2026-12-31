import { fireEvent, render, screen } from "@testing-library/react";
import {
  resolveSiteBackgroundSources,
  SiteBackgroundLayer,
} from "@/components/layout/SiteBackgroundLayer";

const DESKTOP_URL = "https://cdn.example/desktop-landscape.webp";
const MOBILE_URL = "https://cdn.example/mobile-portrait.webp";
const DEFAULT_URL = "/images/site-background-default.webp";

describe("resolveSiteBackgroundSources", () => {
  it("selects distinct desktop and mobile custom backgrounds when both are configured", () => {
    expect(
      resolveSiteBackgroundSources({
        desktopImageUrl: DESKTOP_URL,
        mobileImageUrl: MOBILE_URL,
      }),
    ).toEqual({
      desktopSrc: DESKTOP_URL,
      mobileSrc: MOBILE_URL,
      isDesktopCustom: true,
      isMobileCustom: true,
    });
  });

  it("falls back mobile to desktop when only desktop is configured", () => {
    expect(
      resolveSiteBackgroundSources({
        desktopImageUrl: DESKTOP_URL,
        mobileImageUrl: null,
      }),
    ).toEqual({
      desktopSrc: DESKTOP_URL,
      mobileSrc: DESKTOP_URL,
      isDesktopCustom: true,
      isMobileCustom: true,
    });
  });

  it("keeps desktop on default sanctuary background when only mobile is configured", () => {
    expect(
      resolveSiteBackgroundSources({
        desktopImageUrl: null,
        mobileImageUrl: MOBILE_URL,
      }),
    ).toEqual({
      desktopSrc: DEFAULT_URL,
      mobileSrc: MOBILE_URL,
      isDesktopCustom: false,
      isMobileCustom: true,
    });
  });

  it("uses legacy imageUrl as desktop fallback and falls back failed URLs cleanly", () => {
    expect(
      resolveSiteBackgroundSources({
        imageUrl: DESKTOP_URL,
        mobileImageUrl: MOBILE_URL,
        failedUrls: new Set([MOBILE_URL]),
      }),
    ).toEqual({
      desktopSrc: DESKTOP_URL,
      mobileSrc: DESKTOP_URL,
      isDesktopCustom: true,
      isMobileCustom: true,
    });

    expect(
      resolveSiteBackgroundSources({
        desktopImageUrl: DESKTOP_URL,
        mobileImageUrl: null,
        failedUrls: new Set([DESKTOP_URL]),
      }),
    ).toEqual({
      desktopSrc: DEFAULT_URL,
      mobileSrc: DEFAULT_URL,
      isDesktopCustom: false,
      isMobileCustom: false,
    });

    expect(
      resolveSiteBackgroundSources({
        desktopImageUrl: null,
        mobileImageUrl: null,
        failedUrls: new Set([DEFAULT_URL]),
      }),
    ).toEqual({
      desktopSrc: null,
      mobileSrc: null,
      isDesktopCustom: false,
      isMobileCustom: false,
    });
  });
});

describe("SiteBackgroundLayer", () => {
  it("renders a native <picture> switching to mobile portrait at <= 767px and clamping opacity", () => {
    const { container } = render(
      <SiteBackgroundLayer
        desktopImageUrl={DESKTOP_URL}
        mobileImageUrl={MOBILE_URL}
        opacityPercent={90}
      />,
    );

    const wrapper = screen.getByTestId("site-background-layer");
    expect(wrapper).toHaveAttribute("data-desktop-custom", "true");
    expect(wrapper).toHaveAttribute("data-mobile-custom", "true");

    const source = container.querySelector("picture source");
    expect(source).not.toBeNull();
    expect(source).toHaveAttribute("media", "(max-width: 767px)");
    expect(source).toHaveAttribute("srcset", MOBILE_URL);

    const img = container.querySelector("picture img") as HTMLImageElement;
    expect(img).toHaveAttribute("src", DESKTOP_URL);
    // Clamped from 90% -> 60%
    expect(img.style.getPropertyValue("--site-bg-opacity-desktop")).toBe("0.6");
    expect(img.style.getPropertyValue("--site-bg-opacity-mobile")).toBe("0.6");
  });

  it("allows a custom background opacity of 0%", () => {
    const { container } = render(
      <SiteBackgroundLayer desktopImageUrl={DESKTOP_URL} opacityPercent={0} />,
    );

    const img = container.querySelector("picture img") as HTMLImageElement;
    expect(img.style.getPropertyValue("--site-bg-opacity-desktop")).toBe("0");
    expect(img.style.getPropertyValue("--site-bg-opacity-mobile")).toBe("0");
  });

  it("applies separate saved crop positions and zoom for desktop and mobile backgrounds", () => {
    const { container } = render(
      <SiteBackgroundLayer
        desktopImageUrl={DESKTOP_URL}
        mobileImageUrl={MOBILE_URL}
        desktopFocus={{ focusX: 51, focusY: 28, zoom: 1.4 }}
        mobileFocus={{ focusX: 44, focusY: 16, zoom: 1.8 }}
      />,
    );

    const img = container.querySelector("picture img") as HTMLImageElement;
    expect(img.style.getPropertyValue("--site-bg-position-desktop")).toBe(
      "51% 28%",
    );
    expect(img.style.getPropertyValue("--site-bg-position-mobile")).toBe(
      "44% 16%",
    );
    expect(img.style.getPropertyValue("--site-bg-transform-desktop")).toBe(
      "translate(-0.4%, 8.8%) scale(1.4)",
    );
    expect(img.style.getPropertyValue("--site-bg-transform-mobile")).toBe(
      "translate(4.8%, 27.2%) scale(1.8)",
    );
  });

  it("omits <source> when mobile falls back to desktop and falls back per-URL on error", () => {
    const { container } = render(
      <SiteBackgroundLayer
        desktopImageUrl={DESKTOP_URL}
        mobileImageUrl={MOBILE_URL}
        opacityPercent={18}
      />,
    );

    // Simulate mobile <source> failing via currentSrc
    let img = container.querySelector("picture img") as HTMLImageElement;
    Object.defineProperty(img, "currentSrc", {
      value: MOBILE_URL,
      configurable: true,
    });
    fireEvent.error(img);

    expect(container.querySelector("picture source")).toBeNull();
    img = container.querySelector("picture img") as HTMLImageElement;
    expect(img).toHaveAttribute("src", DESKTOP_URL);

    // Simulate desktop failing -> falls back to built-in default
    Object.defineProperty(img, "currentSrc", {
      value: DESKTOP_URL,
      configurable: true,
    });
    fireEvent.error(img);

    img = container.querySelector("picture img") as HTMLImageElement;
    expect(img).toHaveAttribute("src", DEFAULT_URL);
    expect(screen.getByTestId("site-background-layer")).toHaveAttribute(
      "data-desktop-custom",
      "false",
    );
  });
});
