'use client';

import type { MoveTableResponse, TableMoveOption, TableMoveParty } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import axios from 'axios';
import { ArrowDown, Check, ChevronDown, CircleAlert, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import usePermissions from '@/hooks/auth/usePermissions';
import useMediaQuery from '@/hooks/useMediaQuery';
import useNow from '@/hooks/useNow';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/utils';
import {
  type TableMoveSource,
  useMoveTable,
  useTableMoveOptions,
} from '@/services/api/requests/table-moves';
import { useHideModal } from '@/store/hooks/modal';

import {
  firstName,
  groupBySection,
  initials,
  orderHref,
  partyName,
  partySummary,
  REASON_CHIPS,
  type ReasonChip,
  seatedFor,
  toReason,
  unavailableCopy,
} from './mapper';

export type ChangeTableModalProps = {
  source: TableMoveSource;
  /** From the table order screen: jump straight to the new table's order when done. */
  openOrderAfter?: boolean;
};

type Step = 'pick' | 'review' | 'done';

const PILL =
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap';
const PILL_TONES: Record<string, string> = {
  AVAILABLE: 'bg-green-100 text-green-700 dark:bg-green-400/20 dark:text-green-300',
  OCCUPIED: 'bg-secondary text-secondary-foreground',
  RESERVED: 'bg-blue-100 text-blue-700 dark:bg-blue-400/20 dark:text-blue-300',
  NEEDS_CLEANING: 'bg-red-100 text-red-700 dark:bg-red-400/20 dark:text-red-300',
};

function StatusPill({ code, children }: { code: string; children: ReactNode }): ReactElement {
  return (
    <span className={cn(PILL, PILL_TONES[code] ?? 'bg-muted text-muted-foreground')}>
      {children}
    </span>
  );
}

function CaptainChip({ name }: { name: string }): ReactElement {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span
        aria-hidden
        className="inline-grid size-[22px] place-items-center rounded-full bg-foreground text-[9px] font-bold text-background"
      >
        {initials(name)}
      </span>
      {name}
    </span>
  );
}

