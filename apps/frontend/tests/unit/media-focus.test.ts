import { mediaFocusStyle, mediaFocusTransform } from "@/lib/media-focus";

describe("mediaFocusStyle", () => {
  it("centers images and uses 1x zoom when an asset has no crop metadata", () => {
    expect(mediaFocusStyle(null)).toEqual({
      objectPosition: "50% 50%",
      transform: "translate(0%, 0%) scale(1)",
      transformOrigin: "center",
    });
  });

  it("returns the saved focal point and translates both axes when zoomed", () => {
    expect(mediaFocusStyle({ focusX: 42, focusY: 18, zoom: 1.8 })).toEqual({
      objectPosition: "42% 18%",
      transform: "translate(6.4%, 25.6%) scale(1.8)",
      transformOrigin: "center",
    });
  });

  it("clamps malformed values to supported focus and zoom bounds", () => {
    expect(mediaFocusStyle({ focusX: 130, focusY: -12, zoom: 5 })).toEqual({
      objectPosition: "100% 0%",
      transform: "translate(-100%, 100%) scale(3)",
      transformOrigin: "center",
    });
  });
});

describe("mediaFocusTransform", () => {
  it("moves the zoomed image to the requested horizontal and vertical extremes", () => {
    expect(mediaFocusTransform({ focusX: 0, focusY: 0, zoom: 2 })).toBe(
      "translate(50%, 50%) scale(2)",
    );
    expect(mediaFocusTransform({ focusX: 100, focusY: 100, zoom: 2 })).toBe(
      "translate(-50%, -50%) scale(2)",
    );
  });
});
