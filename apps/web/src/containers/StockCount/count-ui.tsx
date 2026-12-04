import type { StockCountSummary } from '@rms/api-contract';
import type { ReactElement } from 'react';

import { Badge } from '@/components/ui/badge';

export function when(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

export function StatusBadge({
  count,
}: {
  count: Pick<StockCountSummary, 'status' | 'appliedAt'>;
}): ReactElement {
  if (count.status === 'DRAFT') return <Badge>Open</Badge>;
  if (count.status === 'CANCELLED') return <Badge variant="outline">Cancelled</Badge>;
  return count.appliedAt ? (
    <Badge variant="active">Applied</Badge>
  ) : (
    <Badge variant="inactive">Submitted</Badge>
  );
}
