'use client';

import { allowedVoidActions, type ItemVoid, type ResolveVoidAction } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { Camera, Check, ChevronRight, RotateCcw, ShoppingBag, Utensils } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, useState } from 'react';
import { toast } from 'sonner';

import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import ServeTargetPicker, { NOT_LISTED } from '@/components/VoidDialogs/ServeTargetPicker';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRoleLabel } from '@/lib/utils';
import { useItemVoid, usePendingVoids, useResolveVoid } from '@/services/api/requests/voids';

const UNIT_LABEL: Record<string, string> = { G: 'g', ML: 'ml', UNIT: 'unit' };
const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** "+200 g Paneer · +50 ml Cream". */
export function stockLine(entry: ItemVoid): string {
  return (entry.stock ?? [])
    .map((line) => `+${Number(line.quantity)} ${UNIT_LABEL[line.baseUnit ?? 'UNIT']} ${line.name}`)
    .join(' · ');
}

function ago(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (seconds < 60) return `${seconds} seconds ago`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

const OUTCOME: Record<ItemVoid['resolutionStatus'], string> = {
  NOT_REQUIRED: 'No action needed',
  PENDING_RESOLUTION: 'Waiting',
  LOGGED_AS_WASTE: 'Logged as waste',
  SERVED_ELSEWHERE: 'Served to another table',
  RETURNED_TO_STOCK: 'Put stock back',
  GIVEN_TO_GUEST: 'Given to guest',
};

const CONFIRMED: Record<ResolveVoidAction, string> = {
  SERVED_ELSEWHERE: 'Marked as served elsewhere',
  RETURN_TO_STOCK: 'Stock put back',
  GIVEN_TO_GUEST: 'Marked as given to guest',
};

function GuestPaysChip(): ReactElement {
  return (
    <span className="inline-flex h-6 items-center rounded-full border border-amber-200 bg-amber-100 px-2 text-xs font-medium text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
      Guest still pays
    </span>
  );
}

function VoidedChip(): ReactElement {
  return (
    <span className="inline-flex h-6 items-center rounded-full border border-red-200 bg-red-100 px-2 text-xs font-medium text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
      Voided
    </span>
  );
}

/** Station phone list of voids still waiting for an answer (behind the sheet, and on its own). */
function PendingList({ activeId }: { activeId?: string }): ReactElement {
  const pending = usePendingVoids(undefined);
  const rows = pending.data ?? [];
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-3 p-4">
      <PageHeader
        title={
          <>
            Voided dishes{' '}
            <ContextualHelp topic="Resolving voided dishes" besideLabel>
              {
                'Log cooked food as waste if discarded, or choose another table if it was served there. Stock can go back only if the dish was not cooked yet, or for an unopened bar item. If the guest still paid, you can mark it as given to them.'
              }
            </ContextualHelp>
          </>
        }
        back={{ label: 'Back to waste', href: '/waste' }}
      />
      {pending.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {!pending.isLoading && rows.length === 0 && (
        <p className="rounded-[10px] border p-4 text-sm text-muted-foreground">
          Nothing to resolve. Every voided dish has an answer.
        </p>
      )}
      {rows.map((entry) => (
        <Link
          key={entry.id}
          href={`/waste/voids/${entry.id}`}
          aria-current={entry.id === activeId ? 'page' : undefined}
          className="flex h-16 items-center gap-3 rounded-[10px] border px-3.5"
        >
          <span className="text-lg font-bold">{entry.tableNumber}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              {entry.quantity} × {entry.itemName}
            </span>
            <span className="block text-xs text-muted-foreground">
              {entry.kotNumber} · {time(entry.voidedAt)}
            </span>
          </span>
          <VoidedChip />
        </Link>
      ))}
    </div>
  );
}

export function VoidInbox(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.WASTE_LOG]);
  if (!allowed) return null;
  return <PendingList />;
}

