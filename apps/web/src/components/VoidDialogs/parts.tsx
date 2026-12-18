'use client';

import type { VoidReason } from '@rms/api-contract';
import { cn } from 'cn';
import { Check, Info, Trash2 } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import useMediaQuery from '@/hooks/useMediaQuery';

/** Tablet: centred 640 px dialog. Phone: bottom sheet with a grab handle (REST-115 design). */
export function VoidSurface({
  title,
  subtitle,
  onClose,
  busy,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  busy: boolean;
  children: ReactNode;
  footer: ReactNode;
}): ReactElement {
  const isPhone = useMediaQuery('(max-width: 767px)');
  const close = (open: boolean): void => {
    if (!open && !busy) onClose();
  };
  if (isPhone) {
    return (
      <Sheet open onOpenChange={close}>
        <SheetContent
          side="bottom"
          showCloseButton={!busy}
          className="max-h-[92dvh] gap-3.5 overflow-y-auto rounded-t-2xl px-4 pt-3 pb-5"
        >
          <div className="flex justify-center" aria-hidden>
            <div className="h-1 w-10 rounded-full bg-neutral-300 dark:bg-neutral-600" />
          </div>
          <SheetTitle className="pr-10 text-lg font-bold">{title}</SheetTitle>
          {subtitle && <p className="-mt-2 text-xs text-muted-foreground">{subtitle}</p>}
          {children}
          <div className="flex flex-col-reverse gap-2">{footer}</div>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent showCloseButton={!busy} className="gap-0 overflow-hidden p-0 sm:max-w-[640px]">
        <div className="border-b py-3 pr-14 pl-6">
          <DialogTitle className="text-xl font-bold leading-snug">{title}</DialogTitle>
          {subtitle && <p className="text-[13px] text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex max-h-[70dvh] flex-col gap-5 overflow-y-auto px-6 py-5">
          {children}
        </div>
        <div className="flex justify-end gap-3 border-t px-6 py-4">{footer}</div>
      </DialogContent>
    </Dialog>
  );
}

export function InfoBanner({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warning';
  children: ReactNode;
}): ReactElement {
  return (
    <div
      role="status"
      className={cn(
        'flex items-start gap-2.5 rounded-[10px] border px-3.5 py-3 text-sm font-medium',
        tone === 'info'
          ? 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200'
          : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
      )}
    >
      <Info className="mt-0.5 size-[18px] shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

/** Reason chips (one required) and a details field; "Other" needs text. */
export function ReasonPicker({
  reasons,
  reasonId,
  note,
  onReason,
  onNote,
  disabled,
  error,
}: {
  reasons: readonly VoidReason[];
  reasonId: string | null;
  note: string;
  onReason: (id: string) => void;
  onNote: (note: string) => void;
  disabled: boolean;
  error?: string | null;
}): ReactElement {
  const selected = reasons.find((reason) => reason.id === reasonId);
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold">
        Reason <span className="text-red-700">*</span>
        <ContextualHelp topic="Void reason" besideLabel>
          {'The reason is recorded with the void. Choosing Other requires details.'}
        </ContextualHelp>
      </legend>
      <div className="flex flex-wrap gap-2">
        {reasons.map((reason) => {
          const pressed = reason.id === reasonId;
          return (
            <button
              key={reason.id}
              type="button"
              aria-pressed={pressed}
              onClick={() => onReason(reason.id)}
              className={cn(
                'inline-flex h-11 items-center gap-1.5 rounded-full border px-4 text-[15px] font-medium whitespace-nowrap',
                pressed
                  ? 'border-neutral-900 bg-neutral-900 text-neutral-50 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900'
                  : 'border-neutral-300 bg-background hover:bg-muted dark:border-neutral-700',
              )}
            >
              {pressed && <Check className="size-3.5" strokeWidth={2.5} aria-hidden />}
              {reason.name}
            </button>
          );
        })}
      </div>
      <Input
        aria-label="Reason details"
        className="h-11 text-[15px]"
        maxLength={255}
        placeholder={
          selected?.requiresNote ? 'Add details (required for Other)' : 'Add details (optional)'
        }
        value={note}
        onChange={(event) => onNote(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function DestructiveButton({
  children,
  disabled,
  onClick,
  className,
}: {
  children: ReactNode;
  disabled: boolean;
  onClick: () => void;
  className?: string;
}): ReactElement {
  return (
    <Button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-12 gap-2 bg-red-600 px-4 text-[15px] text-white hover:bg-red-700 focus-visible:ring-red-600/40',
        className,
      )}
    >
      <Trash2 className="size-4" aria-hidden />
      {children}
    </Button>
  );
}

/** Whether a picked reason is complete enough to submit. */
export function reasonProblem(
  reasons: readonly VoidReason[],
  reasonId: string | null,
  note: string,
): string | null {
  const reason = reasons.find((entry) => entry.id === reasonId);
  if (!reason) return 'Pick a reason';
  if (reason.requiresNote && !note.trim()) return 'Add a few words for "Other"';
  return null;
}
