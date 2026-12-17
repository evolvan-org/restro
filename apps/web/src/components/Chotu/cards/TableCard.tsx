'use client';

import type { TableCard as TableCardData } from '@rms/api-contract';
import { type ReactElement, useMemo, useState } from 'react';

import { formatLocalDateTime, formatValue } from '../format';

type Column = TableCardData['columns'][number];
type Cell = string | number | null;

const STATUS_LABELS: Record<string, string> = {
  BOOKED: 'Booked',
  SEATED: 'Seated',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'No-show',
};

/** Pill colours from the design: green for good, red for a problem, grey for closed. */
function statusClass(label: string): string {
  if (['Seated', 'Completed', 'OK'].includes(label)) return 'bg-[#E4F1E8] text-[#1A5E37]';
  if (['No-show', 'Low', 'New'].includes(label)) return 'bg-[#FBE7E3] text-[#9B2C1A]';
  if (['Cancelled', 'Dismissed'].includes(label)) return 'bg-[#EEE8E2] text-[#54483F]';
  return 'bg-[#FFF4E0] text-[#8A3A06]';
}

/** Whole amounts read better without ".00" in a narrow table. */
const compact = (text: string): string => text.replace(/\.00$/, '');

/** A signed change: "+₹1,200.00" / "−12.3%", green when it is good news and red when it is not. */
function renderChange(column: Column, value: number): ReactElement {
  const down = column.goodWhen === 'down';
  const tone =
    value === 0 ? 'text-[#54483F]' : value > 0 !== down ? 'text-[#1A5E37]' : 'text-[#9B2C1A]';
  const text =
    column.type === 'percent'
      ? `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`
      : compact(formatValue(value, column.unit === 'money' ? 'money' : 'count'));
  return (
    <span className={`font-semibold ${tone}`}>
      {value > 0 ? '+' : ''}
      {text}
    </span>
  );
}

function render(column: Column, value: Cell): ReactElement | string {
  if (value === null || value === '') return '—';
  if ((column.type === 'change' || column.type === 'percent') && typeof value === 'number') {
    return renderChange(column, value);
  }
  if (column.type === 'money' && typeof value === 'number') {
    return compact(formatValue(value, 'money'));
  }
  if (column.type === 'number' && typeof value === 'number') return formatValue(value, 'count');
  if (column.type === 'datetime' && typeof value === 'string') return formatLocalDateTime(value);
  if (column.type === 'status') {
    const label = STATUS_LABELS[String(value)] ?? String(value);
    return (
      <span
        className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusClass(label)}`}
      >
        {label}
      </span>
    );
  }
  return String(value);
}

const numeric = (column: Column): boolean =>
  ['money', 'number', 'change', 'percent'].includes(column.type);

export default function TableCard({ card }: { card: TableCardData }): ReactElement {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return card.rows;
    return [...card.rows].sort((a, b) => {
      const x = a[sort.key] ?? null;
      const y = b[sort.key] ?? null;
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return (x > y ? 1 : -1) * sort.dir;
    });
  }, [card.rows, sort]);

  if (!card.rows.length) {
    return <p className="text-[13px] text-[#6B5D52]">Nothing to show for this range.</p>;
  }

  const [first, ...rest] = card.columns;
  return (
    <div className="overflow-x-auto rounded-lg border border-[rgba(28,20,16,.11)]">
      <table className="w-full border-separate border-spacing-0 text-[13px]">
        <thead>
          <tr>
            {card.columns.map((column) => {
              const active = sort?.key === column.key;
              const ariaSort = active ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none';
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={column.sortable ? ariaSort : undefined}
                  className="border-b border-[rgba(28,20,16,.11)] bg-[#FBF6EE] p-0 text-left text-xs font-semibold text-[#6B5D52]"
                >
                  {column.sortable ? (
                    <button
                      type="button"
                      onClick={() =>
                        setSort({ key: column.key, dir: active && sort.dir > 0 ? -1 : 1 })
                      }
                      className={`w-full px-2 py-2 hover:text-[#1C1410] focus-visible:outline-2 focus-visible:outline-[#F59E0B] ${numeric(column) ? 'text-right' : 'text-left'}`}
                    >
                      {column.label} {active ? (sort.dir > 0 ? '↑' : '↓') : ''}
                    </button>
                  ) : (
                    <span className={`block px-2 py-2 ${numeric(column) ? 'text-right' : ''}`}>
                      {column.label}
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="[&:last-child>*]:border-b-0">
              {first && (
                <th
                  scope="row"
                  className="border-b border-[rgba(28,20,16,.11)] px-2 py-2 text-left font-medium"
                >
                  {render(first, row[first.key] ?? null)}
                </th>
              )}
              {rest.map((column) => (
                <td
                  key={column.key}
                  className={`border-b border-[rgba(28,20,16,.11)] px-2 py-2 whitespace-nowrap ${numeric(column) ? 'text-right tabular-nums' : ''}`}
                >
                  {render(column, row[column.key] ?? null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {card.footer && (
          <tfoot>
            <tr>
              {card.columns.map((column) => (
                <td
                  key={column.key}
                  className={`border-t border-[rgba(28,20,16,.11)] px-2 py-2 font-bold whitespace-nowrap ${numeric(column) ? 'text-right tabular-nums' : ''}`}
                >
                  {card.footer?.[column.key] === null || card.footer?.[column.key] === undefined
                    ? ''
                    : render(column, card.footer[column.key] ?? null)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
