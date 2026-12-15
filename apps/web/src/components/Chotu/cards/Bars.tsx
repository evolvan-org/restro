import type { AssistantUnit } from '@rms/api-contract';
import type { ReactElement } from 'react';

import styles from '../chotu.module.css';
import { formatValue } from '../format';

/** Horizontal bars; the first `highlightTop` bars are ember, the rest sand. */
export default function Bars({
  bars,
  unit,
  highlightTop,
  label,
  wideLabels = false,
}: {
  bars: { label: string; value: number }[];
  unit: AssistantUnit;
  highlightTop: number;
  label: string;
  wideLabels?: boolean;
}): ReactElement {
  const max = Math.max(...bars.map((b) => b.value), 0);
  if (!bars.length)
    return <p className="text-[13px] text-[#6B5D52]">Nothing to show for this range.</p>;
  const aria = `Bar chart, ${label}. ${bars
    .slice(0, 5)
    .map((b) => `${b.label} ${formatValue(b.value, unit)}`)
    .join(', ')}.`;
  return (
    <div role="img" aria-label={aria} className="flex flex-col gap-1.5">
      {bars.map((bar, i) => {
        const strong = i < highlightTop;
        return (
          <div
            key={`${bar.label}-${i}`}
            className="grid items-center gap-2 text-xs"
            style={{
              gridTemplateColumns: `${wideLabels ? '112px' : 'minmax(32px, 96px)'} minmax(0, 1fr) 82px`,
            }}
          >
            <span className="truncate" style={{ fontWeight: strong ? 700 : 500 }} title={bar.label}>
              {bar.label}
            </span>
            <div className="h-3.5 overflow-hidden rounded bg-[#F3ECE3]">
              <div
                className={`${styles.grow} h-full rounded`}
                style={{
                  width: `${max > 0 ? (bar.value / max) * 100 : 0}%`,
                  background: strong ? '#B45309' : '#EBC79A',
                  animationDelay: `${(i * 0.04).toFixed(2)}s`,
                }}
              />
            </div>
            <span className="text-right tabular-nums" style={{ fontWeight: strong ? 700 : 500 }}>
              {formatValue(bar.value, unit)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
