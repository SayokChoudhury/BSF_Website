const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'ul',
  'ol',
  'li',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'code',
  'pre',
  'a',
  'hr',
]);

const VOID_TAGS = new Set(['br', 'hr']);

const DANGEROUS_BLOCK_REGEX =
  /<\s*(script|style|iframe|object|embed|svg|math|form)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;

const DANGEROUS_SELF_CLOSING_REGEX =
  /<\s*(script|style|iframe|object|embed|svg|math|form|input|button|meta|link|base)\b[^>]*\/?>/gi;

const SAFE_LINK_HREF_REGEX = /^(?:https?:\/\/|mailto:|\/)/i;

function extractSafeHref(rawAttrs: string): string | null {
  const match = rawAttrs.match(
    /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i,
  );
  const candidate = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
  if (!candidate || !SAFE_LINK_HREF_REGEX.test(candidate)) {
    return null;
  }
  return candidate
    .replace(/&(?!amp;|lt;|gt;|quot;|#39;|#\d+;|#x[0-9a-fA-F]+;)/gi, '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function wantsBlankTarget(rawAttrs: string): boolean {
  const match = rawAttrs.match(
    /\btarget\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i,
  );
  const val = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '')
    .trim()
    .toLowerCase();
  return val === '_blank';
}

/**
 * Strips dangerous HTML blocks (script/style/iframe/svg/event handlers/javascript: URLs)
 * and keeps only safe semantic formatting tags while preserving Markdown/plain text.
 */
export function sanitizeRichText(input: string): string {
  const withoutDangerousBlocks = input
    .replace(DANGEROUS_BLOCK_REGEX, '')
    .replace(DANGEROUS_SELF_CLOSING_REGEX, '');

  return withoutDangerousBlocks.replace(
    /<\s*(\/?)\s*([a-zA-Z0-9]+)([^>]*)>/g,
    (_fullMatch, slash: string, rawTagName: string, rawAttrs: string) => {
      const tagName = rawTagName.toLowerCase();
      if (!ALLOWED_TAGS.has(tagName)) {
        return '';
      }

      const isClosing = slash === '/';
      if (isClosing) {
        return VOID_TAGS.has(tagName) ? '' : `</${tagName}>`;
      }

      if (VOID_TAGS.has(tagName)) {
        return `<${tagName}>`;
      }

      if (tagName === 'a') {
        const safeHref = extractSafeHref(rawAttrs);
        if (!safeHref) {
          return '<a>';
        }
        const targetAttrs = wantsBlankTarget(rawAttrs)
          ? ' target="_blank" rel="noopener noreferrer"'
          : '';
        return `<a href="${safeHref}"${targetAttrs}>`;
      }

      return `<${tagName}>`;
    },
  );
}
