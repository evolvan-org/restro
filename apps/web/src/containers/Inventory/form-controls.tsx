'use client';

import { type ComponentProps, type ReactElement, type ReactNode, useEffect, useId } from 'react';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import type { ZodType } from 'zod';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';
import useMediaQuery from '@/hooks/useMediaQuery';
import useMobileLayout from '@/hooks/useMobileLayout';

type Labelled = { label: string; error?: string; helpText?: string };
export type Choice = { label: string; value: string };

export function InventoryInput({
  label,
  error,
  helpText,
  ...props
}: Labelled & ComponentProps<typeof Input>): ReactElement {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id} help={helpText ? { topic: label, text: helpText } : undefined}>
        {label}
      </FieldLabel>
      <Input
        {...props}
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}

export function InventoryPhoneInput({
  label,
  error,
  ...props
}: Labelled & ComponentProps<typeof PhoneInput>): ReactElement {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <PhoneInput
        {...props}
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}

export function InventorySelect({
  label,
  error,
  helpText,
  options,
  placeholder,
  size,
  autoOpen,
  onClose,
  ...props
}: Labelled & ComponentProps<typeof TomSelect> & { options: readonly Choice[] }): ReactElement {
  const id = useId();
  // Phones and tablets use the native picker (a bottom sheet on iOS and Android); the anchored
  // Tom Select popover is clipped and awkward to hit with a thumb.
  const touch = useMobileLayout();
  return (
    <Field>
      <FieldLabel htmlFor={id} help={helpText ? { topic: label, text: helpText } : undefined}>
        {label}
      </FieldLabel>
      {touch ? (
        <select
          {...props}
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
        >
          {options.map(({ label: option, value }) => (
            <option key={value} value={value}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <TomSelect
          {...props}
          {...{ placeholder, size, autoOpen, onClose }}
          className="w-full"
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
        >
          {options.map(({ label: option, value }) => (
            <TomSelectOption key={value} value={value}>
              {option}
            </TomSelectOption>
          ))}
        </TomSelect>
      )}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}

export function InventoryDialog({
  title,
  description,
  children,
  onClose,
  isPending,
  isSuccess,
  wide,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  isPending?: boolean;
  isSuccess?: boolean;
  /** Widens the desktop dialog for table content. */
  wide?: boolean;
}): ReactElement {
  useEffect(() => {
    if (isSuccess) onClose();
  }, [isSuccess, onClose]);
  const phone = useMediaQuery('(max-width: 639px)');

  if (phone) {
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open && !isPending) onClose();
        }}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="max-h-[92dvh] gap-0 overflow-y-auto overscroll-contain rounded-t-2xl px-4 pb-4"
        >
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-muted" aria-hidden />
          <SheetHeader className="px-0">
            <SheetTitle className="text-lg">{title}</SheetTitle>
            {description ? (
              <SheetDescription>{description}</SheetDescription>
            ) : (
              <SheetDescription className="sr-only">{title}</SheetDescription>
            )}
          </SheetHeader>
          {children}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) onClose();
      }}
    >
      <DialogContent
        className={`max-h-[calc(100dvh-2rem)] overflow-y-auto ${wide ? 'sm:max-w-5xl' : 'sm:max-w-xl'}`}
      >
        <DialogHeader>
          <DialogTitle className="text-lg">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function InventorySubmit({
  pending,
  label = 'Save',
  onClose,
  disabled,
}: {
  pending: boolean;
  label?: string;
  onClose: () => void;
  disabled?: boolean;
}): ReactElement {
  return (
    <DialogFooter className="max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:flex-row max-sm:border-t max-sm:bg-popover max-sm:px-4 max-sm:pt-3 max-sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-sm:[&>button]:h-11 max-sm:[&>button]:flex-1">
      <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" disabled={pending || disabled}>
        {pending ? 'Saving…' : label}
      </Button>
    </DialogFooter>
  );
}

export function validateForm<T, TFields extends FieldValues>(
  schema: ZodType<T>,
  input: unknown,
  setError: UseFormSetError<TFields>,
): T | undefined {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  result.error.issues.forEach(({ path, message }) => {
    setError(path.length ? (path.join('.') as Path<TFields>) : 'root', { message });
  });
  return undefined;
}

export const unitLabel = {
  G: 'g',
  KG: 'kg',
  ML: 'mL',
  L: 'L',
  UNIT: 'units',
  PACK: 'packs',
  BOX: 'boxes',
  BAG: 'bags',
} as const;
export function withUnit(quantity: string, unit: keyof typeof unitLabel | null): string {
  return unit ? `${quantity} ${unitLabel[unit]}` : quantity;
}

export function localDate(timestamp: string, timeStyle: 'short' | 'medium' = 'short'): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle }).format(
    new Date(timestamp),
  );
}
