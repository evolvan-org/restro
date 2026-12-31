'use client';

import {
  convertSupplyPrice,
  displaySupplyPrice,
  type ItemPriceHistory,
  type PriceDifference,
  supplyFactor,
  type SupplyPrice,
} from '@rms/api-contract';
import { type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  SegmentedControl,
  segmentedPanelId,
  segmentedTabId,
} from '@/components/ui/segmented-control';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import { useItemPriceHistory } from '@/services/api/requests/inventory';

import { localDate } from './form-controls';
import { RecordCard } from './inventory-lists';
import { formatRupees, formatSupplyPrice, PRICE_UNIT } from './inventory-view';
import { PriceDifferenceChip } from './supplier-price-forms';

type SupplierHistory = ItemPriceHistory['suppliers'][number];
type ChartPoint = { label: string; paid: number | null; set: number | null };

const FIRST_ROWS = 8;
const CHANGE_LABELS: Record<SupplierHistory['changes'][number]['source'], string> = {
  MANUAL: 'Set price changed',
  ACCEPTED: 'Paid price accepted',
  RATE_CARD: 'Set price from rate card',
};

const shortDate = (timestamp: string): string =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
    new Date(timestamp),
  );

/** Round axis values that cover every price. */
function axisTicks(values: number[]): number[] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const rough = (high - low || high * 0.1 || 1) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((size) => size * power >= rough) ?? 10) * power;
  const first = Math.max(0, Math.floor(low / step - 0.25) * step);
  const count = Math.ceil((high - first) / step + 0.25);
  return Array.from({ length: count + 1 }, (_, index) => first + index * step);
}

