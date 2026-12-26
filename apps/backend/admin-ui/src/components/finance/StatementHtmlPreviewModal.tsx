import * as React from 'react';
import { Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { AdHocPreviewItem } from '@/types/step42b';

export interface StatementHtmlPreviewModalProps {
  title: string;
  subtitle?: string;
  html: string | null;
  previews?: AdHocPreviewItem[];
  onClose: () => void;
}

export function StatementHtmlPreviewModal({
  title,
  subtitle,
  html,
  previews,
  onClose,
}: StatementHtmlPreviewModalProps) {
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const [activeIndex, setActiveIndex] = React.useState(0);

  const hasMultiple = Boolean(previews && previews.length > 1);
  React.useEffect(() => {
    setActiveIndex(0);
  }, [html, previews?.length]);

  const activePreview =
    previews && previews.length > 0
      ? (previews[activeIndex] ?? previews[0])
      : null;
  const displayHtml = activePreview ? activePreview.html : html;
  const displayTitle =
    hasMultiple && activePreview
      ? `Patient Financial Statement — ${activePreview.statementNumber}`
      : title;
  const displaySubtitle =
    hasMultiple && activePreview
      ? `${activePreview.episodeLabel ? `${activePreview.episodeLabel} · ` : ''}${activePreview.periodLabel}`
      : subtitle;

  if (!displayHtml) return null;

  function handlePrint() {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.focus();
      win.print();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
    >
      <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E3E1] bg-[#F8FAF9] px-5 py-3">
          <div>
            <h2 className="text-base font-bold text-[#1A2423]">{displayTitle}</h2>
            {displaySubtitle ? (
              <p className="text-xs text-[#4A5D5B]">{displaySubtitle}</p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={handlePrint}>
              <Printer className="h-4 w-4" />
              <span>Print / Save as PDF</span>
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              <X className="h-4 w-4" />
              <span>Close</span>
            </Button>
          </div>
        </div>
        {hasMultiple && previews ? (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[#D8E3E1] bg-[#EEF4F3] px-5 py-2">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-[#4A5D5B]">
              {previews.length} Episode Statements:
            </span>
            {previews.map((item, idx) => (
              <button
                key={item.statementNumber}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={
                  idx === activeIndex
                    ? 'cursor-pointer rounded-md bg-[#1E5F5B] px-3 py-1 text-xs font-semibold text-white'
                    : 'cursor-pointer rounded-md border border-[#D8E3E1] bg-white px-3 py-1 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]'
                }
              >
                {item.episodeSequence
                  ? `Episode #${item.episodeSequence}`
                  : `Statement #${idx + 1}`}
              </button>
            ))}
          </div>
        ) : null}
        <iframe
          ref={iframeRef}
          title={displayTitle}
          srcDoc={displayHtml}
          sandbox="allow-modals allow-same-origin"
          className="h-full w-full flex-1 bg-white"
        />
      </div>
    </div>
  );
}
