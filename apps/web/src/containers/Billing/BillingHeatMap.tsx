'use client';

import type { BillTableTotals, BillTableTotalsResponse } from '@rms/api-contract';
import { Receipt } from 'lucide-react';
import type { CSSProperties, ReactElement } from 'react';

import { formatAmount } from '@/lib/format';

import styles from './list.module.css';

const HEAT_LEVELS = 6;

/** 0 = nothing paid; 1..5 = share of the busiest table's paid total in the range. */
function heatLevel(paidTotal: string, maxPaid: number): number {
  const paid = Number(paidTotal);
  if (!(paid > 0) || !(maxPaid > 0)) return 0;
  return Math.min(HEAT_LEVELS - 1, Math.max(1, Math.ceil((paid / maxPaid) * (HEAT_LEVELS - 1))));
}

function pluralBills(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? 'bill' : 'bills'}`;
}

const sectionShare = new Intl.NumberFormat(undefined, {
  style: 'percent',
  maximumFractionDigits: 1,
});

const compactInr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  notation: 'compact',
  maximumFractionDigits: 2,
});

function HeatTile({
  table,
  currency,
  level,
  rank,
  selected,
  onOpen,
}: {
  table: BillTableTotals;
  currency: string;
  level: number;
  rank?: number;
  selected: boolean;
  onOpen: (tableId: string) => void;
}): ReactElement {
  const { totals } = table;
  const paid = formatAmount(totals.paidTotal, currency);
  const shown =
    currency === 'INR' && Number(totals.paidTotal) >= 1_000
      ? compactInr.format(Number(totals.paidTotal))
      : paid;
  const pending = totals.pendingCount > 0 ? `, ${totals.pendingCount} open` : '';
  return (
    <button
      type="button"
      className={styles.heatTile}
      data-heat={level}
      data-selected={selected || undefined}
      aria-haspopup="dialog"
      onClick={() => onOpen(table.id)}
      aria-label={`Table ${table.tableNumber}${table.isActive ? '' : ' (inactive)'}, ${table.capacity} seats, ${paid} paid from ${pluralBills(totals.paidCount)}${pending}${rank ? `, rank ${rank} by paid revenue` : ''}. Open table billing.`}
    >
      <span className={styles.heatTableNumber}>
        {table.tableNumber}
        {rank !== undefined && <span className={styles.heatRank}>#{rank}</span>}
      </span>
      <span className={styles.heatAmount}>{shown}</span>
      <span className={styles.heatMeta}>
        {pluralBills(totals.paidCount)} · {table.capacity} {table.capacity === 1 ? 'seat' : 'seats'}
      </span>
      {(totals.pendingCount > 0 || !table.isActive) && (
        <span className={styles.heatMeta}>
          {totals.pendingCount > 0 && `${totals.pendingCount} open`}
          {totals.pendingCount > 0 && !table.isActive && ' · '}
          {!table.isActive && 'Inactive'}
        </span>
      )}
    </button>
  );
}

export function BillingHeatLegend(): ReactElement {
  return (
    <div className={styles.heatLegend} aria-hidden="true">
      <span>No sales</span>
      {Array.from({ length: HEAT_LEVELS }, (_, level) => (
        <span key={level} className={styles.heatSwatch} data-heat={level} />
      ))}
      <span>Top table</span>
    </div>
  );
}

export default function BillingHeatMap({
  data,
  selectedTableId,
  onOpenTable,
}: {
  data: BillTableTotalsResponse;
  selectedTableId: string | null;
  onOpenTable: (tableId: string) => void;
}): ReactElement {
  const ranked = data.sections
    .flatMap((section) => section.tables)
    .filter((table) => Number(table.totals.paidTotal) > 0)
    .sort((left, right) => Number(right.totals.paidTotal) - Number(left.totals.paidTotal))
    .slice(0, 3);
  const maxPaid = Number(ranked[0]?.totals.paidTotal ?? 0);
  const ranks = new Map(ranked.map((table, index) => [table.id, index + 1]));
  const overall = Number(data.totals.paidTotal);

  if (data.sections.length === 0) {
    return (
      <div className={styles.empty}>
        <span className={styles.emptyIcon}>
          <Receipt aria-hidden />
        </span>
        <h3>No tables yet</h3>
        <p>Add dining sections and tables to see billing by table.</p>
      </div>
    );
  }

  return (
    <div className={styles.heatMap}>
      {data.sections.map((section) => (
        <section
          key={section.id}
          className={styles.heatSection}
          style={
            {
              '--table-count': section.tables.length,
              '--preferred-columns': Math.min(4, Math.max(2, Math.ceil(section.tables.length / 2))),
            } as CSSProperties
          }
          aria-labelledby={`section-${section.id}`}
        >
          <div className={styles.sectionHeading}>
            <h2 id={`section-${section.id}`}>{section.name}</h2>
            <p>
              <strong>{formatAmount(section.totals.paidTotal, data.currency)}</strong>{' '}
              {sectionShare.format(overall > 0 ? Number(section.totals.paidTotal) / overall : 0)}
            </p>
          </div>
          <div className={styles.heatGrid}>
            {section.tables.map((table) => (
              <HeatTile
                key={table.id}
                table={table}
                currency={data.currency}
                level={heatLevel(table.totals.paidTotal, maxPaid)}
                rank={ranks.get(table.id)}
                selected={selectedTableId === table.id}
                onOpen={onOpenTable}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
