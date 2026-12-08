import {
  extractMetaThumbnailFromHtml,
  extractYouTubeVideoId,
  isSafeExternalHttpUrl,
} from "@/lib/video-thumbnail";

describe("External Video Thumbnail Helpers", () => {
  it("extracts YouTube video IDs from watch, shorts, embed, live, and youtu.be URLs", () => {
    expect(
      extractYouTubeVideoId(
        new URL("https://www.youtube.com/shorts/Liwtkoj2HV8"),
      ),
    ).toBe("Liwtkoj2HV8");
    expect(
      extractYouTubeVideoId(
        new URL("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
      ),
    ).toBe("dQw4w9WgXcQ");
    expect(
      extractYouTubeVideoId(new URL("https://youtu.be/dQw4w9WgXcQ?t=10")),
    ).toBe("dQw4w9WgXcQ");
    expect(
      extractYouTubeVideoId(
        new URL("https://www.youtube.com/embed/dQw4w9WgXcQ"),
      ),
    ).toBe("dQw4w9WgXcQ");
    expect(
      extractYouTubeVideoId(new URL("https://example.com/watch?v=dQw4w9WgXcQ")),
    ).toBeNull();
  });

  it("rejects non-http(s) and private/loopback URLs", () => {
    expect(isSafeExternalHttpUrl("http://localhost:4000/video")).toBeNull();
    expect(isSafeExternalHttpUrl("http://127.0.0.1/video")).toBeNull();
    expect(isSafeExternalHttpUrl("http://192.168.1.5/video")).toBeNull();
    expect(isSafeExternalHttpUrl("javascript:alert(1)")).toBeNull();
    expect(
      isSafeExternalHttpUrl("https://www.youtube.com/shorts/Liwtkoj2HV8")
        ?.hostname,
    ).toBe("www.youtube.com");
  });

  it("extracts and resolves OpenGraph/Twitter thumbnails from external HTML pages", () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Sample" />
          <meta property="og:image" content="/media/thumb.jpg?w=640&amp;q=80" />
        </head>
      </html>
    `;
    const thumb = extractMetaThumbnailFromHtml(
      html,
      new URL("https://example.org/videos/123"),
    );
    expect(thumb).toBe("https://example.org/media/thumb.jpg?w=640&q=80");
  });
});
