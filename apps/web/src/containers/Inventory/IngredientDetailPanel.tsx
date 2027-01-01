'use client';

import type { InventoryBatch, InventoryListItem } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { AlertTriangle, ChevronLeft, MoreHorizontal } from 'lucide-react';
import { type ReactElement, type ReactNode, useEffect, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  SegmentedControl,
  segmentedPanelId,
  segmentedTabId,
} from '@/components/ui/segmented-control';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { useInventoryBatches, useInventoryMovements } from '@/services/api/requests/inventory';

import ActionSheet from './ActionSheet';
import { localDate, unitLabel } from './form-controls';
import { StatusChip, StockBar } from './IngredientList';
import {
  ALERT_TONE,
  alertFor,
  formatCost,
  MOVEMENT_LABELS,
  MOVEMENT_TONE,
  PRIMARY_LABELS,
  primaryAction,
  quantityText,
  shortfall,
  stockText,
  stockValue,
  trimQuantity,
} from './inventory-view';
import { PriceHistory } from './PriceHistory';

export type PanelAction = 'primary' | 'adjust' | 'waste' | 'edit' | 'archive' | 'history';
type DetailTab = 'batches' | 'history' | 'prices' | 'details';

const TABS = [
  { value: 'batches', label: 'Batches' },
  { value: 'history', label: 'Movement history' },
  { value: 'prices', label: 'Prices' },
  { value: 'details', label: 'Details' },
] as const;
const BATCH_PAGE_SIZE = 50;
const MOVEMENT_PAGE_SIZE = 10;

function StatTile({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-muted p-3.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="truncate text-xl font-bold tabular-nums">{value}</span>
      {children}
    </div>
  );
}

function Loading({ label }: { label: string }): ReactElement {
  return (
    <p role="status" className="py-6 text-sm text-muted-foreground">
      Loading {label}…
    </p>
  );
}

