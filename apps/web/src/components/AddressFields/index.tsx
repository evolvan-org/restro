import { INDIAN_STATES } from '@rms/shared';
import type { ReactElement } from 'react';

import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/searchable-select';

import { type AddressValue, gstStateMismatch, withState } from './address-value';

const STATE_OPTIONS = Object.entries(INDIAN_STATES)
  .map(([value, { name }]) => ({ value, label: name }))
  .sort((a, b) => a.label.localeCompare(b.label));

type Props = {
  /** Prefix for the field ids, so labels stay unique on the page. */
  idPrefix: string;
  value: AddressValue;
  onChange: (next: AddressValue) => void;
  errors: Partial<Record<keyof AddressValue, string>>;
  onBlur?: (field: keyof AddressValue) => void;
  /** State code of the restaurant's GSTIN, to confirm or question the chosen state. */
  gstStateCode?: string;
  disabled?: boolean;
};

export function StateMismatchWarning({ message }: { message: string }): ReactElement {
  return (
    <p
      role="status"
      className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-950 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-100"
    >
      {message}
    </p>
  );
}

/** A structured Indian postal address: two lines, state, district and PIN code. */
export default function AddressFields({
  idPrefix,
  value,
  onChange,
  errors,
  onBlur,
  gstStateCode,
  disabled = false,
}: Props): ReactElement {
  const districts = INDIAN_STATES[value.stateCode]?.districts ?? [];
  const mismatch = gstStateMismatch(gstStateCode, value.stateCode);

  return (
    <>
      <Field data-invalid={Boolean(errors.line1)}>
        <FieldLabel htmlFor={`${idPrefix}-line1`}>Address line 1</FieldLabel>
        <Input
          id={`${idPrefix}-line1`}
          className="h-11"
          maxLength={150}
          autoComplete="address-line1"
          placeholder="Shop or building number, street"
          disabled={disabled}
          value={value.line1}
          aria-invalid={Boolean(errors.line1)}
          onBlur={() => onBlur?.('line1')}
          onChange={(event) => onChange({ ...value, line1: event.target.value })}
        />
        <FieldError>{errors.line1}</FieldError>
      </Field>
      <Field data-invalid={Boolean(errors.line2)}>
        <FieldLabel htmlFor={`${idPrefix}-line2`}>
          Address line 2 <span className="font-normal text-muted-foreground">(optional)</span>
        </FieldLabel>
        <Input
          id={`${idPrefix}-line2`}
          className="h-11"
          maxLength={150}
          autoComplete="address-line2"
          placeholder="Area, landmark"
          disabled={disabled}
          value={value.line2}
          aria-invalid={Boolean(errors.line2)}
          onBlur={() => onBlur?.('line2')}
          onChange={(event) => onChange({ ...value, line2: event.target.value })}
        />
        <FieldError>{errors.line2}</FieldError>
      </Field>
      <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_132px]">
        <Field data-invalid={Boolean(errors.stateCode)}>
          <FieldLabel htmlFor={`${idPrefix}-state`}>State</FieldLabel>
          <SearchableSelect
            id={`${idPrefix}-state`}
            className="[&_.ts-control]:min-h-11"
            placeholder="Select state"
            options={STATE_OPTIONS}
            disabled={disabled}
            value={value.stateCode}
            aria-invalid={Boolean(errors.stateCode)}
            onClose={() => onBlur?.('stateCode')}
            onChange={(stateCode) => onChange(withState(value, stateCode))}
          />
          {value.stateCode && value.stateCode === gstStateCode && (
            <FieldDescription className="text-emerald-700 dark:text-emerald-400">
              From your GSTIN
            </FieldDescription>
          )}
          <FieldError>{errors.stateCode}</FieldError>
        </Field>
        <Field data-invalid={Boolean(errors.district)}>
          <FieldLabel htmlFor={`${idPrefix}-district`}>District</FieldLabel>
          <SearchableSelect
            // Remounted per state, so the list and placeholder always match it.
            key={value.stateCode}
            id={`${idPrefix}-district`}
            className="[&_.ts-control]:min-h-11"
            placeholder={value.stateCode ? 'Select district' : 'Select a state first'}
            options={districts.map((name) => ({ value: name, label: name }))}
            disabled={disabled || !value.stateCode}
            value={value.district}
            aria-invalid={Boolean(errors.district)}
            onClose={() => onBlur?.('district')}
            onChange={(district) => onChange({ ...value, district })}
          />
          <FieldError>{errors.district}</FieldError>
        </Field>
        <Field data-invalid={Boolean(errors.pincode)}>
          <FieldLabel htmlFor={`${idPrefix}-pincode`}>PIN code</FieldLabel>
          <Input
            id={`${idPrefix}-pincode`}
            className="h-11 tabular-nums"
            inputMode="numeric"
            maxLength={6}
            autoComplete="postal-code"
            disabled={disabled}
            value={value.pincode}
            aria-invalid={Boolean(errors.pincode)}
            onBlur={() => onBlur?.('pincode')}
            onChange={(event) =>
              onChange({ ...value, pincode: event.target.value.replace(/\D/g, '') })
            }
          />
          <FieldError>{errors.pincode}</FieldError>
        </Field>
      </div>
      {mismatch && <StateMismatchWarning message={mismatch} />}
    </>
  );
}
