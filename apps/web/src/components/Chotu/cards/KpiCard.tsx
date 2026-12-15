import type { KpiCard as KpiCardData } from '@rms/api-contract';
import type { ReactElement } from 'react';

import { formatValue } from '../format';

export default function KpiCard({ card }: { card: KpiCardData }): ReactElement {
  return (
    <div
      className="grid gap-2"
      style={{
        gridTemplateColumns: `repeat(${Math.min(card.tiles.length, 4) || 1}, minmax(0, 1fr))`,
      }}
    >
      {card.tiles.map((tile) => (
        <div key={tile.label} className="rounded-lg bg-[#FBF6EE] px-3 py-2.5">
          <div className="text-xs text-[#6B5D52]">{tile.label}</div>
          <div className="text-[22px] font-bold tracking-[-.02em] tabular-nums">
            {formatValue(tile.value, tile.unit)}
          </div>
          {tile.hint && <div className="text-[11px] text-[#6B5D52]">{tile.hint}</div>}
        </div>
      ))}
    </div>
  );
}
