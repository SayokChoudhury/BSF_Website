import { sanitizePageSectionBody } from '../../src/modules/pages/page-section-content.util.js';

describe('sanitizePageSectionBody', () => {
  it('removes image alt and URL fields recursively while preserving other section data', () => {
    expect(
      sanitizePageSectionBody({
        content: 'The foundation has served the community since 2018.',
        historyImageAlt: 'Old image description',
        image_url: 'https://example.test/old-image.webp',
        imageCaption: 'This caption remains available.',
        timeline: [
          {
            heading: 'Foundation established',
            imageAltText: 'Nested alt text',
            imageURL: 'https://example.test/nested-image.webp',
          },
        ],
      }),
    ).toEqual({
      content: 'The foundation has served the community since 2018.',
      imageCaption: 'This caption remains available.',
      timeline: [{ heading: 'Foundation established' }],
    });
  });

  it('returns an empty object for non-object section data', () => {
    expect(sanitizePageSectionBody(null)).toEqual({});
    expect(sanitizePageSectionBody(['legacy'])).toEqual({});
  });
});
