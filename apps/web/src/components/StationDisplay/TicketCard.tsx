'use client';

import type { KotQueueItem } from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import { formatTableLabel } from '@rms/shared';
import { useIsMutating } from '@tanstack/react-query';
import {
  ArrowRight,
  Check,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Flame,
  LoaderCircle,
  MapPin,
  QrCode,
  Timer,
} from 'lucide-react';
import { memo, type ReactElement, useState } from 'react';
import { toast } from 'sonner';

import ThermalPrint from '@/components/ThermalPrint';
import SendToWasteDialog from '@/components/VoidDialogs/SendToWasteDialog';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { useTransitionKot } from '@/services/api/requests/kots';
import { KotQueryKey } from '@/services/api/types/KotQueryKey';

import { type ActiveKotStatus, LANES, type StationConfig } from './config';
import { useNow } from './hooks';
import { formatClock, formatElapsed, type Urgency } from './mapper';
import PreparationDialog from './PreparationDialog';

const PRINT_STATUS = {
  QUEUED: 'Print queued',
  PRINTING: 'Sending to printer',
  SENT: 'Sent to printer',
  UNCONFIRMED: 'Print unconfirmed',
} as const;

const TIMER_CLASS: Record<Urgency, string> = {
  ok: 'bg-[var(--surface2)] text-[var(--text)]',
  warn: 'bg-[var(--amber)] text-[var(--amber-fg)]',
  late: 'bg-[var(--red)] text-[var(--red-fg)]',
};

/** Owns the per-second tick so the card itself only re-renders when its urgency changes. */
function ElapsedTimer({
  createdAt,
  urgency,
}: {
  createdAt: string;
  urgency: Urgency;
}): ReactElement {
  const now = useNow();
  return (
    <span
      title={`Waiting since ${formatClock(createdAt)}`}
      className={`flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[22px] leading-[26px] font-extrabold ${TIMER_CLASS[urgency]}`}
    >
      <Timer className="size-[18px]" strokeWidth={2.4} aria-hidden />
      {formatElapsed(createdAt, now)}
    </span>
  );
}

export type ActiveTicket = KotQueueItem & { status: ActiveKotStatus };