/** Price paid (solid) against the set price (dashed) for each delivery, oldest first. */
function PriceChart({ points, unit }: { points: ChartPoint[]; unit: string }): ReactElement {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [points.length]);

  const left = 56;
  const right = 104;
  const top = 16;
  const bottom = 30;
  const height = 230;
  const width = Math.max(640, left + right + (points.length - 1) * 64);
  const ticks = axisTicks(
    points.flatMap(({ paid, set }) => [paid, set]).filter((value) => value !== null),
  );
  const low = ticks[0] ?? 0;
  const high = ticks[ticks.length - 1] ?? 1;
  const x = (index: number): number =>
    left + (points.length > 1 ? (index * (width - left - right)) / (points.length - 1) : 0);
  const y = (value: number): number =>
    top + ((high - value) * (height - top - bottom)) / (high - low || 1);

  let setPath = '';
  points.forEach(({ set }, index) => {
    if (set === null) return;
    const before = points[index - 1]?.set ?? null;
    setPath += before === null ? `M${x(index)} ${y(set)}` : `H${x(index)}V${y(set)}`;
  });
  const paidPoints = points.flatMap(({ paid }, index) => (paid === null ? [] : [{ paid, index }]));
  const paidPath = paidPoints
    .map(({ paid, index }, at) => `${at ? 'L' : 'M'}${x(index)} ${y(paid)}`)
    .join('');
  const lastPaid = paidPoints[paidPoints.length - 1]?.paid ?? null;
  const lastSet = points[points.length - 1]?.set ?? null;
  const close = lastPaid !== null && lastSet !== null && Math.abs(y(lastPaid) - y(lastSet)) < 16;
  // Labels that would overlap move apart, the higher price on top.
  const nudge = (own: number, otherValue: number | null, first: boolean): number => {
    if (!close || otherValue === null) return 4;
    return own > otherValue || (own === otherValue && first) ? -5 : 14;
  };
  const point = active === null ? undefined : points[active];
  const describe = ({ label, paid, set }: ChartPoint): string =>
    [
      label,
      paid === null ? null : `paid ${formatRupees(paid)}`,
      set === null ? 'no set price' : `set ${formatRupees(set)}`,
    ]
      .filter(Boolean)
      .join(', ');

  return (
    <div ref={scroller} className="overflow-x-auto">
      <div className="relative" style={{ minWidth: width }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="block h-auto w-full"
          role="group"
          aria-label={`Price paid and set price per ${unit} by delivery. All values are in the list below.`}
        >
          {ticks.map((value) => (
            <g key={value}>
              <line
                x1={left}
                x2={width - right}
                y1={y(value)}
                y2={y(value)}
                className="stroke-border"
              />
              <text
                x={left - 8}
                y={y(value) + 4}
                textAnchor="end"
                fontSize={12}
                className="fill-muted-foreground"
              >
                {formatRupees(value)}
              </text>
            </g>
          ))}
          <path
            d={setPath}
            fill="none"
            strokeWidth={2}
            strokeDasharray="5 4"
            className="stroke-muted-foreground"
          />
          <path d={paidPath} fill="none" strokeWidth={2} className="stroke-primary" />
          {points.map((entry, index) => (
            <g
              key={index}
              tabIndex={0}
              role="img"
              aria-label={describe(entry)}
              className="outline-none [&:focus-visible>rect]:stroke-ring [&:focus-visible>rect]:stroke-2"
              onPointerEnter={() => setActive(index)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
            >
              <text
                x={x(index)}
                y={height - 8}
                textAnchor="middle"
                fontSize={12}
                className="fill-muted-foreground"
              >
                {entry.label}
              </text>
              {entry.paid !== null && (
                <circle
                  cx={x(index)}
                  cy={y(entry.paid)}
                  r={5}
                  strokeWidth={2}
                  className="fill-primary stroke-card"
                />
              )}
              <rect x={x(index) - 30} y={1} width={60} height={height - 2} fill="transparent" />
            </g>
          ))}
          {lastPaid !== null && (
            <text
              x={width - right + 12}
              y={y(lastPaid) + nudge(lastPaid, lastSet, true)}
              fontSize={13}
              fontWeight={700}
              className="fill-foreground"
            >
              Paid {formatRupees(lastPaid)}
            </text>
          )}
          {lastSet !== null && (
            <text
              x={width - right + 12}
              y={y(lastSet) + nudge(lastSet, lastPaid, false)}
              fontSize={13}
              className="fill-muted-foreground"
            >
              Set {formatRupees(lastSet)}
            </text>
          )}
        </svg>
        {point && active !== null && (
          <div
            aria-hidden
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-[115%] rounded-md bg-foreground px-2.5 py-1.5 text-xs whitespace-nowrap text-background"
            style={{
              left: `max(80px, ${(x(active) / width) * 100}%)`,
              top: `max(56px, ${(y(point.paid ?? point.set ?? low) / height) * 100}%)`,
            }}
          >
            {point.label}
            <br />
            {point.paid !== null && <strong>Paid {formatRupees(point.paid)} · </strong>}
            {point.set === null ? 'no set price' : `set ${formatRupees(point.set)}`}
          </div>
        )}
      </div>
    </div>
  );
}

type HistoryRow = {
  key: string;
  at: string;
  what: string;
  price: string;
  against: { setPrice: SupplyPrice | null; difference: PriceDifference | null } | null;
  by: string;
};

function historyRows({ deliveries, changes }: SupplierHistory): HistoryRow[] {
  return [
    ...deliveries.map((delivery) => ({
      key: delivery.receiptLineId,
      at: delivery.receivedAt,
      what: 'Delivery',
      price: formatSupplyPrice(delivery.paid),
      against: { setPrice: delivery.setPrice, difference: delivery.difference },
      by: `Received by ${delivery.actorName}`,
    })),
    ...changes.map((change) => ({
      key: change.id,
      at: change.at,
      what:
        change.source === 'MANUAL' && !change.previous
          ? 'Set price added'
          : CHANGE_LABELS[change.source],
      price: change.previous
        ? `${formatSupplyPrice(change.previous)} → ${formatSupplyPrice(change.price)}`
        : formatSupplyPrice(change.price),
      against: null,
      by: change.actorName,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}

function Tile({
  label,
  children,
  note,
}: {
  label: string;
  children: ReactNode;
  note?: string;
}): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-muted p-3.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="text-lg font-bold break-words tabular-nums">{children}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}

function SupplierPrices({
  history,
  lowest,
}: {
  history: SupplierHistory;
  lowest: SupplierHistory | null;
}): ReactElement {
  const [shown, setShown] = useState(FIRST_ROWS);
  const { supplier, setPrice, lastPaid, difference, deliveries } = history;
  const rows = historyRows(history);
  const visible = rows.slice(0, shown);
  const base = setPrice ?? lastPaid;
  const target = base && displaySupplyPrice(base);
  const inTarget = (price: SupplyPrice | null): number | null =>
    price && target ? Number(convertSupplyPrice(price, target).unitCost) : null;
  const points: ChartPoint[] = [...deliveries].reverse().map((delivery) => ({
    label: shortDate(delivery.receivedAt),
    paid: inTarget(delivery.paid),
    set: inTarget(delivery.setPrice),
  }));
  // A set price changed since the last delivery still belongs on the chart.
  const setNow = inTarget(setPrice);
  if (points.length > 0 && setNow !== null && points[points.length - 1]?.set !== setNow) {
    points.push({ label: 'Now', paid: null, set: setNow });
  }
  const chip = (against: HistoryRow['against']) =>
    against ? <PriceDifferenceChip {...against} /> : '—';

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={`Set price, ${supplier.name}`}>
          {setPrice ? formatSupplyPrice(setPrice) : '—'}
        </Tile>
        <Tile label="Last paid">{lastPaid ? formatSupplyPrice(lastPaid) : '—'}</Tile>
        <Tile label="Difference">
          {lastPaid || !setPrice ? (
            <PriceDifferenceChip setPrice={setPrice} difference={difference} />
          ) : (
            '—'
          )}
        </Tile>
        <Tile label="Lowest set price" note={lowest?.supplier.name}>
          {lowest?.setPrice ? formatSupplyPrice(lowest.setPrice) : '—'}
        </Tile>
      </div>
      {target && points.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            Price paid per {PRICE_UNIT[target.unit]}, last 12 months
          </h3>
          <PriceChart points={points} unit={PRICE_UNIT[target.unit]} />
        </div>
      )}
      {rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          No deliveries or price changes in the last 12 months.
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-2 lg:hidden" aria-label="Price history">
            {visible.map((row) => (
              <RecordCard
                key={row.key}
                title={row.what}
                subtitle={`${localDate(row.at)} · ${row.by}`}
                badge={row.against && chip(row.against)}
                fields={[['Price', row.price]]}
              />
            ))}
          </ul>
          <Table aria-label="Price history" className="hidden lg:table">
            <TableHeader className="bg-muted/50">
              <TableRow>
                {['Date', 'What happened', 'Price', 'Against set price', 'By'].map((column) => (
                  <TableHead key={column} scope="col" className="px-3">
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="px-3">{localDate(row.at)}</TableCell>
                  <TableCell className="px-3 font-medium">{row.what}</TableCell>
                  <TableCell className="px-3 whitespace-normal tabular-nums">{row.price}</TableCell>
                  <TableCell className="px-3">{chip(row.against)}</TableCell>
                  <TableCell className="px-3 whitespace-normal text-muted-foreground">
                    {row.by}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {rows.length > shown && (
            <Button
              variant="outline"
              className="self-start"
              onClick={() => setShown((count) => count + 20)}
            >
              Show more
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/** One ingredient's prices over the last 12 months, one supplier at a time. */
export function PriceHistory({ stockItemId }: { stockItemId: string }): ReactElement {
  const idBase = useId();
  const query = useItemPriceHistory(stockItemId);
  const [chosen, setChosen] = useState<string>();

  if (query.isPending) {
    return (
      <p role="status" className="py-6 text-sm text-muted-foreground">
        Loading prices…
      </p>
    );
  }
  if (query.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 py-4 text-sm">
        <span>{getApiErrorMessage(query.error, 'Unable to load prices.')}</span>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Retry
        </Button>
      </div>
    );
  }
  const { suppliers } = query.data;
  // Start with whoever delivered it last.
  const latest = [...suppliers].sort((a, b) =>
    (b.deliveries[0]?.receivedAt ?? '').localeCompare(a.deliveries[0]?.receivedAt ?? ''),
  )[0];
  const history = suppliers.find(({ supplier }) => supplier.id === chosen) ?? latest;
  if (!history) {
    return (
      <p className="py-4 text-sm text-muted-foreground">
        No prices yet. They appear when you receive this ingredient or set its price with a
        supplier.
      </p>
    );
  }
  const perBase = ({ setPrice }: SupplierHistory): number =>
    setPrice ? Number(setPrice.unitCost) / supplyFactor(setPrice) : Infinity;
  const cheapest = [...suppliers].sort((a, b) => perBase(a) - perBase(b))[0];
  const id = history.supplier.id;
  const body = (
    <SupplierPrices key={id} history={history} lowest={cheapest?.setPrice ? cheapest : null} />
  );
  if (suppliers.length === 1) return <div className="pt-2">{body}</div>;

  return (
    <div className="flex flex-col gap-4 pt-2">
      <SegmentedControl
        idBase={idBase}
        aria-label="Supplier"
        options={suppliers.map(({ supplier }) => ({ value: supplier.id, label: supplier.name }))}
        value={id}
        onChange={setChosen}
        className="max-w-full self-start overflow-x-auto [scrollbar-width:none]"
      />
      <div
        role="tabpanel"
        id={segmentedPanelId(idBase, id)}
        aria-labelledby={segmentedTabId(idBase, id)}
      >
        {body}
      </div>
    </div>
  );
}
