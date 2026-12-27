import { mediaFocusStyle } from "@/lib/media-focus";

describe("mediaFocusStyle", () => {
  it("centers images and uses 1x zoom when an asset has no crop metadata", () => {
    expect(mediaFocusStyle(null)).toEqual({
      objectPosition: "50% 50%",
      scale: "1",
    });
  });

  it("returns the saved focal point and zoom for cropped media", () => {
    expect(mediaFocusStyle({ focusX: 42, focusY: 18, zoom: 1.8 })).toEqual({
      objectPosition: "42% 18%",
      scale: "1.8",
    });
  });

  it("clamps malformed values to supported focus and zoom bounds", () => {
    expect(mediaFocusStyle({ focusX: 130, focusY: -12, zoom: 5 })).toEqual({
      objectPosition: "100% 0%",
      scale: "3",
    });
  });
});
