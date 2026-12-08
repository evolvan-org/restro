'use client';

import { DEFAULT_PHONE_DIAL_CODE, PHONE_COUNTRIES, type PhoneCountry } from '@rms/shared';
import { cn } from 'cn';
import { ChevronDownIcon } from 'lucide-react';
import * as React from 'react';

const DEFAULT_COUNTRY =
  PHONE_COUNTRIES.find((country) => country.dialCode === DEFAULT_PHONE_DIAL_CODE) ??
  (PHONE_COUNTRIES[0] as PhoneCountry);

/**
 * Splits a value into the picker's country and the typed national part. A value starting with a
 * listed `+code` selects that country (the current one wins a tie, e.g. US/Canada on +1); anything
 * else is national digits for the current country. Unlisted codes stay in the text as typed.
 */
function parse(value: string, current: PhoneCountry): { country: PhoneCountry; national: string } {
  const trimmed = value.trimStart();
  if (!trimmed.startsWith('+')) return { country: current, national: value };
  const digits = trimmed.replace(/\D/g, '');
  const matches = PHONE_COUNTRIES.filter((country) => digits.startsWith(country.dialCode));
  const country =
    matches.find((candidate) => candidate.iso === current.iso) ??
    matches.sort((a, b) => b.dialCode.length - a.dialCode.length)[0];
  if (!country) return { country: current, national: value };
  // Drop "+<code>" (and the separator after it) but keep how the rest was typed.
  let seen = 0;
  let index = 1;
  while (index < trimmed.length && seen < country.dialCode.length) {
    if (/\d/.test(trimmed[index] ?? '')) seen += 1;
    index += 1;
  }
  return { country, national: trimmed.slice(index).replace(/^[\s-]+/, '') };
}

function compose(country: PhoneCountry, national: string): string {
  const trimmed = national.trim();
  if (trimmed === '') return '';
  // Typing a full international number overrides the picker.
  if (trimmed.startsWith('+')) return trimmed;
  return `+${country.dialCode} ${national}`;
}

export type PhoneInputProps = Omit<
  React.ComponentProps<'input'>,
  'value' | 'onChange' | 'type' | 'defaultValue'
> & {
  /** `+<code> <number>`, an E.164 number, or legacy national digits. Empty when blank. */
  value: string;
  onChange: (value: string) => void;
  /** Classes for the outer wrapper (layout). */
  className?: string;
  /** Classes for the number box and the country button, to match the surrounding form. */
  inputClassName?: string;
  countryClassName?: string;
};

/**
 * Phone field with a country-code picker defaulting to India (+91). Emits `+91 98765 43210`-style
 * strings; the API normalizes them to E.164 with the same rules (`normalizePhone`).
 */
export function PhoneInput({
  value,
  onChange,
  className,
  inputClassName,
  countryClassName,
  disabled,
  id,
  ...props
}: PhoneInputProps): React.ReactElement {
  const [selected, setSelected] = React.useState<PhoneCountry>(DEFAULT_COUNTRY);
  const { country, national } = parse(value, selected);
  React.useEffect(() => {
    if (country.iso !== selected.iso) setSelected(country);
  }, [country, selected.iso]);

  return (
    <div className={cn('flex min-w-0 items-stretch gap-2', className)} data-slot="phone-input">
      <div
        className={cn(
          'relative flex shrink-0 items-center gap-1 rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs has-[select:focus-visible]:border-ring has-[select:focus-visible]:ring-3 has-[select:focus-visible]:ring-ring/50 has-[select:disabled]:opacity-50 dark:bg-input/30',
          countryClassName,
        )}
      >
        <span aria-hidden="true" className="tabular-nums">
          +{country.dialCode}
        </span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5 opacity-60" />
        <select
          aria-label="Country code"
          className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
          value={country.iso}
          disabled={disabled}
          onChange={(event) => {
            const next =
              PHONE_COUNTRIES.find((candidate) => candidate.iso === event.target.value) ??
              DEFAULT_COUNTRY;
            setSelected(next);
            onChange(compose(next, national.trim().startsWith('+') ? '' : national));
          }}
        >
          {PHONE_COUNTRIES.map((option) => (
            <option key={option.iso} value={option.iso}>
              {option.name} (+{option.dialCode})
            </option>
          ))}
        </select>
      </div>
      <input
        {...props}
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete={props.autoComplete ?? 'tel-national'}
        disabled={disabled}
        value={national}
        onChange={(event) => onChange(compose(country, event.target.value))}
        className={cn(
          'h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30',
          inputClassName,
        )}
      />
    </div>
  );
}
