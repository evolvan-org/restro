'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { CancelReservationRequest, Reservation } from '@rms/api-contract';
import { type ReactElement, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { useCancelReservation } from '@/services/api/requests/reservations';
import { useHideModal } from '@/store/hooks/modal';

import {
  CANCELLATION_REASONS,
  getCancellationFormSchema,
  getCancellationFormSettings,
  toCancellationFormDefaults,
} from './mapper';

export type ReservationCancelModalProps = { reservation: Reservation };

const FORM_ID = 'reservation-cancel-form';
const OTHER_REASON = 'Other';

export default function ReservationCancelModal({
  reservation,
}: ReservationCancelModalProps): ReactElement {
  const { mutateAsync: cancelReservation, isPending, isSuccess, data } = useCancelReservation();
  const hideModal = useHideModal();
  const form = useForm<CancelReservationRequest>({
    resolver: zodResolver(getCancellationFormSchema()),
    defaultValues: toCancellationFormDefaults(),
  });
  const { errors } = form.formState;
  const settings = getCancellationFormSettings(reservation);
  const [preset, setPreset] = useState<string>(CANCELLATION_REASONS[0]);
  const other = preset === OTHER_REASON;

  useEffect(() => {
    if (isSuccess && data) {
      toast.success(`Reservation cancelled for ${data.guest.guestName}.`);
      hideModal();
    }
  }, [isSuccess, data, hideModal]);

  const onSubmit = form.handleSubmit(async (input) => {
    try {
      await cancelReservation({
        id: reservation.id,
        input: other ? input : { reason: preset },
      });
    } catch {
      // The mutation hook reports the failure through useShowApiError; retain the reason for retry.
    }
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) hideModal();
      }}
    >
      <DialogContent showCloseButton={!isPending}>
        <DialogHeader>
          <DialogTitle>{settings.title}</DialogTitle>
          <DialogDescription>{settings.description}</DialogDescription>
        </DialogHeader>

        <form id={FORM_ID} onSubmit={onSubmit} noValidate className="space-y-4">
          <fieldset className="flex flex-col gap-2" disabled={isPending}>
            <legend className="mb-2 text-sm font-medium">{settings.reasonLabel}</legend>
            {[...CANCELLATION_REASONS, OTHER_REASON].map((option) => (
              <label
                key={option}
                className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
              >
                <input
                  type="radio"
                  name="reservation-cancel-preset"
                  className="size-4 accent-primary"
                  checked={preset === option}
                  onChange={() => setPreset(option)}
                />
                {option}
              </label>
            ))}
          </fieldset>
          {other && (
            <Field data-invalid={Boolean(errors.reason)}>
              <FieldLabel htmlFor="reservation-cancel-reason">Other reason</FieldLabel>
              <Textarea
                id="reservation-cancel-reason"
                rows={3}
                maxLength={255}
                disabled={isPending}
                aria-invalid={Boolean(errors.reason)}
                {...form.register('reason')}
              />
              <FieldDescription>{settings.reasonHint}</FieldDescription>
              <FieldError>{errors.reason?.message}</FieldError>
            </Field>
          )}
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={isPending} onClick={hideModal}>
            {settings.keepLabel}
          </Button>
          <Button type="submit" form={FORM_ID} variant="destructive" disabled={isPending}>
            {isPending ? settings.pendingLabel : settings.submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