function TicketCard({
  ticket,
  station,
  urgency,
  canAdvance,
  disabled,
  viaDispatch,
  dispatchLoading,
  animateIn,
}: {
  ticket: ActiveTicket;
  station: StationConfig;
  urgency: Urgency;
  canAdvance: boolean;
  disabled: boolean;
  /** Ready tickets of this station are sent to the table from the Dispatch screen. */
  viaDispatch: boolean;
  dispatchLoading: boolean;
  animateIn: boolean;
}): ReactElement {
  const { destination } = station;
  // This flag only tracks the operator opening and closing the preparation dialog.
  const [controlsOpen, setControlsOpen] = useState(false);
  // REST-151: a started dish can be sent to waste from the display; the captain then decides.
  const [wastingId, setWastingId] = useState<string | null>(null);
  const hasWaste = useFeatures().has(Feature.WASTE);
  const canWaste =
    usePermissions().can(Permission.WASTE_LOG) && hasWaste && canAdvance && !disabled;
  const wasting = ticket.items.find((item) => item.id === wastingId) ?? null;
  const { mutateAsync: advanceTicket } = useTransitionKot(destination, ticket.id);
  const isPending =
    useIsMutating({ mutationKey: [KotQueryKey.Transition, destination, ticket.id] }) > 0;
  const lane = LANES[ticket.status];
  const { section } = ticket.table;
  const tableNumber = formatTableLabel(ticket.table.tableNumber, ticket.table.mergedTableNumbers);
  const late = urgency === 'late';

  async function advance(): Promise<void> {
    try {
      const updated = await advanceTicket({
        id: ticket.id,
        input: { expectedStatus: ticket.status, status: lane.next },
      });
      if (updated.qr?.guestNotifiedAt && lane.next === 'READY') {
        toast.success(`Guest notified · Table ${tableNumber} sees “Your food is ready”`);
      }
      const stockIssue = updated.items.find((item) => item.stockUsageIssue)?.stockUsageIssue;
      if (stockIssue) {
        toast.warning('Ticket completed with a stock exception', { description: stockIssue });
      }
    } catch {
      // The request hook restores the ticket and owns the shared error toast.
    }
  }

  return (
    <article
      aria-label={`Table ${tableNumber}, ${section.name}, ${ticket.kotNumber}, ${lane.label}`}
      className={`kds-s-${ticket.status} flex flex-col overflow-hidden rounded-2xl bg-[var(--surface)] ${late ? 'kds-late border-2 border-[var(--red)]' : 'border border-[var(--border)]'} ${animateIn ? 'kds-enter' : ''}`}
    >
      <div className="h-1.5 bg-[var(--s)]" aria-hidden />
      <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-bold tracking-[0.08em] text-[var(--muted)] uppercase">
            Table
          </span>
          <span className="text-[44px] leading-[44px] font-extrabold tracking-[-0.03em]">
            {tableNumber}
          </span>
          <span
            title={section.name}
            className="mt-1.5 flex max-w-full items-center gap-1.5 self-start rounded-lg bg-[var(--surface2)] py-[5px] pr-2.5 pl-2 text-[15px] leading-5 font-bold"
          >
            <MapPin className="size-[15px] shrink-0" strokeWidth={2.4} aria-hidden />
            <span className="truncate">{section.name}</span>
          </span>
        </div>
        <div className="flex flex-col items-end gap-2">
          <ElapsedTimer createdAt={ticket.createdAt} urgency={urgency} />
          {ticket.preparation?.isPriority && <strong className="text-sm">Priority</strong>}
          {ticket.preparation?.heldAt && <strong className="text-sm">On hold</strong>}
          <span className="rounded-full bg-[var(--s)] px-2.5 py-[3px] text-xs font-extrabold tracking-[0.08em] text-[var(--s-fg)] uppercase">
            {lane.label}
          </span>
        </div>
      </div>
      {ticket.qr && (
        <div className="px-4 pb-2.5">
          <span className="inline-flex h-[26px] items-center gap-1.5 rounded-[7px] bg-[var(--qrt-b)] px-[9px] text-xs font-bold text-[var(--qrt-f)]">
            <QrCode className="size-3.5" strokeWidth={2.4} aria-hidden />
            QR · approved by {ticket.qr.approvedBy}
          </span>
        </div>
      )}
      <div className="flex justify-between gap-2 border-b border-[var(--border)] px-4 pb-3 text-[13px] text-[var(--muted)]">
        <b className="font-semibold">{ticket.kotNumber}</b>
        <span>Sent {formatClock(ticket.createdAt)}</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2.5 px-4 pt-3 pb-3.5">
        {ticket.items.map((item) => (
          <li key={item.id}>
            {item.quantity - (item.voidedQuantity ?? 0) > 0 && (
              <div className="flex items-start gap-3">
                <span className="grid h-[30px] min-w-[34px] shrink-0 place-items-center rounded-lg bg-[var(--surface2)] px-1.5 text-[17px] font-extrabold">
                  {item.quantity - (item.voidedQuantity ?? 0)}×
                </span>
                <span className="min-w-0 flex-1 text-[19px] leading-[30px] font-semibold text-pretty">
                  {item.name}
                </span>
                {canWaste && ticket.status !== 'PENDING' && (
                  <button
                    type="button"
                    onClick={() => setWastingId(item.id)}
                    aria-label={`Send ${item.name} to waste, table ${tableNumber}`}
                    className="inline-flex h-[30px] shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] px-2 text-sm font-semibold text-[var(--muted)]"
                  >
                    <Flame className="size-4" strokeWidth={2.4} aria-hidden />
                    Waste
                  </button>
                )}
              </div>
            )}
            {(item.voidedQuantity ?? 0) > 0 && (
              // REST-115: the big screen shows the void only, no waste or stock prompts.
              <div className="mt-1.5 flex flex-col gap-1">
                <span className="inline-flex h-6 w-fit items-center rounded-md bg-red-600 px-2 text-xs font-extrabold tracking-wide text-white">
                  VOIDED
                </span>
                <div className="flex items-start gap-3 opacity-70">
                  <span className="grid h-[30px] min-w-[34px] shrink-0 place-items-center rounded-lg bg-[var(--surface2)] px-1.5 text-[17px] font-extrabold line-through">
                    {item.voidedQuantity}×
                  </span>
                  <span className="text-[19px] leading-[30px] font-semibold text-pretty line-through">
                    <span className="sr-only">Voided: </span>
                    {item.name}
                  </span>
                </div>
                {item.voidReason && (
                  <p className="ml-[46px] text-[15px] leading-5 font-semibold text-red-700 dark:text-red-400">
                    Voided: {item.voidReason}
                  </p>
                )}
              </div>
            )}
            {(item.coveredBy ?? []).length > 0 && (
              // REST-151: a voided dish from another table was served in its place.
              <p className="mt-1.5 ml-[46px] flex items-start gap-2 rounded-lg bg-emerald-100 px-2.5 py-[7px] text-[15px] leading-5 font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <CircleCheck className="mt-0.5 size-4 shrink-0" strokeWidth={2.4} aria-hidden />
                <span>
                  {(item.coveredBy ?? [])
                    .map(
                      (cover) =>
                        `${cover.quantity}× covered by table ${cover.tableNumber}'s voided dish`,
                    )
                    .join(' · ')}
                  . Don&apos;t cook {(item.coveredBy ?? []).length > 1 ? 'those' : 'it'} again.
                </span>
              </p>
            )}
            {Boolean(item.specialInstructions) && (
              <p className="mt-1.5 ml-[46px] flex items-start gap-2 rounded-lg bg-[var(--note-bg)] px-2.5 py-[7px] text-[15px] leading-5 font-semibold text-[var(--note-fg)]">
                <CircleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2.4} aria-hidden />
                <span>
                  <span className="sr-only">Special instructions: </span>
                  {item.specialInstructions}
                </span>
              </p>
            )}
          </li>
        ))}
      </ul>
      {ticket.preparation?.heldAt && (
        <p className="px-4 pb-3 text-sm">{ticket.preparation.holdReason}</p>
      )}
      {ticket.preparation?.targetSeconds != null && (
        <p className="px-4 pb-3 text-sm">
          Target: {ticket.preparation.targetSeconds / 60} minutes from send
        </p>
      )}
      <button
        type="button"
        className="mx-3 mb-3 min-h-11 rounded-xl border border-[var(--border)] px-3 font-semibold"
        onClick={() => setControlsOpen(true)}
      >
        Preparation and history
      </button>
      {ticket.qr?.guestNotifiedAt && (
        <div
          className="kds-pop mx-3.5 mt-auto mb-2.5 flex items-center gap-2 rounded-[9px] bg-[var(--qrn-b)] px-3 py-2.5 text-base font-bold text-[var(--qrn-f)]"
          role="status"
        >
          <CheckCheck className="size-[18px]" strokeWidth={2.4} aria-hidden />
          Guest notified · {formatClock(ticket.qr.guestNotifiedAt)}
        </div>
      )}
      <div className="px-3 pb-3">
        {ticket.printStatus && (
          <p className="mb-2 text-sm font-medium">{PRINT_STATUS[ticket.printStatus]}</p>
        )}
        <ThermalPrint id={ticket.id} kind="ticket" printStatus={ticket.printStatus} />
      </div>
      {ticket.status === 'READY' && viaDispatch ? (
        <div className={`${ticket.qr?.guestNotifiedAt ? '' : 'mt-auto '}px-3 pb-3`}>
          <p className="grid min-h-14 place-items-center rounded-xl border border-dashed border-[var(--border)] px-3 text-center font-semibold text-[var(--muted)]">
            Waiting for dispatch
          </p>
        </div>
      ) : canAdvance ? (
        <div className={`${ticket.qr?.guestNotifiedAt ? '' : 'mt-auto '}px-3 pb-3`}>
          <button
            type="button"
            disabled={
              disabled ||
              isPending ||
              Boolean(ticket.preparation?.heldAt) ||
              (ticket.status === 'READY' && dispatchLoading)
            }
            onClick={advance}
            aria-label={`${lane.action}, table ${tableNumber}, ${ticket.kotNumber}`}
            className={`flex min-h-14 w-full items-center justify-center gap-2.5 rounded-xl text-lg font-bold ${ticket.status === 'PENDING' ? 'bg-[var(--primary)] text-[var(--primary-fg)]' : 'bg-[var(--s)] text-[var(--s-fg)]'}`}
          >
            {isPending ? (
              <LoaderCircle className="size-5 animate-spin" strokeWidth={2.6} aria-hidden />
            ) : ticket.status === 'READY' ? (
              <Check className="size-5" strokeWidth={2.6} aria-hidden />
            ) : (
              <ArrowRight className="size-5" strokeWidth={2.6} aria-hidden />
            )}
            {isPending ? 'Updating…' : lane.action}
          </button>
        </div>
      ) : null}
      {wasting && (
        <SendToWasteDialog
          source="STATION"
          orderId={ticket.orderId}
          itemId={wasting.orderItemId}
          kotItemId={wasting.id}
          itemName={wasting.name}
          tableLabel={tableNumber}
          max={wasting.quantity - (wasting.voidedQuantity ?? 0)}
          onClose={() => setWastingId(null)}
        />
      )}
      {controlsOpen && (
        <PreparationDialog
          ticket={ticket}
          canControl={canAdvance && !disabled}
          onClose={() => setControlsOpen(false)}
        />
      )}
    </article>
  );
}

export default memo(TicketCard);
