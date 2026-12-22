import { CircleAlert } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

const TONES = {
  warning: 'bg-amber-100 text-amber-900',
  error: 'bg-red-100 text-red-800',
};

/** Tinted banner. The `error` tone is announced to screen readers. */
export function Notice({
  tone = 'warning',
  children,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
}): ReactElement {
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={`flex items-start gap-2.5 rounded-lg px-3.5 py-3 text-[13.5px] leading-normal ${TONES[tone]}`}
    >
      <CircleAlert aria-hidden="true" className="mt-px size-4.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}
