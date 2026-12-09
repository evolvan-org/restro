'use client';

import { type ReactElement, useEffect } from 'react';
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
import { formatClockTime } from '@/lib/qr';
import { useMarkReservationNoShow } from '@/services/api/requests/reservations';
import { type ReservationNoShowTarget, useHideModal } from '@/store/hooks/modal';

export type ReservationNoShowModalProps = { target: ReservationNoShowTarget };

/** REST-143: confirm before a late booking is closed as a no-show and its table released. */
export default function ReservationNoShowModal({
  target,
}: ReservationNoShowModalProps): ReactElement {
  const { mutateAsync: markNoShow, isPending, isSuccess, data } = useMarkReservationNoShow();
  const hideModal = useHideModal();

  useEffect(() => {
    if (isSuccess && data) {
      toast.success(`${data.guest.guestName} marked as a no-show.`);
      hideModal();
    }
  }, [isSuccess, data, hideModal]);

  const confirm = async (): Promise<void> => {
    try {
      await markNoShow({ id: target.id });
    } catch {
      // The mutation hook reports the failure through useShowApiError; keep the dialog open.
    }
  };

  const where = target.tableNumber ? ` at table ${target.tableNumber}` : '';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) hideModal();
      }}
    >
      <DialogContent showCloseButton={!isPending}>
        <DialogHeader>
          <DialogTitle>Mark as no-show?</DialogTitle>
          <DialogDescription>
            {target.guestName} (party of {target.partySize}) was booked for{' '}
            {formatClockTime(target.reservationAt)}
            {where}. The booking is closed as a no-show and the table is freed for other guests.
            This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={isPending} onClick={hideModal}>
            Keep booking
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending}
            onClick={() => void confirm()}
          >
            {isPending ? 'Marking…' : 'Mark no-show'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
