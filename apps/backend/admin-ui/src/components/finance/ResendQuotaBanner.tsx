import * as React from 'react';
import { Mail } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { fetchEmailQuotaStatus } from '@/lib/api-client';
import { formatIstDate } from '@/lib/ist-date';
import type { EmailQuotaStatusView } from '@/types/step42b';

interface ResendQuotaBannerProps {
  refreshKey?: number;
}

export function ResendQuotaBanner({ refreshKey = 0 }: ResendQuotaBannerProps) {
  const { hasPermission } = useAuth();
  const canReadQuota = hasPermission('finance:email:read');
  const [quota, setQuota] = React.useState<EmailQuotaStatusView | null>(null);

  React.useEffect(() => {
    if (!canReadQuota) return;
    let active = true;
    void fetchEmailQuotaStatus()
      .then((data) => {
        if (active) setQuota(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [canReadQuota, refreshKey]);

  if (!canReadQuota || !quota) {
    return null;
  }

  const lowQuota = quota.remainingToday <= 10;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
        lowQuota
          ? 'border-[#FDE68A] bg-[#FEF3C7]/70 text-[#92400E]'
          : 'border-[#D8E3E1] bg-[#F8FAF9] text-[#1A2423]'
      }`}
    >
      <div className="flex items-center gap-2 font-medium">
        <Mail className="h-3.5 w-3.5 shrink-0 text-[#1E5F5B]" />
        <span>
          Daily Outgoing Email Limit ({quota.provider.toUpperCase()}):{' '}
          <strong className="font-mono tabular-nums">
            {quota.remainingToday} / {quota.dailyLimit}
          </strong>{' '}
          remaining today ({quota.usedToday} accepted · UTC date{' '}
          {formatIstDate(quota.utcDate)})
        </span>
      </div>
      <span className="text-[11px] text-[#4A5D5B]">
        Resets daily at 00:00 UTC (05:30 AM IST)
      </span>
    </div>
  );
}
