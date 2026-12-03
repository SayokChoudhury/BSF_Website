import { Badge } from '@/components/ui/badge';
import type { ContentStatus } from '@/types/cms';

const STATUS_STYLE: Record<
  ContentStatus,
  { label: string; variant: 'warning' | 'success' | 'neutral' }
> = {
  DRAFT: { label: 'Draft', variant: 'warning' },
  PUBLISHED: { label: 'Published', variant: 'success' },
  UNPUBLISHED: { label: 'Unpublished', variant: 'neutral' },
};

export function ContentStatusBadge({ status }: { status: ContentStatus }) {
  const cfg = STATUS_STYLE[status] ?? {
    label: status,
    variant: 'neutral' as const,
  };
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}
