'use client';

import type { Bill } from '@rms/api-contract';
import { formatRupees } from '@rms/shared';
import { Minus, Plus } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InfoBanner, VoidSurface } from '@/components/VoidDialogs/parts';

type Line = Bill['lines'][number];

/**
 * Marks billed units of one line complimentary (REST-133). Giving more units free needs a
 * manager's approval unless the user holds bill:approve-discount; reducing a comp does not.
 */
export default function CompLineDialog({
  line,
  canApprove,
  pending,
  onCancel,
  onSubmit,
}: {
  line: Line;
  canApprove: boolean;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (input: { quantity: number; reason: string }) => void;
}): ReactElement {
  const [quantity, setQuantity] = useState(Math.max(line.compedQuantity, 1));
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const reasonError = touched && !reason.trim() ? 'Reason is required' : null;
  const increase = quantity > line.compedQuantity;
  const free = Number(line.unitPrice) * quantity;

  function submit(): void {
    setTouched(true);
    if (!reason.trim() || quantity === line.compedQuantity) return;
    onSubmit({ quantity, reason: reason.trim() });
  }

  return (
    <VoidSurface
      title={`Comp ${line.name}`}
      subtitle={`${line.quantity} billed · ${line.compedQuantity} free now`}
      onClose={onCancel}
      busy={pending}
      footer={
        <>
          <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={pending || quantity === line.compedQuantity}
            onClick={submit}
          >
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          aria-label="One fewer free"
          disabled={quantity <= 0 || pending}
          onClick={() => setQuantity((value) => Math.max(0, value - 1))}
        >
          <Minus className="size-4" aria-hidden />
        </Button>
        <span className="min-w-8 text-center text-xl font-bold tabular-nums">{quantity}</span>
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          aria-label="One more free"
          disabled={quantity >= line.quantity || pending}
          onClick={() => setQuantity((value) => Math.min(line.quantity, value + 1))}
        >
          <Plus className="size-4" aria-hidden />
        </Button>
        <span className="text-sm text-muted-foreground">
          {quantity === 0 ? 'Nothing free' : `${formatRupees(free)} of items free`}
        </span>
      </div>
      <Field data-invalid={Boolean(reasonError)}>
        <FieldLabel htmlFor="comp-reason">Reason</FieldLabel>
        <Input
          id="comp-reason"
          value={reason}
          maxLength={255}
          placeholder="e.g. Birthday dessert"
          disabled={pending}
          aria-invalid={Boolean(reasonError)}
          onChange={(event) => setReason(event.target.value)}
        />
        <FieldError>{reasonError}</FieldError>
      </Field>
      {increase && !canApprove && (
        <InfoBanner>A manager approves this with their email and approval PIN.</InfoBanner>
      )}
    </VoidSurface>
  );
}
