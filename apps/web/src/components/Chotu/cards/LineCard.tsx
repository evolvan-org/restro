import type { LineCard as LineCardData } from '@rms/api-contract';
import type { ReactElement } from 'react';

import styles from '../chotu.module.css';
import { formatValue } from '../format';

const W = 300;
const BASE = 96;
const TOP = 16;

export default function LineCard({ card }: { card: LineCardData }): ReactElement {
  const points = card.points;
  if (!points.length)
    return <p className="text-[13px] text-[#6B5D52]">Nothing to show for this range.</p>;
  const max = Math.max(...points.map((p) => p.value), 0);
  const step = points.length > 1 ? (W - 24) / (points.length - 1) : 0;
  const xy = points.map((p, i) => ({
    x: +(12 + i * step).toFixed(1),
    y: +(BASE - (max > 0 ? (p.value / max) * (BASE - TOP) : 0)).toFixed(1),
    ...p,
  }));
  const line = xy.map((p) => `${p.x},${p.y}`).join(' ');
  const area = `M${xy[0]?.x},${BASE} L${line.split(' ').join(' L')} L${xy[xy.length - 1]?.x},${BASE} Z`;
  const peak = xy.reduce((a, b) => (b.value > a.value ? b : a), xy[0]!);
  const aria = `Line chart, ${card.title}: ${points
    .map((p) => `${p.label} ${formatValue(p.value, card.unit)}`)
    .join(', ')}.`;
  const labelEvery = Math.ceil(points.length / 7);
  return (
    <>
      <svg viewBox="0 0 300 112" role="img" aria-label={aria} className="block h-auto w-full">
        <line x1="0" y1={BASE} x2={W} y2={BASE} stroke="rgba(28,20,16,.11)" strokeWidth="1" />
        <line x1="0" y1="56" x2={W} y2="56" stroke="rgba(28,20,16,.11)" strokeDasharray="3 4" />
        <line x1="0" y1={TOP} x2={W} y2={TOP} stroke="rgba(28,20,16,.11)" strokeDasharray="3 4" />
        <path d={area} fill="#EBC79A" opacity=".35" />
        <polyline
          className={styles.line}
          points={line}
          fill="none"
          stroke="#B45309"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {points.length <= 31 &&
          xy.map((p) => (
            <circle
              key={p.label}
              cx={p.x}
              cy={p.y}
              r="3.2"
              fill="#fff"
              stroke="#B45309"
              strokeWidth="2"
            />
          ))}
        {peak.value > 0 && (
          <text
            x={Math.min(Math.max(peak.x - 20, 0), W - 60)}
            y={Math.max(peak.y - 6, 10)}
            fontSize="10"
            fontWeight="600"
            fill="#1C1410"
          >
            {formatValue(peak.value, card.unit)}
          </text>
        )}
      </svg>
      <div className="flex justify-between px-0.5 text-[11px] text-[#6B5D52]" aria-hidden>
        {points.map((p, i) => (i % labelEvery === 0 ? <span key={p.label}>{p.label}</span> : null))}
      </div>
    </>
  );
}
