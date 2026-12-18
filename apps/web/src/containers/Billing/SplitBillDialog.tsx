'use client';

import { type Bill, type SplitBillRequest } from '@rms/api-contract';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useSplitBill } from '@/services/api/requests/bills';

import { customSplitRemaining, lineUnitsLeft } from './mappers';

type SplitMode = 'EQUAL' | 'CUSTOM' | 'BY_ITEM';

const MODES: ReadonlyArray<{ mode: SplitMode; label: string }> = [
  { mode: 'EQUAL', label: 'Equal' },
  { mode: 'CUSTOM', label: 'Custom amounts' },
  { mode: 'BY_ITEM', label: 'By item' },
];
const MIN_GUESTS = 2;
const MAX_GUESTS = 20;

function clampGuests(value: number): number {
  return Math.min(MAX_GUESTS, Math.max(MIN_GUESTS, Math.trunc(value) || MIN_GUESTS));
}

/**
 * Splits an open bill into guest bills (REST-132 / REST-141). The submit button stays off until
 * the split adds up exactly, so the server only receives valid splits.
 */
export default function SplitBillDialog({
  bill,
  onClose,
}: {
  bill: Bill;
  onClose: () => void;
}): ReactElement {
  const [mode, setMode] = useState<SplitMode>('EQUAL');
  const [guests, setGuests] = useState(MIN_GUESTS);
  const [amounts, setAmounts] = useState<string[]>(['', '']);
  const [units, setUnits] = useState<Record<string, number[]>>(() =>
    Object.fromEntries(bill.lines.map((line) => [line.id, [0, 0]])),
  );
  const { mutateAsync: split, isPending } = useSplitBill();

  function changeGuests(count: number): void {
    setGuests(count);
    setAmounts((previous) => Array.from({ length: count }, (_, index) => previous[index] ?? ''));
    setUnits((previous) =>
      Object.fromEntries(
        bill.lines.map((line) => [
          line.id,
          Array.from({ length: count }, (_, index) => previous[line.id]?.[index] ?? 0),
        ]),
      ),
    );
  }

  function setAmount(index: number, value: string): void {
    setAmounts((previous) => previous.map((amount, i) => (i === index ? value : amount)));
  }

  function setUnitsFor(lineId: string, guest: number, value: string): void {
    const quantity = Math.max(0, Math.trunc(Number(value)) || 0);
    setUnits((previous) => ({
      ...previous,
      [lineId]: (previous[lineId] ?? []).map((count, index) =>
        index === guest ? quantity : count,
      ),
    }));
  }

  const custom = customSplitRemaining(bill.totalAmount, amounts);
  const customValid =
    !custom.over && custom.remaining === '0.00' && amounts.every((amount) => Number(amount) > 0);
  const everyGuestHasItems = Array.from({ length: guests }, (_, guest) =>
    bill.lines.some((line) => (units[line.id]?.[guest] ?? 0) > 0),
  ).every(Boolean);
  const itemsValid =
    bill.lines.every((line) => lineUnitsLeft(line.quantity, units[line.id] ?? []) === 0) &&
    everyGuestHasItems;
  const valid = mode === 'EQUAL' || (mode === 'CUSTOM' ? customValid : itemsValid);
  const eachShare = (Number(bill.totalAmount) / guests).toFixed(2);

  async function submit(): Promise<void> {
    const input: SplitBillRequest =
      mode === 'EQUAL'
        ? { mode: 'EQUAL', guests }
        : mode === 'CUSTOM'
          ? {
              mode: 'CUSTOM',
              shares: amounts.map((amount, index) => ({ label: `Guest ${index + 1}`, amount })),
            }
          : {
              mode: 'BY_ITEM',
              shares: Array.from({ length: guests }, (_, guest) => ({
                label: `Guest ${guest + 1}`,
                items: bill.lines.flatMap((line) => {
                  const quantity = units[line.id]?.[guest] ?? 0;
                  return quantity > 0 ? [{ orderItemId: line.id, quantity }] : [];
                }),
              })),
            };
    try {
      await split({ id: bill.id, input });
      onClose();
    } catch {
      /* The request hook reports the API's reason; keep the dialog open to correct it. */
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Split bill {bill.billNumber}</DialogTitle>
          <DialogDescription>
            Total {bill.currency} {bill.totalAmount}. Each guest pays their own part afterwards.
          </DialogDescription>
        </DialogHeader>
        <div role="group" aria-label="Split method" className="flex flex-wrap gap-2">
          {MODES.map((option) => (
            <Button
              key={option.mode}
              type="button"
              variant={mode === option.mode ? 'default' : 'outline'}
              aria-pressed={mode === option.mode}
              disabled={isPending}
              onClick={() => setMode(option.mode)}
            >
              {option.label}
            </Button>
          ))}
        </div>
        <label>
          Number of guests
          <Input
            type="number"
            min={MIN_GUESTS}
            max={MAX_GUESTS}
            value={guests}
            disabled={isPending}
            onChange={(event) => changeGuests(clampGuests(Number(event.target.value)))}
          />
        </label>
        {mode === 'EQUAL' && (
          <p className="text-sm text-muted-foreground">
            About {bill.currency} {eachShare} each. Paise are shared out so the guest bills add up
            to the total exactly.
          </p>
        )}
        {mode === 'CUSTOM' && (
          <div className="space-y-3">
            {amounts.map((amount, index) => (
              <label key={index}>
                Guest {index + 1} amount
                <Input
                  inputMode="decimal"
                  value={amount}
                  disabled={isPending}
                  onChange={(event) => setAmount(index, event.target.value)}
                />
              </label>
            ))}
            <p aria-live="polite" className="text-sm font-medium">
              {custom.over ? 'Over by' : 'Left to assign'} {bill.currency} {custom.remaining}
            </p>
          </div>
        )}
        {mode === 'BY_ITEM' && (
          <div className="space-y-3">
            {bill.lines.map((line) => {
              const left = lineUnitsLeft(line.quantity, units[line.id] ?? []);
              return (
                <div key={line.id} className="space-y-1">
                  <p className="text-sm font-medium">
                    {line.name} · {line.quantity} unit{line.quantity === 1 ? '' : 's'}
                    <span className="ml-2 text-xs text-muted-foreground">
                      {left === 0 ? 'all assigned' : `${left} unassigned`}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {Array.from({ length: guests }, (_, guest) => (
                      <label key={guest} className="text-sm">
                        Guest {guest + 1}
                        <Input
                          type="number"
                          min={0}
                          max={line.quantity}
                          value={units[line.id]?.[guest] ?? 0}
                          disabled={isPending}
                          onChange={(event) => setUnitsFor(line.id, guest, event.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
            {!itemsValid && (
              <p role="status" className="text-xs text-muted-foreground">
                Assign every unit to a guest, and give each guest at least one item.
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!valid || isPending} onClick={() => void submit()}>
            {isPending ? 'Splitting…' : 'Split bill'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