export default function ChangeTableModal({
  source,
  openOrderAfter = false,
}: ChangeTableModalProps): ReactElement {
  const hideModal = useHideModal();
  const router = useRouter();
  const isPhone = useMediaQuery('(max-width: 639px)');
  const { can } = usePermissions();
  const nowMs = useNow(30_000);

  const [step, setStep] = useState<Step>('pick');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [section, setSection] = useState<string>('all');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [chip, setChip] = useState<ReasonChip | null>(null);
  const [note, setNote] = useState('');
  const [taken, setTaken] = useState<{ table: string; message: string } | null>(null);
  const [result, setResult] = useState<MoveTableResponse | null>(null);

  const options = useTableMoveOptions(source, step !== 'done');
  const move = useMoveTable();
  const party = options.data?.party;
  const tables = useMemo(() => options.data?.tables ?? [], [options.data]);
  const selected = tables.find((table) => table.id === selectedId) ?? null;

  function close(): void {
    if (!move.isPending) hideModal();
  }

  async function confirm(): Promise<void> {
    if (!selected || !party) return;
    try {
      const moved = await move.mutateAsync({
        source,
        input: { toTableId: selected.id, reason: toReason(chip, note) },
      });
      if (openOrderAfter && moved.kind === 'SEATED') {
        toast.success(`Moved from ${moved.fromTable.tableNumber}`);
        hideModal();
        router.replace(orderHref(moved.toTable.id, moved.reservationId));
        return;
      }
      setResult(moved);
      setStep('done');
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 409) {
        // The table was taken (or the party changed) while choosing: nothing moved.
        setTaken({
          table: selected.tableNumber,
          message: getApiErrorMessage(error, 'That table is no longer free.'),
        });
        setSelectedId(null);
        setStep('pick');
        void options.refetch();
        return;
      }
      toast.error(getApiErrorMessage(error, 'Unable to change the table.'));
    }
  }

  const title =
    step === 'pick' ? 'Change table' : step === 'review' ? 'Review move' : 'Table changed';
  let body: ReactNode;
  if (options.isPending && !party) {
    body = <p className="py-10 text-center text-muted-foreground">Loading tables…</p>;
  } else if (options.isError || !party) {
    body = (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <p>{getApiErrorMessage(options.error, 'Unable to load tables.')}</p>
        <Button variant="outline" onClick={() => void options.refetch()}>
          Try again
        </Button>
      </div>
    );
  } else if (step === 'pick') {
    body = (
      <PickStep
        party={party}
        tables={tables}
        nowMs={nowMs}
        section={section}
        onSection={setSection}
        selectedId={selectedId}
        onSelect={(id) => {
          setSelectedId(id);
          setTaken(null);
        }}
        showUnavailable={showUnavailable}
        onToggleUnavailable={() => setShowUnavailable((value) => !value)}
        taken={taken}
        onCancel={close}
        onReview={() => setStep('review')}
      />
    );
  } else if (step === 'review' && selected) {
    body = (
      <ReviewStep
        party={party}
        destination={selected}
        chip={chip}
        onChip={(value) => setChip((current) => (current === value ? null : value))}
        note={note}
        onNote={setNote}
        pending={move.isPending}
        onBack={() => setStep('pick')}
        onConfirm={() => void confirm()}
      />
    );
  } else if (result) {
    body = (
      <DoneStep
        party={party}
        result={result}
        canOpenOrder={can(Permission.ORDER_READ)}
        onClose={hideModal}
      />
    );
  }

  if (isPhone) {
    return (
      <Sheet open onOpenChange={(open) => !open && close()}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="max-h-[92dvh] gap-3 overflow-y-auto rounded-t-2xl px-4 pt-2 pb-5"
        >
          <span
            aria-hidden
            className="mx-auto mb-1 h-[5px] w-11 rounded-full bg-muted-foreground/40"
          />
          <SheetTitle className="sr-only">{title}</SheetTitle>
          {body}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        showCloseButton={!move.isPending}
        className="max-h-[90dvh] gap-4 overflow-y-auto sm:max-w-[640px]"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {body}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------

function PartyMeta({ party, nowMs }: { party: TableMoveParty; nowMs: number }): ReactElement {
  const seated = seatedFor(party.seatedAt, nowMs);
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-lg font-semibold">Change table</h2>
      <p className="text-sm text-muted-foreground">{partySummary(party)}</p>
      <div className="flex flex-wrap items-center gap-2">
        {party.kind === 'SEATED' && seated && (
          <StatusPill code="OCCUPIED">Seated {seated}</StatusPill>
        )}
        {party.kind === 'BOOKED' && <StatusPill code="RESERVED">Booked</StatusPill>}
        {party.order && (
          <span className="text-xs text-muted-foreground">
            Order · {party.order.itemCount} {party.order.itemCount === 1 ? 'item' : 'items'}
          </span>
        )}
        {party.qrGuestCount > 0 && (
          <span className="text-xs text-muted-foreground">
            {party.qrGuestCount} guest {party.qrGuestCount === 1 ? 'phone' : 'phones'}
          </span>
        )}
      </div>
    </div>
  );
}

function TableRow({
  option,
  party,
  selected,
  onSelect,
}: {
  option: TableMoveOption;
  party: TableMoveParty;
  selected: boolean;
  onSelect: () => void;
}): ReactElement {
  const handoff = Boolean(option.captain) && option.captain?.id !== party.captain?.id;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'flex min-h-[62px] w-full items-center gap-3 rounded-[10px] border bg-card px-3.5 py-2 text-left transition-colors hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        selected && 'border-2 border-primary bg-primary/5 px-[13px] py-[7px]',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-5 shrink-0 place-items-center rounded-full border-2 border-muted-foreground bg-background',
          selected && 'border-primary',
        )}
      >
        {selected && <span className="size-2.5 rounded-full bg-primary" />}
      </span>
      <span
        className={cn(
          'grid size-[42px] shrink-0 place-items-center rounded-[9px] bg-muted text-[15px] font-bold',
          selected && 'bg-primary text-primary-foreground',
        )}
      >
        {option.tableNumber}
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <Users className="size-4" aria-hidden />
          {option.capacity} seats
        </span>
        <StatusPill code="AVAILABLE">
          {party.kind === 'BOOKED' ? 'Free then' : 'Available'}
        </StatusPill>
        {option.captain ? (
          <CaptainChip name={option.captain.name} />
        ) : (
          <span className="text-sm text-muted-foreground">
            No captain{party.captain ? ` · ${firstName(party.captain.name)} stays` : ''}
          </span>
        )}
      </span>
      {handoff && (
        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11.5px] font-bold text-amber-800 dark:bg-amber-400/20 dark:text-amber-200">
          Handoff
        </span>
      )}
    </button>
  );
}

