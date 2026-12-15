import { cn } from 'cn';
import { Check, Lock, Minus } from 'lucide-react';
import type { ReactElement } from 'react';

import { ContextualHelp } from '@/components/ui/contextual-help';

import type { CellLock } from './roles-model';

type Props = {
  checked: boolean;
  /** Differs from the saved state (unsaved edit). */
  changed: boolean;
  lock: CellLock;
  /** Shown on hover/focus when the cell is locked. */
  lockMessage: string;
  label: string;
  onToggle: () => void;
};

/** One role × permission cell: a checkbox, a read-only glyph, or a locked marker with a tooltip. */
export default function PermissionCell({
  checked,
  changed,
  lock,
  lockMessage,
  label,
  onToggle,
}: Props): ReactElement {
  if (lock === 'readonly') {
    return checked ? (
      <Check className="mx-auto size-4 text-foreground" aria-label={`${label}: granted`} />
    ) : (
      <Minus
        className="mx-auto size-4 text-muted-foreground"
        aria-label={`${label}: not granted`}
      />
    );
  }

  if (lock) {
    return (
      <span className="flex justify-center">
        <ContextualHelp topic={`${label} (locked)`} icon={<Lock className="size-3" />}>
          {lockMessage}
        </ContextualHelp>
      </span>
    );
  }

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={cn(
        'mx-auto flex size-5 items-center justify-center rounded border outline-none focus-visible:ring-2 focus-visible:ring-ring',
        checked ? 'border-foreground bg-foreground text-background' : 'border-border bg-background',
        changed && 'ring-2 ring-orange-500 ring-offset-1',
      )}
    >
      {checked && <Check className="size-3.5" strokeWidth={3} />}
    </button>
  );
}
