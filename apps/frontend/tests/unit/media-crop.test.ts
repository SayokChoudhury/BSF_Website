import { describe, expect, it } from 'vitest';
import { getMediaCropOverflow } from '../../../backend/admin-ui/src/lib/media-crop';

describe('getMediaCropOverflow', () => {
  it('identifies horizontal-only crop for a landscape image in the 16:10 preview', () => {
    expect(
      getMediaCropOverflow({
        imageWidth: 1672,
        imageHeight: 941,
        frameAspectRatio: 16 / 10,
        zoom: 1,
      }),
    ).toEqual({ horizontal: true, vertical: false });
  });

  it('identifies vertical-only crop for a portrait image in the 16:10 preview', () => {
    expect(
      getMediaCropOverflow({
        imageWidth: 941,
        imageHeight: 1672,
        frameAspectRatio: 16 / 10,
        zoom: 1,
      }),
    ).toEqual({ horizontal: false, vertical: true });
  });

  it('enables both axes when zoom creates overflow in both directions', () => {
    expect(
      getMediaCropOverflow({
        imageWidth: 1672,
        imageHeight: 941,
        frameAspectRatio: 16 / 10,
        zoom: 1.1,
      }),
    ).toEqual({ horizontal: true, vertical: true });
  });

  it('disables both axes when the original image is shown at 1x without cropping', () => {
    expect(
      getMediaCropOverflow({
        imageWidth: 1672,
        imageHeight: 941,
        frameAspectRatio: 1672 / 941,
        zoom: 1,
      }),
    ).toEqual({ horizontal: false, vertical: false });
  });

  it('fails open while image dimensions are not available', () => {
    expect(
      getMediaCropOverflow({
        imageWidth: 0,
        imageHeight: 0,
        frameAspectRatio: 16 / 10,
        zoom: 1,
      }),
    ).toEqual({ horizontal: true, vertical: true });
  });
});