function PickStep(props: {
  party: TableMoveParty;
  tables: TableMoveOption[];
  nowMs: number;
  section: string;
  onSection: (id: string) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  showUnavailable: boolean;
  onToggleUnavailable: () => void;
  taken: { table: string; message: string } | null;
  onCancel: () => void;
  onReview: () => void;
}): ReactElement {
  const { party, tables, section } = props;
  const sections = groupBySection(tables);
  const inSection = (option: TableMoveOption): boolean =>
    section === 'all' || option.section.id === section;
  const available = tables.filter((option) => option.available && inSection(option));
  const unavailable = tables.filter((option) => !option.available && inSection(option));
  const groups = groupBySection(available);
  const selectedStillFree = available.some((option) => option.id === props.selectedId);

  return (
    <>
      <PartyMeta party={party} nowMs={props.nowMs} />

      {props.taken && (
        <div
          role="alert"
          className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">{props.taken.table} was just taken</p>
            <p>
              {props.taken.message} Nothing moved; {partyName(party)} is still on{' '}
              {party.fromTable.tableNumber}.
            </p>
          </div>
        </div>
      )}

      {party.kind === 'BOOKED' && (
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          For booked parties availability is checked for the 90 minute window at the booking time,
          not for right now. No table status changes.
        </p>
      )}

      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Filter by section"
      >
        {[{ id: 'all', name: 'All' }, ...sections].map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={section === entry.id}
            onClick={() => props.onSection(entry.id)}
            className={cn(
              'inline-flex min-h-9 items-center rounded-full border bg-card px-3.5 text-[13px] font-medium',
              section === entry.id && 'border-foreground bg-foreground text-background',
            )}
          >
            {entry.name}
          </button>
        ))}
        {party.partySize && (
          <span className="ml-auto text-xs text-muted-foreground">
            Fits {party.partySize} or more
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2" role="radiogroup" aria-label="Destination table">
        {groups.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
            <p className="font-semibold">
              {party.partySize ? `No table fits a party of ${party.partySize}` : 'No free table'}
            </p>
            <p className="text-sm text-muted-foreground">
              {unavailable.length > 0
                ? 'Every other table is busy, booked or too small right now.'
                : 'There are no other tables in this section.'}
            </p>
            {unavailable.length > 0 && !props.showUnavailable && (
              <Button variant="outline" onClick={props.onToggleUnavailable}>
                Show all tables
              </Button>
            )}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.id} className="flex flex-col gap-2">
            <p className="mx-0.5 mt-2.5 text-[11.5px] font-bold tracking-[.07em] text-muted-foreground uppercase">
              {group.name}
            </p>
            {group.tables.map((option) => (
              <TableRow
                key={option.id}
                option={option}
                party={party}
                selected={option.id === props.selectedId}
                onSelect={() => props.onSelect(option.id)}
              />
            ))}
          </div>
        ))}
      </div>

      {unavailable.length > 0 && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={props.showUnavailable}
            onClick={props.onToggleUnavailable}
            className="flex min-h-11 items-center gap-2 text-left text-sm"
          >
            <ChevronDown
              className={cn('size-4 transition-transform', props.showUnavailable && 'rotate-180')}
              aria-hidden
            />
            <span className="font-semibold">Unavailable ({unavailable.length})</span>
            <span className="truncate text-muted-foreground">
              occupied · needs cleaning · too small · booking clash
            </span>
          </button>
          {props.showUnavailable &&
            unavailable.map((option) => {
              const copy = unavailableCopy(option, party);
              return (
                <div
                  key={option.id}
                  aria-disabled
                  className="flex min-h-[58px] items-center gap-3 rounded-[10px] border border-border/60 bg-muted/40 px-3.5 py-2 text-muted-foreground"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-[9px] bg-muted text-sm font-bold">
                    {option.tableNumber}
                  </span>
                  <span className="text-sm">{option.capacity} seats</span>
                  <StatusPill code={option.status.code}>{copy.label}</StatusPill>
                  <span className="min-w-0 truncate text-sm">{copy.detail}</span>
                </div>
              );
            })}
        </div>
      )}

      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 border-t bg-popover px-1 pt-3">
        {party.captain && (
          <span className="text-sm text-muted-foreground">
            Captain now:{' '}
            <span className="font-medium text-foreground">{firstName(party.captain.name)}</span>
          </span>
        )}
        <div className="ml-auto flex w-full gap-2 sm:w-auto">
          <Button variant="outline" className="h-11 flex-1 sm:flex-none" onClick={props.onCancel}>
            Cancel
          </Button>
          <Button
            className="h-11 flex-1 sm:flex-none"
            disabled={!selectedStillFree}
            onClick={props.onReview}
          >
            Review move
          </Button>
        </div>
      </div>
    </>
  );
}

