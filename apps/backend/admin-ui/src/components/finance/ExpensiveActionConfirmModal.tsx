import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ExpensiveActionConfirmModalProps {
  open: boolean;
  actionLabel?: string;
  children?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ExpensiveActionConfirmModal({
  open,
  actionLabel,
  children,
  onConfirm,
  onCancel,
}: ExpensiveActionConfirmModalProps) {
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="expensive-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-xl border border-[#D8E3E1] bg-white p-5 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#FEF3C7] text-[#92400E]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h2
              id="expensive-confirm-title"
              className="text-base font-bold text-[#1A2423]"
            >
              Confirm Background Operation
            </h2>
            {actionLabel ? (
              <p className="text-xs font-medium text-[#4A5D5B]">
                Action: {actionLabel}
              </p>
            ) : null}
            <p className="text-sm text-[#1A2423]">
              This is an expensive task. Are you sure you want to continue?
            </p>
            {children ? <div className="pt-2">{children}</div> : null}
          </div>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            No
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              onCancel();
              onConfirm();
            }}
          >
            Yes
          </Button>
        </div>
      </div>
    </div>
  );
}
