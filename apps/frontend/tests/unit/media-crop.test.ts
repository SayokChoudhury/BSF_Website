import { describe, expect, it } from 'vitest';
import {
  getMediaCropOverflow,
  getMediaFocusStyle,
} from '../../../backend/admin-ui/src/lib/media-crop';

describe('getMediaCropOverflow', () => {
  it('identifies horizontal-only crop for a landscape image in the 16:10 preview', () => {
    const overflow = getMediaCropOverflow({
      imageWidth: 1672,
      imageHeight: 941,
      frameAspectRatio: 16 / 10,
      zoom: 1,
    });

    expect(overflow.horizontal).toBe(true);
    expect(overflow.vertical).toBe(false);
    expect(overflow.horizontalRatio).toBeGreaterThan(0);
    expect(overflow.verticalRatio).toBe(0);
  });

  it('identifies vertical-only crop for a portrait image in the 16:10 preview', () => {
    const overflow = getMediaCropOverflow({
      imageWidth: 941,
      imageHeight: 1672,
      frameAspectRatio: 16 / 10,
      zoom: 1,
    });

    expect(overflow.horizontal).toBe(false);
    expect(overflow.vertical).toBe(true);
    expect(overflow.horizontalRatio).toBe(0);
    expect(overflow.verticalRatio).toBeGreaterThan(0);
  });

  it('calculates real overflow on both axes when zoom is applied to a portrait image', () => {
    const overflow = getMediaCropOverflow({
      imageWidth: 941,
      imageHeight: 1672,
      frameAspectRatio: 16 / 10,
      zoom: 1.5,
    });

    expect(overflow.horizontal).toBe(true);
    expect(overflow.vertical).toBe(true);
    // A portrait image has no natural horizontal overflow in a wide frame;
    // at 1.5x zoom it gains 50% of the frame width as horizontal pan range.
    expect(overflow.horizontalRatio).toBeCloseTo(0.5);
    expect(overflow.verticalRatio).toBeGreaterThan(0.5);
  });

  it('disables both axes when the original image is shown at 1x without cropping', () => {
    expect(
      getMediaCropOverflow({
        imageWidth: 1672,
        imageHeight: 941,
        frameAspectRatio: 1672 / 941,
        zoom: 1,
      }),
    ).toMatchObject({
      horizontal: false,
      vertical: false,
      horizontalRatio: 0,
      verticalRatio: 0,
    });
  });

  it('fails open while image dimensions are not available', () => {
    expect(
      getMediaCropOverflow({
        imageWidth: 0,
        imageHeight: 0,
        frameAspectRatio: 16 / 10,
        zoom: 1.5,
      }),
    ).toEqual({
      horizontal: true,
      vertical: true,
      horizontalRatio: 0.5,
      verticalRatio: 0.5,
    });
  });
});

describe('getMediaFocusStyle', () => {
  it('translates the zoomed preview in both axes instead of only scaling it around center', () => {
    expect(
      getMediaFocusStyle({ focusX: 100, focusY: 0, zoom: 2 }),
    ).toEqual({
      objectPosition: '100% 0%',
      transform: 'translate(-50%, 50%) scale(2)',
      transformOrigin: 'center',
    });
  });
});
