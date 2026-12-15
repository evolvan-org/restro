import { toast } from 'sonner';

import { getApiErrorMessage } from '@/lib/api-error';

/** How long a reversible change offers Undo. */
export const UNDO_TOAST_MS = 6_000;

type UndoToastOptions = {
  /** Reverses the change. Must not depend on a mounted component: the toast outlives it. */
  undo: () => Promise<unknown>;
  undoneMessage: string;
  undoFailedMessage: string;
};

/** A success toast with an Undo action, shown for about six seconds. */
export function showUndoToast(message: string, options: UndoToastOptions): void {
  toast.success(message, {
    duration: UNDO_TOAST_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        options.undo().then(
          () => toast.success(options.undoneMessage),
          (error: unknown) => toast.error(getApiErrorMessage(error, options.undoFailedMessage)),
        );
      },
    },
  });
}
