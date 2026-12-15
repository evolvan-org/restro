'use client';

import { cn } from 'cn';
import * as React from 'react';

/** Indian mobile numbers only: a fixed +91 block and the 10-digit national number. */
export const PHONE_DIAL_CODE = '+91';
export const PHONE_NATIONAL_DIGITS = 10;

/**
 * The 10 national digits shown in the box. Accepts `+91…` values in any spacing, and bare digits
 * from older records; a stored number with another country code is shown as its digits.
 */
export function nationalDigits(value: string): string {
  const compact = value.replace(/[\s-]/g, '');
  const digits = compact.startsWith(PHONE_DIAL_CODE)
    ? compact.slice(PHONE_DIAL_CODE.length)
    : compact.replace(/^\+/, '');
  return digits.replace(/\D/g, '').slice(0, PHONE_NATIONAL_DIGITS + 3);
}

/**
 * `+91XXXXXXXXXX` for what was typed or pasted, or '' when the box is empty. A pasted
 * `+91 98765 43210` or `098765 43210` keeps only the 10-digit number.
 */
export function toPhoneValue(typed: string): string {
  let digits = typed.replace(/\D/g, '');
  if (digits.length > PHONE_NATIONAL_DIGITS && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length > PHONE_NATIONAL_DIGITS && digits.startsWith('0'))
    digits = digits.slice(1);
  const clean = digits.slice(0, PHONE_NATIONAL_DIGITS);
  return clean ? `${PHONE_DIAL_CODE}${clean}` : '';
}

export type PhoneInputProps = Omit<
  React.ComponentProps<'input'>,
  'value' | 'onChange' | 'type' | 'defaultValue'
> & {
  /** `+91XXXXXXXXXX` (E.164), legacy national digits, or '' when blank. */
  value: string;
  onChange: (value: string) => void;
  /** Classes for the outer wrapper (layout). */
  className?: string;
  /** Classes for the number box and the +91 block, to match the surrounding form. */
  inputClassName?: string;
  countryClassName?: string;
};

/**
 * Phone field used everywhere in the app: a disabled `+91` block next to a box that takes the
 * 10-digit number. Emits `+91XXXXXXXXXX`, which the API normalizes with `normalizePhone`.
 */
export function PhoneInput({
  value,
  onChange,
  className,
  inputClassName,
  countryClassName,
  disabled,
  id,
  placeholder = '98765 43210',
  ...props
}: PhoneInputProps): React.ReactElement {
  return (
    <div className={cn('flex min-w-0 items-stretch gap-2', className)} data-slot="phone-input">
      <span
        aria-label="Country code +91"
        className={cn(
          'flex shrink-0 select-none items-center rounded-md border border-input bg-muted px-3 text-sm tabular-nums text-muted-foreground',
          disabled && 'opacity-50',
          countryClassName,
        )}
      >
        {PHONE_DIAL_CODE}
      </span>
      <input
        {...props}
        id={id}
        type="tel"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete={props.autoComplete ?? 'tel-national'}
        placeholder={placeholder}
        disabled={disabled}
        value={nationalDigits(value)}
        onChange={(event) => onChange(toPhoneValue(event.target.value))}
        className={cn(
          'h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 py-1 text-base tabular-nums shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30',
          inputClassName,
        )}
      />
    </div>
  );
}
