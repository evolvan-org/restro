'use client';

import { cn } from 'cn';
import { type ReactElement } from 'react';

import { TomSelect } from './tom-select';

export type SearchableSelectOption = { value: string; label: string };

export type SearchableSelectProps = {
  value: string;
  onChange: (value: string) => void;
  options: readonly SearchableSelectOption[];
  placeholder?: string;
  id?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  disabled?: boolean;
  className?: string;
  autoOpen?: boolean;
  onClose?: () => void;
};

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  className,
  ...props
}: SearchableSelectProps): ReactElement {
  return (
    <TomSelect
      {...props}
      className={cn('w-full', className)}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {!options.some((option) => option.value === '') && (
        <option value="" disabled hidden>
          {placeholder}
        </option>
      )}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </TomSelect>
  );
}
