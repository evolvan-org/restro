'use client';

import type { FireOrderResponse, OrderItem } from '@rms/api-contract';
import { type ReactElement, useState } from 'react';

import ServingGroups from '@/components/ServingGroups';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type Props = {
  items: OrderItem[];
  result?: FireOrderResponse;
  isPending: boolean;
  /** Latest group already started while earlier dishes are unserved; null when nothing is. */
  startedGroup: number | null;
  onArrange: (items: { orderItemId: string; servingGroup: number }[]) => Promise<unknown>;
  onConfirm: () => Promise<FireOrderResponse>;
  onClose: () => void;
};

/** Where the dish is made; a combo can be both. */
function stationsOf(item: OrderItem): string {
  const types = item.selections?.components.length
    ? item.selections.components.map((component) => component.itemType)
    : [item.itemType];
  return [...new Set(types.map((type) => (type === 'FOOD' ? 'Kitchen' : 'Bar')))].join(', ');
}

export default function SendOrderDialog({
  items,
  result,
  isPending,
  startedGroup,
  onArrange,
  onConfirm,
  onClose,
}: Props): ReactElement {
  // Only the captain's changes; every other dish keeps the group it came with.
  const [groups, setGroups] = useState<ReadonlyMap<string, number>>(new Map());
  const groupOf = (item: OrderItem): number => groups.get(item.id) ?? item.servingGroup;

  async function submit(): Promise<void> {
    if (isPending) return;
    try {
      const moved = items.filter((item) => groupOf(item) !== item.servingGroup);
      if (moved.length > 0) {
        await onArrange(
          moved.map((item) => ({ orderItemId: item.id, servingGroup: groupOf(item) })),
        );
      }
      await onConfirm();
    } catch {
      // The mutation hook reports the error; keep the dialog open for retry.
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!isPending}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{result ? 'Order sent' : 'Send order?'}</DialogTitle>
            <ContextualHelp topic="Sending an order" besideLabel>
              {'Sending creates preparation tickets for the stations handling the items.'}
            </ContextualHelp>
          </div>
          <DialogDescription>
            {result
              ? 'The following kitchen order tickets were created.'
              : `${items.length} unsent item${items.length === 1 ? '' : 's'} will be sent for preparation.`}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4">
            {result.kots.map((kot) => (
              <section key={kot.id} className="space-y-2 rounded-lg border p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold">{kot.kotNumber}</h3>
                  <Badge variant="secondary">{kot.destination}</Badge>
                </div>
                <ul className="space-y-2 text-sm">
                  {kot.items.map((item) => (
                    <li key={item.id}>
                      <p>
                        {item.quantity} × {item.name}
                      </p>
                      {item.specialInstructions && (
                        <p className="break-words text-muted-foreground">
                          {item.specialInstructions}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <ServingGroups
            startedGroup={startedGroup}
            disabled={isPending}
            onChange={(changes) =>
              setGroups((current) => {
                const next = new Map(current);
                for (const { id, servingGroup } of changes) next.set(id, servingGroup);
                return next;
              })
            }
            items={items.map((item) => ({
              id: item.id,
              name: item.name,
              servingGroup: groupOf(item),
              menuServingGroup: item.menuServingGroup,
              content: (
                <>
                  {item.quantity} × {item.name}
                  <span className="block text-xs text-muted-foreground">
                    {[stationsOf(item), item.specialInstructions].filter(Boolean).join(' · ')}
                  </span>
                </>
              ),
            }))}
          />
        )}

        <DialogFooter>
          {result ? (
            <Button type="button" onClick={onClose}>
              Close
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" disabled={isPending} onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" disabled={isPending} onClick={() => void submit()}>
                {isPending ? 'Sending...' : 'Send to kitchen'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
