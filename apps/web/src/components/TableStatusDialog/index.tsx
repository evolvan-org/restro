'use client';

import { type RestaurantTable, tableStatusReasonSchema } from '@rms/api-contract';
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
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { useTransitionTableStatus } from '@/services/api/requests/tables';

export type StatusChange = {
  fromName: string;
  toName: string;
  toCode: string;
};

export default function TableStatusDialog({
  table,
  change,
  onClose,
  onSuccess = onClose,
}: {
  table: RestaurantTable;
  change: StatusChange;
  onClose: () => void;
  onSuccess?: () => void;
}): ReactElement {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const transition = useTransitionTableStatus();
  const parsed = tableStatusReasonSchema.safeParse(reason);
  const validation = reason.length > 0 ? parsed.error?.issues[0]?.message : undefined;

  function confirm(): void {
    if (transition.isPending || !parsed.success) return;
    setError(undefined);
    transition.mutate(
      { id: table.id, input: { statusCode: change.toCode, reason: parsed.data } },
      {
        onSuccess,
        onError: (failure) =>
          setError(getApiErrorMessage(failure, 'Unable to change the table status.')),
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !transition.isPending) onClose();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Change Status: Table {table.tableNumber}</DialogTitle>
          <DialogDescription>
            {change.fromName} → {change.toName}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <label htmlFor="tile-status-reason" className="font-medium">
            Reason for status change
          </label>
          <Textarea
            id="tile-status-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={255}
            required
            disabled={transition.isPending}
            aria-invalid={Boolean(validation)}
            aria-describedby="tile-status-reason-count tile-status-reason-error"
          />
          <p id="tile-status-reason-count" className="text-muted-foreground">
            {reason.trim().length} / 255 characters (minimum 5)
          </p>
          <p id="tile-status-reason-error" className="text-destructive" hidden={!validation}>
            {validation}
          </p>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={transition.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!parsed.success || transition.isPending}
            onClick={confirm}
          >
            Confirm &amp; Update
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
