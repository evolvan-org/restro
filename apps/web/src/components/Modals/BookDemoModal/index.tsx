'use client';

import type { ReactElement } from 'react';

import DemoRequestForm from '@/components/DemoRequestForm';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useHideModal } from '@/store/hooks/modal';

/** "Book a demo" form opened from the landing page CTAs (REST-129). */
export default function BookDemoModal(): ReactElement {
  const hideModal = useHideModal();

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) hideModal();
      }}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Book a demo</DialogTitle>
          <DialogDescription>
            Tell us about your restaurant and we&apos;ll walk you through Restro.
          </DialogDescription>
        </DialogHeader>
        <DemoRequestForm idPrefix="modal" onDone={hideModal} />
      </DialogContent>
    </Dialog>
  );
}
