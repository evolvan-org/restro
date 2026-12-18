'use client';

import type { ItemVoid, Order, OrderItem } from '@rms/api-contract';
import { formatRupees, formatTableLabel } from '@rms/shared';
import { cn } from 'cn';
import { Minus, Plus } from 'lucide-react';
import { type ReactElement, type ReactNode, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/containers/Waste/WasteSettings';
import { activeUnits, billFor, kitchenChip, voidPlan } from '@/lib/voids';
import {
  useMyVoidRestriction,
  useVoidOrderItem,
  useVoidReasons,
} from '@/services/api/requests/voids';

import { KitchenChip } from './KitchenChip';
import { DestructiveButton, InfoBanner, ReasonPicker, reasonProblem, VoidSurface } from './parts';
import VoidOutcomeDialog from './VoidOutcomeDialog';

type Props = {
  order: Order;
  item: OrderItem;
  /** False for captains: units the kitchen started can't be voided by them. */
  canVoidSent: boolean;
  onClose: () => void;
};

/** Void all or part of one sent line (REST-115 Flow B), with a live bill preview. */
export default function VoidItemDialog({ order, item, canVoidSent, onClose }: Props): ReactElement {
  const reasons = useVoidReasons('ITEM');
  const voidItem = useVoidOrderItem();
  const active = activeUnits(item);
  const [quantity, setQuantity] = useState(active);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  /** The user's own "Guest still pays" choice; null follows the reason's preset. */
  const [chargeChoice, setChargeChoice] = useState<boolean | null>(null);
  /** REST-151: cooked dishes just voided, asked about before the dialog closes. */
  const [unresolved, setUnresolved] = useState<ItemVoid[] | null>(null);
  const plan = voidPlan(item, quantity);
  // A Loss Detective case can tighten this user's voids: started items need another manager.
  const restriction = useMyVoidRestriction(canVoidSent).data?.restriction ?? null;
  const restricted = plan.started > 0 && canVoidSent && restriction !== null;
  const blocked = (plan.started > 0 && !canVoidSent) || restricted;
  const problem = reasonProblem(reasons.data ?? [], reasonId, note);
  const reason = reasons.data?.find((entry) => entry.id === reasonId);
  // REST-151: only units the kitchen had started can stay on the bill.
  const canCharge = plan.started > 0 && canVoidSent;
  const charge = canCharge && (chargeChoice ?? reason?.chargeIfPrepared ?? false);
  const charged = charge ? plan.started : 0;
  const removed = Number(item.unitPrice) * (quantity - charged);
  const chargeHint = !charge
    ? 'The dish comes off the bill'
    : plan.started === quantity
      ? 'Kitchen stops, but the dish stays on the bill at full price'
      : `Kitchen stops; the ${plan.started} already started stay on the bill at full price`;
  const before = billFor(order);
  const after = billFor(order, [{ itemId: item.id, units: quantity - charged }]);
  const chip = kitchenChip(item);
  const name = `${quantity} × ${item.name}`;

  async function submit(): Promise<void> {
    setTouched(true);
    if (problem || !reasonId || blocked) return;
    try {
      const response = await voidItem.mutateAsync({
        orderId: order.id,
        itemId: item.id,
        quantity,
        reasonId,
        ...(note.trim() && { note: note.trim() }),
        // Always explicit: the server's started count can be higher (a combo's later component),
        // and the bill must match what the dialog showed.
        chargeGuest: charge,
      });
      const pending = response.voids.filter(
        (entry) => entry.resolutionStatus === 'PENDING_RESOLUTION',
      );
      if (pending.length) setUnresolved(pending);
      else onClose();
    } catch {
      // The request hook reports the error and refreshes the order.
    }
  }

  if (unresolved) {
    return (
      <VoidOutcomeDialog
        voids={unresolved}
        source="ORDER"
        laterLabel="Decide later"
        laterHint="If you decide later, the kitchen display keeps asking until someone answers."
        onClose={onClose}
      />
    );
  }

  return (
    <VoidSurface
      title={`Void Item · Table ${formatTableLabel(order.table.tableNumber, order.table.mergedTableNumbers)}`}
      busy={voidItem.isPending}
      onClose={onClose}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            className="h-12 px-4 text-[15px]"
            disabled={voidItem.isPending}
            onClick={onClose}
          >
            Cancel
          </Button>
          <DestructiveButton
            disabled={voidItem.isPending || reasons.isPending || blocked}
            onClick={() => void submit()}
          >
            {voidItem.isPending ? 'Voiding…' : `Void ${name}`}
          </DestructiveButton>
        </>
      }
    >
      <div className="flex items-center gap-3 rounded-[10px] border p-3.5">
        <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-[15px] font-bold">
          {active}×
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">{item.name}</p>
          <p className="text-[13px] text-muted-foreground">
            {formatRupees(item.unitPrice)} each · {active} on the order
          </p>
        </div>
        {chip && <KitchenChip chip={chip} />}
      </div>

      {plan.started > 0 ? (
        <InfoBanner tone="warning">
          {restricted
            ? `Until ${new Date(restriction.until).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, another manager has to void items the kitchen has started.`
            : canVoidSent
              ? 'Already preparing. Next, you say what happens to the dish.'
              : 'The kitchen has already started this. Ask a manager to void it.'}
        </InfoBanner>
      ) : (
        <InfoBanner>
          {plan.pending > 0
            ? 'Not started yet — no stock to resolve'
            : 'Not sent yet — nothing to resolve'}
        </InfoBanner>
      )}

      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold" id="void-quantity">
          Quantity to void
        </p>
        <div className="flex items-center gap-3" role="group" aria-labelledby="void-quantity">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-11"
            aria-label="One fewer"
            disabled={quantity <= 1 || voidItem.isPending}
            onClick={() => setQuantity((value) => Math.max(1, value - 1))}
          >
            <Minus className="size-4" aria-hidden />
          </Button>
          <output className="w-10 text-center text-xl font-bold tabular-nums" aria-live="polite">
            {quantity}
          </output>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-11"
            aria-label="One more"
            disabled={quantity >= active || voidItem.isPending}
            onClick={() => setQuantity((value) => Math.min(active, value + 1))}
          >
            <Plus className="size-4" aria-hidden />
          </Button>
          <span className="text-sm text-muted-foreground">
            Void {quantity} of {active}
          </span>
        </div>
      </div>

      <ReasonPicker
        reasons={reasons.data ?? []}
        reasonId={reasonId}
        note={note}
        onReason={(id) => {
          setReasonId(id);
          setChargeChoice(null);
        }}
        onNote={setNote}
        disabled={voidItem.isPending}
        error={touched ? problem : null}
      />

      {canCharge && (
        <div className="flex items-start justify-between gap-4 rounded-[10px] border p-3.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold" id="void-charge-guest">
              Guest still pays
            </p>
            <p className="text-[13px] text-muted-foreground">
              {chargeHint}
              {reason && (chargeChoice === null || chargeChoice === reason.chargeIfPrepared)
                ? ` · default for “${reason.name}”`
                : ''}
            </p>
          </div>
          <Switch
            checked={charge}
            label="Guest still pays"
            disabled={voidItem.isPending}
            onChange={setChargeChoice}
          />
        </div>
      )}

      <section
        className="flex flex-col gap-2 rounded-[10px] border bg-muted/40 p-4"
        aria-label="Bill after void"
      >
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold">Bill after void</p>
          <span className="rounded-full border border-green-200 bg-green-100 px-2 text-xs font-medium text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-300">
            Live
          </span>
        </div>
        <PreviewRow label="Items subtotal" was={before.subtotal} now={after.subtotal} />
        {before.discount > 0 && (
          <PreviewRow label="Discount" was={-before.discount} now={-after.discount} />
        )}
        {(before.cgst + before.sgst > 0 || after.cgst + after.sgst > 0) && (
          <>
            <PreviewRow
              label={`CGST ${Number(order.billing?.gstRate) / 2}%`}
              was={before.cgst}
              now={after.cgst}
            />
            <PreviewRow
              label={`SGST ${Number(order.billing?.gstRate) / 2}%`}
              was={before.sgst}
              now={after.sgst}
            />
          </>
        )}
        {(before.vat > 0 || after.vat > 0) && (
          <PreviewRow
            label={`VAT ${Number(order.billing?.vatRate)}%`}
            was={before.vat}
            now={after.vat}
          />
        )}
        {(before.serviceCharge > 0 || after.serviceCharge > 0) && (
          <PreviewRow
            label="Service charge (optional)"
            was={before.serviceCharge}
            now={after.serviceCharge}
          />
        )}
        <div className="my-1 h-px bg-border" />
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-base font-semibold">New total</span>
          <span className="flex items-baseline gap-2">
            <span className="text-xs text-muted-foreground">was {formatRupees(before.total)}</span>
            <span className="text-2xl font-bold tabular-nums">{formatRupees(after.total)}</span>
          </span>
        </div>
        {removed > 0 && (
          <div className="flex justify-end">
            <span className="rounded-full border border-red-200 bg-red-50 px-2 text-xs font-medium text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
              −{formatRupees(before.total - after.total)}
            </span>
          </div>
        )}
        <Note>
          {charged === 0
            ? `Removes ${name} (${formatRupees(removed)}) plus tax`
            : removed > 0
              ? `Removes ${quantity - charged} × ${item.name} (${formatRupees(removed)}) plus tax · guest still pays for ${charged}`
              : `No change: the guest still pays for ${name}`}
        </Note>
        <Note>
          {plan.started > 0
            ? 'Next, you say what happens to the dish'
            : 'Kitchen display updates right away'}
        </Note>
      </section>
    </VoidSurface>
  );
}

function PreviewRow({
  label,
  was,
  now,
}: {
  label: string;
  was: number;
  now: number;
}): ReactElement {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2 tabular-nums">
        <span className={cn('text-muted-foreground', was !== now && 'line-through')}>
          {formatRupees(was)}
        </span>
        <span className="font-medium">{formatRupees(now)}</span>
      </span>
    </div>
  );
}

function Note({ children }: { children: ReactNode }): ReactElement {
  return <p className="text-[13px] text-muted-foreground">{children}</p>;
}