export default function IngredientDetailPanel({
  item,
  onAction,
  onBack,
}: {
  item: InventoryListItem;
  onAction: (action: PanelAction, batch?: InventoryBatch) => void;
  /** Phones only: returns to the ingredient list. */
  onBack?: () => void;
}): ReactElement {
  const [moreOpen, setMoreOpen] = useState(false);
  const { can } = usePermissions();
  const idBase = useId();
  const [tab, setTab] = useState<DetailTab>('batches');
  useEffect(() => setTab('batches'), [item.id]);

  const opened = Boolean(item.isActive && item.baseUnit && item.openedAt);
  const batches = useInventoryBatches(
    { stockItemId: item.id, status: 'ON_HAND', page: 1, pageSize: BATCH_PAGE_SIZE },
    opened,
  );
  const movements = useInventoryMovements(
    { stockItemId: item.id, page: 1, pageSize: MOVEMENT_PAGE_SIZE },
    tab === 'history' && Boolean(item.openedAt),
  );
  const batchRows = opened ? (batches.data?.data ?? []) : [];
  const earliest = batchRows[0];
  const action = primaryAction(item);
  const alert = alertFor(item, earliest);
  const short = shortfall(item);
  const unit = item.baseUnit;
  const cost = formatCost(item.averageUnitCost);
  const meta = [
    item.sku && `SKU ${item.sku}`,
    item.storageArea,
    unit && `Base unit ${unitLabel[unit]}`,
    `Supplier ${item.lastSupplier?.name ?? '—'}`,
  ].filter(Boolean);

  return (
    <section
      aria-label="Ingredient details"
      className="flex min-w-0 flex-col rounded-xl border bg-card pb-20 text-card-foreground shadow-[0_1px_2px_rgb(28_20_16/0.04),0_8px_24px_-12px_rgb(28_20_16/0.12)] lg:pb-0"
    >
      <div className="flex flex-col gap-4 border-b p-4 sm:px-6 sm:py-5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="-ml-1 inline-flex h-10 items-center gap-1 self-start rounded-md px-1 text-sm font-semibold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:hidden"
          >
            <ChevronLeft aria-hidden className="size-5" /> Stock
          </button>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold tracking-tight break-words">{item.name}</h2>
              <StatusChip item={item} />
            </div>
            <span className="text-[13px] text-muted-foreground">
              {unit ? meta.join('  ·  ') : 'No base unit or storage area yet'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 max-lg:hidden">
            <Button
              onClick={() =>
                onAction('primary', action === 'waste' && earliest ? earliest : undefined)
              }
            >
              {PRIMARY_LABELS[action]}
            </Button>
            {opened && (
              <>
                <Button variant="outline" onClick={() => onAction('adjust')}>
                  Adjust stock
                </Button>
                <Button variant="outline" onClick={() => onAction('waste')}>
                  Log waste
                </Button>
              </>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreHorizontal />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => onAction('edit')}>
                  {item.baseUnit ? 'Edit' : 'Configure'}
                </DropdownMenuItem>
                {item.isActive && item.baseUnit && (
                  <DropdownMenuItem onClick={() => onAction('archive')}>Archive</DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {alert && (
          <div
            role="status"
            className={cn(
              'flex items-start gap-2.5 rounded-lg px-3.5 py-3 text-sm leading-5',
              ALERT_TONE[alert.tone],
            )}
          >
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{alert.text}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="On hand" value={item.openedAt ? stockText(item) : '—'}>
            {item.openedAt ? <StockBar item={item} height="h-1.5" /> : <span className="h-1.5" />}
          </StatTile>
          <StatTile
            label="Reorder level"
            value={unit ? quantityText(item.reorderLevel, unit) : '—'}
          >
            <span className="text-xs text-muted-foreground">
              {!unit || !item.openedAt
                ? 'Not tracked yet'
                : short
                  ? `${quantityText(short, unit)} short`
                  : 'Healthy'}
            </span>
          </StatTile>
          <StatTile label="Avg unit cost" value={cost && unit ? `${cost}/${unitLabel[unit]}` : '—'}>
            <span className="text-xs text-muted-foreground">Weighted across batches</span>
          </StatTile>
          <StatTile label="Stock value" value={stockValue(item) ?? '—'}>
            <span className="text-xs text-muted-foreground">On hand × avg cost</span>
          </StatTile>
        </div>
      </div>

      <div className="border-b px-4 py-3 sm:px-6">
        <SegmentedControl
          idBase={idBase}
          aria-label="Ingredient detail"
          options={TABS}
          value={tab}
          onChange={setTab}
          className="max-lg:w-full max-lg:overflow-x-auto max-lg:[scrollbar-width:none]"
        />
      </div>

      <div
        role="tabpanel"
        id={segmentedPanelId(idBase, tab)}
        aria-labelledby={segmentedTabId(idBase, tab)}
        className="px-4 pt-2 pb-6 sm:px-6"
      >
        {tab === 'batches' &&
          (!opened ? (
            <p className="py-4 text-sm text-muted-foreground">
              No batches yet. Batches appear when you receive goods or record the opening count.
            </p>
          ) : batches.isPending ? (
            <Loading label="batches" />
          ) : batches.isError ? (
            <p role="alert" className="py-4 text-sm">
              {getApiErrorMessage(batches.error, 'Unable to load batches.')}
            </p>
          ) : batchRows.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">
              No stock on hand in any batch. Batches appear when you receive goods.
            </p>
          ) : (
            <>
              <ul className="flex flex-col gap-2 py-2 lg:hidden" aria-label="Batches on hand">
                {batchRows.map((batch, index) => {
                  const flag = batch.expired
                    ? 'Expired'
                    : index === 0 && item.expiringSoon
                      ? 'Use first'
                      : null;
                  return (
                    <li key={batch.id} className="flex flex-col gap-2 rounded-xl border p-3">
                      <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 font-semibold break-all">{batch.batchNumber}</span>
                        {flag && (
                          <span
                            className={cn(
                              'shrink-0 rounded-full px-2 py-px text-xs font-semibold',
                              batch.expired
                                ? 'bg-red-100 text-red-800'
                                : 'bg-orange-100 text-orange-800',
                            )}
                          >
                            {flag}
                          </span>
                        )}
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                        {[
                          [
                            'Received',
                            new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                              new Date(batch.receivedAt),
                            ),
                          ],
                          ['Remaining', quantityText(batch.quantityRemaining, unit)],
                          ['Expiry', batch.expiryDate ?? '—'],
                          ['Unit cost', formatCost(batch.unitCost)],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd className="text-[13px] font-semibold tabular-nums">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </li>
                  );
                })}
              </ul>
              <div className="overflow-x-auto max-lg:hidden">
                <table className="w-full min-w-[32rem] text-sm" aria-label="Batches on hand">
                  <thead className="text-left text-xs font-semibold text-muted-foreground">
                    <tr>
                      <th scope="col" className="py-2.5 pr-4">
                        Batch
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        Received
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        Remaining
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        Expiry
                      </th>
                      <th scope="col" className="py-2.5 pl-4 text-right">
                        Unit cost
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchRows.map((batch, index) => {
                      const flag = batch.expired
                        ? 'Expired'
                        : index === 0 && item.expiringSoon
                          ? 'Use first'
                          : null;
                      return (
                        <tr key={batch.id} className="border-t">
                          <td className="py-3 pr-4 font-medium break-all">{batch.batchNumber}</td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                              new Date(batch.receivedAt),
                            )}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {quantityText(batch.quantityRemaining, unit)}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex flex-wrap items-center gap-2">
                              {batch.expiryDate ?? '—'}
                              {flag && (
                                <span
                                  className={cn(
                                    'rounded-full px-2 py-px text-xs font-semibold',
                                    batch.expired
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-orange-100 text-orange-800',
                                  )}
                                >
                                  {flag}
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="py-3 pl-4 text-right tabular-nums">
                            {formatCost(batch.unitCost)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ))}

        {tab === 'history' &&
          (!item.openedAt ? (
            <p className="py-4 text-sm text-muted-foreground">No stock movements yet.</p>
          ) : movements.isPending ? (
            <Loading label="movement history" />
          ) : movements.isError ? (
            <p role="alert" className="py-4 text-sm">
              {getApiErrorMessage(movements.error, 'Unable to load movement history.')}
            </p>
          ) : (
            <div className="flex flex-col">
              {movements.data.data.length === 0 && (
                <p className="py-4 text-sm text-muted-foreground">No stock movements yet.</p>
              )}
              <ul className="flex flex-col">
                {movements.data.data.map((movement) => {
                  const quantity = Number(movement.quantity);
                  return (
                    <li key={movement.id} className="flex items-center gap-3.5 border-b py-3">
                      <span
                        className={cn(
                          'w-24 shrink-0 rounded-full py-0.5 text-center lg:w-28 text-xs font-semibold',
                          MOVEMENT_TONE[movement.kind],
                        )}
                      >
                        {MOVEMENT_LABELS[movement.kind]}
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-sm font-medium break-words">{movement.reason}</span>
                        <span className="text-xs text-muted-foreground">
                          {movement.actorName} · {localDate(movement.createdAt)}
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-sm font-semibold whitespace-nowrap tabular-nums',
                          quantity > 0 && 'text-green-800',
                        )}
                      >
                        {quantity > 0 ? '+' : '−'}
                        {quantityText(trimQuantity(Math.abs(quantity)), unit)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <Button
                variant="link"
                className="mt-2 self-start px-0"
                onClick={() => onAction('history')}
              >
                Open full movement history →
              </Button>
            </div>
          ))}

        {tab === 'prices' && <PriceHistory key={item.id} stockItemId={item.id} />}

        {tab === 'details' && (
          <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            {[
              ['Base unit', unit ? unitLabel[unit] : '—'],
              ['SKU', item.sku || '—'],
              ['Storage area', item.storageArea || '—'],
              ['Last supplier', item.lastSupplier?.name ?? '—'],
              ['Prep waste allowance', `${Number(item.wasteBufferPct)}%`],
              ...(can(Permission.LOSS_READ)
                ? [
                    [
                      'Loss tolerance',
                      item.lossTolerancePct === null
                        ? 'Restaurant default'
                        : `${Number(item.lossTolerancePct)}%`,
                    ],
                  ]
                : []),
            ].map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1">
                <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                <dd className="text-sm font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <div className="fixed inset-x-0 bottom-[var(--mobile-bottom-bar-height,0px)] z-30 flex gap-2 border-t bg-card p-3 lg:hidden">
        <Button
          size="lg"
          className="h-11 flex-1"
          onClick={() => onAction('primary', action === 'waste' && earliest ? earliest : undefined)}
        >
          {PRIMARY_LABELS[action]}
        </Button>
        <Button
          variant="outline"
          className="size-11"
          aria-label="More actions"
          onClick={() => setMoreOpen(true)}
        >
          <MoreHorizontal />
        </Button>
      </div>
      <ActionSheet
        open={moreOpen}
        onOpenChange={setMoreOpen}
        title={item.name}
        description="Actions"
        actions={[
          ...(opened
            ? [
                { label: 'Adjust stock', onSelect: () => onAction('adjust') },
                { label: 'Log waste', onSelect: () => onAction('waste') },
              ]
            : []),
          {
            label: item.baseUnit ? 'Edit ingredient' : 'Configure',
            onSelect: () => onAction('edit'),
          },
          ...(item.isActive && item.baseUnit
            ? [{ label: 'Archive', destructive: true, onSelect: () => onAction('archive') }]
            : []),
        ]}
      />
    </section>
  );
}
