import { sanitizeRichHtml } from "@/lib/sanitize-html";

interface RichTextContentProps {
  content: string;
}

const HAS_HTML_TAG_REGEX = /<\/?[a-z][\s\S]*>/i;

const RICH_TEXT_CLASSES =
  "max-w-[68ch] space-y-4 text-base leading-relaxed text-[#4A5D5B] " +
  "[&_h2]:mt-6 [&_h2]:font-[family-name:var(--font-plus-jakarta)] [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-[#1A2423] " +
  "[&_h3]:mt-5 [&_h3]:font-[family-name:var(--font-plus-jakarta)] [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-[#1A2423] " +
  "[&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:space-y-1.5 " +
  "[&_blockquote]:border-l-4 [&_blockquote]:border-[#1E5F5B] [&_blockquote]:bg-[#EEF4F3] [&_blockquote]:px-4 [&_blockquote]:py-2 [&_blockquote]:italic [&_blockquote]:text-[#1A2423] " +
  "[&_a]:font-semibold [&_a]:text-[#1E5F5B] [&_a]:underline [&_strong]:font-semibold [&_strong]:text-[#1A2423] [&_hr]:border-[#D8E3E1]";

export function RichTextContent({ content }: RichTextContentProps) {
  const trimmed = content.trim();
  if (!trimmed) {
    return null;
  }

  if (!HAS_HTML_TAG_REGEX.test(trimmed)) {
    return (
      <div className="max-w-[68ch] whitespace-pre-line text-base leading-relaxed text-[#4A5D5B]">
        {trimmed}
      </div>
    );
  }

  const sanitized = sanitizeRichHtml(trimmed);
  return (
    <div
      className={RICH_TEXT_CLASSES}
      dangerouslySetInnerHTML={{ __html: sanitized }}
    />
  );
}
