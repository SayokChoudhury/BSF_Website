/**
 * Updates or removes the Admin Portal browser tab favicon element so saving a
 * new favicon in Settings immediately takes effect in the admin UI as well.
 */
export function syncDocumentFavicon(faviconUrl: string | null | undefined): void {
  if (typeof document === 'undefined') return;
  const trimmed = faviconUrl?.trim() || '';
  const selector = 'link[rel="icon"]';
  let link = document.querySelector<HTMLLinkElement>(selector);

  if (!trimmed) {
    link?.remove();
    return;
  }

  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = trimmed;
}
