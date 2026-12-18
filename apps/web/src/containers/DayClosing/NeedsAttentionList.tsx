import type { AttentionItem } from '@rms/api-contract';
import type { ReactElement } from 'react';

/** The attention lines as plain rows, shared by the screen card and the printed summary. */
export default function NeedsAttentionList({
  items,
}: {
  items: readonly AttentionItem[];
}): ReactElement {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.key} className="flex items-baseline justify-between gap-3">
          <span>{item.label}</span>
          <span className="font-semibold tabular-nums">{item.count}</span>
        </li>
      ))}
    </ul>
  );
}
