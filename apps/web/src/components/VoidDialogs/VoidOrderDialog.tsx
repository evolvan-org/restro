'use client';

import { formatRupees } from '@rms/shared';
import { cn } from 'cn';
import { CircleCheck, Users } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { useVoidOrder, useVoidReasons } from '@/services/api/requests/voids';

import { DestructiveButton, InfoBanner, ReasonPicker, reasonProblem, VoidSurface } from './parts';

type Props = {
  orderId: string;
  tableNumber: string;
  /** "Order #ORD-0418 · 3 items · ₹1,512" line, when the caller knows it. */
  summary?: { itemCount: number; total: string };
  onClose: () => void;
  onVoided?: () => void;
};

/** Void a whole order before prep (REST-115 Flow A): reason + what happens to the table. */
export default function VoidOrderDialog({
  orderId,
  tableNumber,
  summary,
  onClose,
  onVoided,
}: Props): ReactElement {
  const reasons = useVoidReasons('ORDER');
  const voidOrder = useVoidOrder();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [releaseTable, setReleaseTable] = useState(true);
  const [touched, setTouched] = useState(false);
  const problem = reasonProblem(reasons.data ?? [], reasonId, note);

  async function submit(): Promise<void> {
    setTouched(true);
    if (problem || !reasonId) return;
    try {
      await voidOrder.mutateAsync({
        orderId,
        reasonId,
        releaseTable,
        ...(note.trim() && { note: note.trim() }),
      });
      onVoided?.();
      onClose();
    } catch {
      // The request hook reports the error; keep the dialog open for a retry.
    }
  }

  const choices = [
    {
      value: true,
      icon: CircleCheck,
      title: 'Free table',
      body: `Marks Table ${tableNumber} Available for new guests.`,
    },
    {
      value: false,
      icon: Users,
      title: 'Keep guests seated',
      body: `Keeps Table ${tableNumber} Occupied so you can start a new order.`,
    },
  ];

  return (
    <VoidSurface
      title={`Void Order · Table ${tableNumber}`}
      subtitle={
        summary
          ? `${summary.itemCount} item${summary.itemCount === 1 ? '' : 's'} · ${formatRupees(summary.total)}`
          : undefined
      }
      busy={voidOrder.isPending}
      onClose={onClose}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            className="h-12 px-4 text-[15px]"
            disabled={voidOrder.isPending}
            onClick={onClose}
          >
            Cancel
          </Button>
          <DestructiveButton
            disabled={voidOrder.isPending || reasons.isPending}
            onClick={() => void submit()}
          >
            {voidOrder.isPending ? 'Voiding…' : 'Void order'}
          </DestructiveButton>
        </>
      }
    >
      <InfoBanner>
        No items are being prepared yet — order will be cancelled &amp; archived
      </InfoBanner>
      <ReasonPicker
        reasons={reasons.data ?? []}
        reasonId={reasonId}
        note={note}
        onReason={setReasonId}
        onNote={setNote}
        disabled={voidOrder.isPending}
        error={touched ? problem : null}
      />
      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold" id="void-table-outcome">
          Table {tableNumber} after voiding
        </p>
        <div
          role="radiogroup"
          aria-labelledby="void-table-outcome"
          className="flex flex-col gap-3 sm:flex-row"
        >
          {choices.map((choice) => {
            const checked = releaseTable === choice.value;
            const Icon = choice.icon;
            return (
              <button
                key={choice.title}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={voidOrder.isPending}
                onClick={() => setReleaseTable(choice.value)}
                className={cn(
                  'flex min-h-24 min-w-0 flex-1 items-start gap-3 rounded-[10px] text-left',
                  checked
                    ? 'border-2 border-neutral-900 bg-neutral-50 p-[15px] dark:border-neutral-100 dark:bg-neutral-900'
                    : 'border border-neutral-300 bg-background p-4 dark:border-neutral-700',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'grid size-5 shrink-0 place-items-center rounded-full border-2',
                    checked ? 'border-neutral-900 dark:border-neutral-100' : 'border-neutral-400',
                  )}
                >
                  {checked && (
                    <span className="size-2.5 rounded-full bg-neutral-900 dark:bg-neutral-100" />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-center gap-2 text-[15px] font-semibold">
                    <Icon className="size-[18px]" aria-hidden />
                    {choice.title}
                  </span>
                  <span className="text-[13px] text-muted-foreground">{choice.body}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </VoidSurface>
  );
}
