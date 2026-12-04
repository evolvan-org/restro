'use client';

import type { LossRecordRef } from '@rms/api-contract';
import { Clock, FileText } from 'lucide-react';
import type { ReactElement } from 'react';

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { getApiErrorMessage } from '@/lib/api-error';
import { useLossEvidence } from '@/services/api/requests/loss';

import { shortDateTime } from './loss-ui';

/**
 * Slide-over evidence drawer for any record chip (`kot`, `bill`, `count`, `receipt`, `waste`, `void`).
 * Fetches `GET /loss/evidence/:type/:id` and renders facts, line breakdown and full lifecycle timeline.
 */
export default function EvidenceDrawer({
  record,
  onClose,
}: {
  record: LossRecordRef | null;
  onClose: () => void;
}): ReactElement {
  const query = useLossEvidence(record?.type, record?.id, Boolean(record));
  const data = query.data;

  return (
    <Sheet open={Boolean(record)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>{data?.title ?? record?.label ?? 'Evidence'}</span>
          </SheetTitle>
          <SheetDescription>
            {data?.subtitle ?? (record ? `Record type: ${record.type.toUpperCase()}` : '')}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 px-4 pb-6">
          {query.isPending && (
            <p className="text-sm text-muted-foreground">Loading record details…</p>
          )}
          {query.isError && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {getApiErrorMessage(query.error, 'Could not load this record.')}
            </p>
          )}

          {data && (
            <>
              {data.facts.length > 0 && (
                <section aria-label="Facts">
                  <h3 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                    Summary
                  </h3>
                  <dl className="grid grid-cols-2 gap-2.5 rounded-xl border bg-muted/30 p-3 text-sm">
                    {data.facts.map((fact) => (
                      <div key={fact.label} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">{fact.label}</dt>
                        <dd className="font-medium break-words">{fact.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}

              {data.lines.length > 0 && (
                <section aria-label="Lines">
                  <h3 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                    Items & amounts
                  </h3>
                  <ul className="divide-y rounded-xl border bg-card text-sm">
                    {data.lines.map((line, index) => (
                      <li key={`${line.label}-${index}`} className="px-3 py-2.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-medium">{line.label}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {line.value}
                          </span>
                        </div>
                        {line.note && (
                          <p className="mt-0.5 text-xs text-muted-foreground">{line.note}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {data.timeline.length > 0 && (
                <section aria-label="Timeline">
                  <h3 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                    Lifecycle timeline
                  </h3>
                  <ol className="space-y-3 border-l-2 border-border pl-4">
                    {data.timeline.map((event, index) => (
                      <li key={`${event.at}-${event.label}-${index}`} className="relative text-sm">
                        <span
                          className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-background bg-primary"
                          aria-hidden
                        />
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-medium">{event.label}</span>
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                            <Clock className="size-3" aria-hidden />
                            {shortDateTime(event.at)}
                          </span>
                        </div>
                        {event.actor && (
                          <p className="text-xs text-muted-foreground">By {event.actor}</p>
                        )}
                        {event.detail && <p className="mt-0.5 text-xs">{event.detail}</p>}
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
