import { Button } from '@rms/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@rms/ui/dialog';
import { Field, FieldDescription, FieldLabel } from '@rms/ui/field';
import { Textarea } from '@rms/ui/textarea';
import type { ComponentProps, FormEventHandler, ReactElement, ReactNode } from 'react';

import { Notice } from '@/components/Notice';

/** Shared frame of the three plan overrides: what changes, a required reason, then confirm. */
export function OverrideDialog({
  title,
  restaurantName,
  confirmLabel,
  canConfirm,
  pending,
  error,
  reasonField,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  restaurantName: string;
  confirmLabel: string;
  canConfirm: boolean;
  pending: boolean;
  error: string | null;
  /** `register('reason')` from the dialog's form. */
  reasonField: ComponentProps<'textarea'>;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onClose: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[88dvh] gap-0 overflow-hidden bg-background p-0 sm:max-w-[480px]"
      >
        <form noValidate onSubmit={onSubmit} className="flex max-h-[88dvh] min-h-0 flex-col">
          <DialogHeader className="gap-1.5 px-5.5 pt-5 pb-3">
            <DialogTitle className="text-[19px] font-bold">{title}</DialogTitle>
            <DialogDescription>{restaurantName}</DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5.5 pt-1 pb-4">
            {children}
            <Field className="gap-1.5">
              <FieldLabel htmlFor="override-reason">Reason</FieldLabel>
              <FieldDescription id="override-reason-help" className="text-xs">
                Required, at least 3 characters. Saved to the audit trail.
              </FieldDescription>
              <Textarea
                id="override-reason"
                aria-describedby="override-reason-help"
                aria-required="true"
                maxLength={500}
                placeholder="e.g. Demo for chain owner"
                className="bg-card"
                {...reasonField}
              />
            </Field>
            {error && <Notice tone="error">{error}</Notice>}
          </div>
          <DialogFooter className="border-t px-5.5 pt-3.5 pb-4.5">
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canConfirm || pending}>
              {pending ? 'Saving…' : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Current package   Gold · Monthly" */
export function CurrentValue({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="flex justify-between gap-3 rounded-lg border bg-card px-3.5 py-2.5 text-[13.5px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

export const UNCONFIRMED_CHANGE =
  "The server didn't confirm the change. Check the audit trail before you try again.";