/** The phone-only resolution sheet for one void (REST-115 Flow C). */
export default function VoidResolution({ id }: { id: string }): ReactElement | null {
  const allowed = usePermissionGuard([Permission.WASTE_LOG]);
  const router = useRouter();
  const entry = useItemVoid(allowed ? id : null);
  const resolve = useResolveVoid();
  const [choice, setChoice] = useState<'served' | 'putback' | 'given' | null>(null);
  const [note, setNote] = useState('');
  const [servedTo, setServedTo] = useState<string | null>(null);
  const [lostRace, setLostRace] = useState(false);
  if (!allowed) return null;

  const close = (): void => router.push('/waste/voids');
  const data = entry.data;

  async function confirm(action: ResolveVoidAction): Promise<void> {
    try {
      const linked = action === 'SERVED_ELSEWHERE' && servedTo !== NOT_LISTED ? servedTo : null;
      await resolve.mutateAsync({
        id,
        action,
        ...(note.trim() && { note: note.trim() }),
        ...(linked && { servedToKotItemId: linked }),
      });
      toast.success(CONFIRMED[action]);
      close();
    } catch (error) {
      // 409: usually a teammate resolved it first (the refetched void shows who and what), or the
      // outcome no longer fits this void.
      if ((error as { response?: { status?: number } }).response?.status === 409) setLostRace(true);
      toast.error(getApiErrorMessage(error, 'Could not save. Try again.'));
    }
  }

  // REST-151: what fits depends on the station and how far the dish got.
  const allowedActions = data ? allowedVoidActions(data) : [];
  const cooked = data?.kotStatusAtVoid === 'READY' || data?.kotStatusAtVoid === 'COMPLETED';

  const resolvedByOther =
    data &&
    data.resolutionStatus !== 'PENDING_RESOLUTION' &&
    data.resolutionStatus !== 'NOT_REQUIRED';

  return (
    <>
      <PendingList activeId={id} />
      <Sheet open onOpenChange={(open) => !open && close()}>
        <SheetContent
          side="bottom"
          className="mx-auto max-h-[92dvh] max-w-md gap-3 overflow-y-auto rounded-t-2xl px-4 pt-3 pb-5"
        >
          <div className="flex justify-center" aria-hidden>
            <div className="h-1 w-10 rounded-full bg-neutral-300 dark:bg-neutral-600" />
          </div>
          {entry.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
          {entry.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getApiErrorMessage(entry.error, 'Could not load this void.')}
            </p>
          )}
          {data && (
            <>
              <div className="flex items-center gap-2">
                <VoidedChip />
                {data.chargedToGuest && <GuestPaysChip />}
                <span className="text-xs text-muted-foreground">
                  {data.tableNumber} · {data.kotNumber}
                </span>
              </div>
              <SheetTitle className="text-lg font-semibold">
                {data.quantity} × {data.itemName} was voided
              </SheetTitle>

              {resolvedByOther ? (
                <Resolved entry={data} lostRace={lostRace} onDone={close} />
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    {data.reason} · {data.voidedBy.name}
                    {data.voidedBy.role ? ` (${formatRoleLabel(data.voidedBy.role)})` : ''} ·{' '}
                    {time(data.voidedAt)}.{' '}
                    {cooked ? 'It was already cooked.' : 'It was already being prepared.'}
                    {data.chargedToGuest && ' The guest still pays for it.'}
                  </p>
                  <div className="flex flex-col gap-2.5">
                    <Option
                      icon={<Camera className="size-5" aria-hidden />}
                      title="Log as waste (take photo)"
                      body="Opens the camera with dish, quantity and KOT filled in"
                      onClick={() => router.push(`/waste/new?void=${data.id}`)}
                    />
                    {allowedActions.includes('SERVED_ELSEWHERE') && (
                      <Option
                        icon={<Utensils className="size-5" aria-hidden />}
                        title="Served to another table"
                        body="Pick the table's ticket so the dish is counted once"
                        selected={choice === 'served'}
                        onClick={() => setChoice('served')}
                      >
                        <ServeTargetPicker
                          voidId={data.id}
                          value={servedTo}
                          onChange={setServedTo}
                          note={note}
                          onNote={setNote}
                          disabled={resolve.isPending}
                        />
                        <p className="text-[13px] text-muted-foreground">
                          {servedTo && servedTo !== NOT_LISTED
                            ? "This dish's stock goes back; that table's ticket uses it."
                            : 'Stock stays deducted — no stock change.'}
                        </p>
                        <ConfirmButton
                          busy={resolve.isPending}
                          disabled={!servedTo}
                          onClick={() => void confirm('SERVED_ELSEWHERE')}
                        >
                          Confirm · Served to another table
                        </ConfirmButton>
                      </Option>
                    )}
                    {allowedActions.includes('GIVEN_TO_GUEST') && (
                      <Option
                        icon={<ShoppingBag className="size-5" aria-hidden />}
                        title="Given to guest"
                        body="The guest paid and took it, e.g. packed to go"
                        selected={choice === 'given'}
                        onClick={() => setChoice('given')}
                      >
                        <p className="text-[13px] text-muted-foreground">
                          Sale stands, stock stays deducted — no stock change.
                        </p>
                        <ConfirmButton
                          busy={resolve.isPending}
                          onClick={() => void confirm('GIVEN_TO_GUEST')}
                        >
                          Confirm · Given to guest
                        </ConfirmButton>
                      </Option>
                    )}
                    {allowedActions.includes('RETURN_TO_STOCK') && (
                      <Option
                        icon={<RotateCcw className="size-5" aria-hidden />}
                        title={cooked ? 'Unopened, put stock back' : 'Not cooked, put stock back'}
                        body={
                          cooked
                            ? 'Sealed bottle or can goes back to stock'
                            : 'Returns ingredients to stock'
                        }
                        selected={choice === 'putback'}
                        onClick={() => setChoice('putback')}
                      >
                        <div className="rounded-lg bg-muted/60 p-3">
                          <p className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                            Returning to stock
                          </p>
                          {(data.stock ?? []).length === 0 ? (
                            <p className="text-sm text-muted-foreground">
                              No stock was deducted for this dish.
                            </p>
                          ) : (
                            <ul className="flex flex-col gap-1 text-sm">
                              {(data.stock ?? []).map((line) => (
                                <li key={line.stockItemId} className="flex justify-between">
                                  <span>{line.name}</span>
                                  <span className="font-medium tabular-nums">
                                    +{Number(line.quantity)} {UNIT_LABEL[line.baseUnit ?? 'UNIT']}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <p className="text-[13px] text-muted-foreground">
                          From the recipe for {data.quantity} × {data.itemName}. Recorded as
                          SALE_REVERSAL.
                        </p>
                        <ConfirmButton
                          busy={resolve.isPending}
                          onClick={() => void confirm('RETURN_TO_STOCK')}
                        >
                          Confirm · Put stock back
                        </ConfirmButton>
                      </Option>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function Option({
  icon,
  title,
  body,
  selected = false,
  onClick,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  selected?: boolean;
  onClick: () => void;
  children?: ReactNode;
}): ReactElement {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-[10px]',
        selected
          ? 'border-2 border-neutral-900 bg-neutral-50 px-[15px] py-[13px] dark:border-neutral-100 dark:bg-neutral-900'
          : 'border border-neutral-300 px-4 py-3.5 dark:border-neutral-700',
      )}
    >
      <button
        type="button"
        aria-expanded={children ? selected : undefined}
        onClick={onClick}
        className="flex min-h-14 w-full items-center gap-3 text-left"
      >
        <span
          className={cn(
            'grid size-10 shrink-0 place-items-center rounded-lg',
            selected
              ? 'bg-neutral-900 text-neutral-50 dark:bg-neutral-100 dark:text-neutral-900'
              : 'bg-muted',
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{title}</span>
          <span className="block text-[13px] text-muted-foreground">{body}</span>
        </span>
        {!selected && <ChevronRight className="size-4 text-muted-foreground" aria-hidden />}
      </button>
      {selected && children && <div className="flex flex-col gap-2.5">{children}</div>}
    </div>
  );
}

function ConfirmButton({
  busy,
  disabled,
  onClick,
  children,
}: {
  busy: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Button
      type="button"
      className="h-12 w-full gap-2 text-[15px]"
      disabled={busy || disabled}
      onClick={onClick}
    >
      <Check className="size-4" aria-hidden />
      {busy ? 'Saving…' : children}
    </Button>
  );
}

/** Someone else answered first (or it was answered before this phone opened it). */
function Resolved({
  entry,
  lostRace,
  onDone,
}: {
  entry: ItemVoid;
  lostRace: boolean;
  onDone: () => void;
}): ReactElement {
  const who = entry.resolvedBy?.name ?? 'A teammate';
  const summary =
    entry.resolutionStatus === 'RETURNED_TO_STOCK' && stockLine(entry)
      ? `${stockLine(entry)} returned`
      : entry.resolutionStatus === 'SERVED_ELSEWHERE'
        ? entry.servedTo
          ? `Served to table ${entry.servedTo.tableNumber} · ${entry.servedTo.kotNumber}, stock put back`
          : (entry.resolutionNote ?? 'Sale stays, stock stays deducted')
        : entry.resolutionStatus === 'LOGGED_AS_WASTE'
          ? 'Moved from sales to waste'
          : entry.resolutionStatus === 'GIVEN_TO_GUEST'
            ? (entry.resolutionNote ?? 'Sale stands, stock stays deducted')
            : null;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-base font-semibold">{who} got there first</p>
        {lostRace && (
          <p className="text-sm text-muted-foreground">
            Your choice was not applied. No stock was changed.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1.5 rounded-[10px] border p-3.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 items-center rounded-full border border-green-200 bg-green-100 px-2 text-xs font-medium text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-300">
            Already resolved
          </span>
          {entry.resolvedAt && (
            <span className="text-xs text-muted-foreground">{ago(entry.resolvedAt)}</span>
          )}
        </div>
        <p className="text-[15px] font-semibold">{OUTCOME[entry.resolutionStatus]}</p>
        {summary && <p className="text-sm text-muted-foreground">{summary}</p>}
        <p className="text-xs text-muted-foreground">Resolved by {who}</p>
      </div>
      <Button type="button" className="h-12 w-full text-[15px]" onClick={onDone}>
        Done
      </Button>
      {entry.wasteEntryId && (
        <Link
          href={`/waste/entries/${entry.wasteEntryId}`}
          className="text-center text-sm underline"
        >
          View log entry
        </Link>
      )}
    </div>
  );
}
