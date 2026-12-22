import { paiseToRupees, rupeesToPaise } from '@rms/shared';
import { Input } from '@rms/ui/input';
import { type ComponentProps, type ReactElement, useState } from 'react';

function toPaise(text: string): number {
  const digits = text.replace(/[,\s]/g, '');
  return digits ? rupeesToPaise(Number(digits)) : NaN;
}

/** Shows rupees and reports paise; NaN while the text isn't an amount. */
export function RupeeInput({
  value,
  onChange,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
  value: number;
  onChange: (paise: number) => void;
}): ReactElement {
  const [text, setText] = useState('');
  // Keep what was typed ("1499.") until the value is set from outside.
  const shown = Object.is(toPaise(text), value)
    ? text
    : Number.isNaN(value)
      ? ''
      : String(paiseToRupees(value));

  return (
    <Input
      inputMode="decimal"
      value={shown}
      onChange={(event) => {
        setText(event.target.value);
        onChange(toPaise(event.target.value));
      }}
      {...props}
    />
  );
}
