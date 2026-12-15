import * as React from 'react';
import { Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface StatementHtmlPreviewModalProps {
  title: string;
  subtitle?: string;
  html: string | null;
  onClose: () => void;
}

export function StatementHtmlPreviewModal({
  title,
  subtitle,
  html,
  onClose,
}: StatementHtmlPreviewModalProps) {
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);

  if (!html) return null;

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
      aria-label={title}
    >
      <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E3E1] bg-[#F8FAF9] px-5 py-3">
          <div>
            <h2 className="text-base font-bold text-[#1A2423]">{title}</h2>
            {subtitle ? (
              <p className="text-xs text-[#4A5D5B]">{subtitle}</p>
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
        <iframe
          ref={iframeRef}
          title={title}
          srcDoc={html}
          sandbox="allow-modals allow-same-origin"
          className="h-full w-full flex-1 bg-white"
        />
      </div>
    </div>
  );
}