function ReviewStep(props: {
  party: TableMoveParty;
  destination: TableMoveOption;
  chip: ReasonChip | null;
  onChip: (chip: ReasonChip) => void;
  note: string;
  onNote: (note: string) => void;
  pending: boolean;
  onBack: () => void;
  onConfirm: () => void;
}): ReactElement {
  const { party, destination } = props;
  const from = party.fromTable.tableNumber;
  const to = destination.tableNumber;
  const current = party.captain ? firstName(party.captain.name) : null;
  const next = destination.captain ? firstName(destination.captain.name) : null;
  const handoff = Boolean(destination.captain) && destination.captain?.id !== party.captain?.id;
  const items = party.order?.itemCount ?? 0;
  const used = items > 0 || party.qrGuestCount > 0;

  const impact: string[] =
    party.kind === 'BOOKED'
      ? [`The booking moves to ${to}.`, 'No table status changes now.']
      : [
          party.order && items > 0
            ? `Guests, the order (${items} ${items === 1 ? 'item' : 'items'}) and the bill move to ${to}`
            : `Guests move to ${to}. No items have been ordered yet.`,
          used
            ? `${to} becomes Occupied. ${from} becomes Needs cleaning because ${items > 0 ? 'the order has started' : 'a guest phone joined there'}.`
            : `${to} becomes Occupied. ${from} goes straight back to Available.`,
          ...(items > 0 ? [`Kitchen and bar tickets now show ${to}`] : []),
          ...(party.qrGuestCount > 0
            ? [
                `${party.qrGuestCount} guest ${party.qrGuestCount === 1 ? 'phone redirects' : 'phones redirect'} to ${to} automatically`,
              ]
            : []),
        ];
  const notify = handoff
    ? party.kind === 'SEATED'
      ? `${next} takes over${current ? ` from ${current}. Both captains get a notification.` : '. They get a notification.'}`
      : `${next} becomes the captain of this booking.`
    : current
      ? `${current} stays captain of this party. No notification is sent.`
      : null;

  return (
    <>
      <div className="flex items-baseline gap-2">
        <h2 className="text-lg font-semibold">Review move</h2>
        <span className="text-sm text-muted-foreground">Step 2 of 2</span>
      </div>

      <div className="flex flex-col items-stretch gap-1">
        <div className="rounded-xl border bg-card p-3">
          <p className="text-[11.5px] font-bold tracking-[.07em] text-muted-foreground">FROM</p>
          <p className="font-semibold">
            {from}{' '}
            <span className="font-normal text-muted-foreground">
              {party.fromTable.sectionName}
              {current ? ` · ${current}` : ''}
            </span>
          </p>
        </div>
        <ArrowDown className="mx-auto size-4 text-muted-foreground" aria-hidden />
        <div className="rounded-xl border-2 border-primary bg-primary/5 p-3">
          <p className="text-[11.5px] font-bold tracking-[.07em] text-muted-foreground">TO</p>
          <p className="font-semibold">
            {to}{' '}
            <span className="font-normal text-muted-foreground">
              {destination.section.name} ·{' '}
              {next ?? (current ? `No captain, ${current} stays` : 'No captain')}
            </span>
          </p>
        </div>
      </div>

      <ul className="flex flex-col gap-2.5">
        {impact.map((line) => (
          <li key={line} className="flex items-start gap-2.5 text-[13.5px]">
            <Check
              className="mt-0.5 size-4 shrink-0 text-green-700 dark:text-green-400"
              aria-hidden
            />
            {line}
          </li>
        ))}
      </ul>

      {notify && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
          {notify}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold">Reason (optional)</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Reason">
          {REASON_CHIPS.map((reason) => (
            <button
              key={reason}
              type="button"
              aria-pressed={props.chip === reason}
              onClick={() => props.onChip(reason)}
              className={cn(
                'inline-flex min-h-9 items-center rounded-full border bg-card px-3.5 text-[13px] font-medium',
                props.chip === reason && 'border-foreground bg-foreground text-background',
              )}
            >
              {reason}
            </button>
          ))}
        </div>
        <label htmlFor="change-table-note" className="text-sm text-muted-foreground">
          Note (up to 255 characters)
        </label>
        <Textarea
          id="change-table-note"
          rows={2}
          maxLength={255}
          value={props.note}
          disabled={props.pending}
          onChange={(event) => props.onNote(event.target.value)}
        />
      </div>

      <div className="flex justify-end gap-2 border-t pt-3">
        <Button
          variant="outline"
          className="h-11 flex-1 sm:flex-none"
          disabled={props.pending}
          onClick={props.onBack}
        >
          Back
        </Button>
        <Button
          className="h-11 flex-1 sm:flex-none"
          disabled={props.pending}
          onClick={props.onConfirm}
        >
          {props.pending ? 'Moving…' : 'Confirm move'}
        </Button>
      </div>
    </>
  );
}

function DoneStep(props: {
  party: TableMoveParty;
  result: MoveTableResponse;
  canOpenOrder: boolean;
  onClose: () => void;
}): ReactElement {
  const { party, result } = props;
  const from = result.fromTable.tableNumber;
  const to = result.toTable.tableNumber;
  const lines: string[] = [];
  if (result.kind === 'SEATED') {
    lines.push(
      `${to} is ${result.toTable.status.name}, ${from} is ${result.fromTable.status.name}`,
    );
  } else {
    lines.push(`The booking now holds ${to}`);
  }
  if (result.captainChanged && result.captain) {
    lines.push(
      result.kind === 'SEATED'
        ? `${firstName(result.captain.name)}${result.previousCaptain ? ` and ${firstName(result.previousCaptain.name)}` : ''} notified`
        : `${firstName(result.captain.name)} is now the captain`,
    );
  } else if (result.captain) {
    lines.push(`${firstName(result.captain.name)} stays captain, no notification`);
  }
  if (result.qrGuestsMoved > 0) {
    lines.push(
      `${result.qrGuestsMoved} guest ${result.qrGuestsMoved === 1 ? 'phone' : 'phones'} redirected to ${to}`,
    );
  }

  return (
    <>
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-green-100 text-green-700 dark:bg-green-400/20 dark:text-green-300">
          <Check className="size-6" aria-hidden />
        </span>
        <h2 className="text-lg font-semibold" role="status">
          {partyName(party)} party moved to {to}
        </h2>
      </div>
      <ul className="flex flex-col gap-2.5">
        {lines.map((line) => (
          <li key={line} className="flex items-start gap-2.5 text-[13.5px]">
            <Check
              className="mt-0.5 size-4 shrink-0 text-green-700 dark:text-green-400"
              aria-hidden
            />
            {line}
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2 border-t pt-3">
        <Button variant="outline" className="h-11 flex-1 sm:flex-none" onClick={props.onClose}>
          Close
        </Button>
        {result.kind === 'SEATED' && props.canOpenOrder && (
          <Link
            href={orderHref(result.toTable.id, result.reservationId)}
            onClick={props.onClose}
            className={cn(buttonVariants(), 'h-11 flex-1 sm:flex-none')}
          >
            Open {to} order
          </Link>
        )}
      </div>
    </>
  );
}
