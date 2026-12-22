import { Badge } from '@rms/ui/badge';
import type { ReactElement } from 'react';

import type { PlanStatus } from './plan';

const TONES: Record<PlanStatus, string> = {
  Trial: 'bg-amber-100 text-amber-800',
  Active: 'bg-green-100 text-green-800',
  'Read-only': 'bg-red-100 text-red-800',
  Complimentary: 'bg-[#efe7dc] text-[#4a3f38]',
  'No plan': 'bg-muted text-muted-foreground',
};

export function StatusPill({ status }: { status: PlanStatus }): ReactElement {
  return (
    <Badge className={`gap-1.5 font-semibold ${TONES[status]}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {status}
    </Badge>
  );
}
