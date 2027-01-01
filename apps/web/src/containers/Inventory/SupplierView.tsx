'use client';

import type {
  InventorySupplierListItem,
  InventorySupplierQuery,
  SupplierPriceList,
} from '@rms/api-contract';
import { cn } from 'cn';
import { ChevronLeft, Plus, Search, Upload } from 'lucide-react';
import { type ReactElement, useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useInventoryCommand,
  useInventoryOptions,
  useInventorySuppliers,
  useSupplierPriceList,
} from '@/services/api/requests/inventory';

import { SupplierForm } from './catalog-forms';
import { InventorySelect } from './form-controls';
import { RecordCard, StickyAction } from './inventory-lists';
import { DIFFERENCE_CHIP, formatRupees, formatSupplyPrice } from './inventory-view';
import { RateCardForm } from './RateCardForm';
import { PriceDifferenceChip, SetPriceForm } from './supplier-price-forms';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

type PriceRow = SupplierPriceList[number];
type ShowPrices = (item: { id: string; name: string }) => void;

const shortDate = (timestamp: string): string =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
    new Date(timestamp),
  );

function creditText(days: number | null): string {
  if (days === null) return '—';
  if (days === 0) return 'Cash on delivery';
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

function SupplierDetails({
  supplier,
  onBack,
  onItemPrices,
}: {
  supplier: InventorySupplierListItem;
  onBack: () => void;
  onItemPrices: ShowPrices;
}): ReactElement {
  const priceList = useSupplierPriceList(supplier.id);
  const [dialog, setDialog] = useState<
    { type: 'edit' | 'rateCard' | 'add' } | { type: 'price'; row: PriceRow }
  >();
  const close = useCallback(() => setDialog(undefined), []);
  const options = useInventoryOptions(dialog?.type === 'rateCard');
  const { mutate: savePrices, isPending: savingPrices } = useInventoryCommand();
  const rows = priceList.data ?? [];

  const priceButton = (row: PriceRow) =>
    supplier.isActive && row.stockItem.baseUnit ? (
      <Button variant="outline" size="sm" onClick={() => setDialog({ type: 'price', row })}>
        {row.setPrice ? 'Change' : 'Set price'}
      </Button>
    ) : null;
  const itemButton = (row: PriceRow) => (
    <button
      type="button"
      className="rounded text-left font-semibold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={() => onItemPrices(row.stockItem)}
    >
      {row.stockItem.name}
    </button>
  );
  const lastPaid = ({ lastPaid: paid }: PriceRow) =>
    paid ? (
      <>
        {formatSupplyPrice(paid)}{' '}
        <span className="text-xs text-muted-foreground">{shortDate(paid.receivedAt)}</span>
      </>
    ) : (
      '—'
    );

  return (
    <section
      aria-label="Supplier details"
      className="min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground"
    >
      <div className="flex flex-col gap-4 border-b p-4 sm:px-6 sm:py-5">
        <button
          type="button"
          onClick={onBack}
          className="-ml-1 inline-flex h-10 items-center gap-1 self-start rounded-md px-1 text-sm font-semibold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:hidden"
        >
          <ChevronLeft aria-hidden className="size-5" /> Suppliers
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold tracking-tight break-words">{supplier.name}</h2>
            <p className="text-[13px] break-words text-muted-foreground">
              {[
                !supplier.isActive && 'Archived',
                supplier.contactName,
                supplier.phone,
                supplier.email,
                supplier.gstin && `GSTIN ${supplier.gstin}`,
              ]
                .filter(Boolean)
                .join('  ·  ') || 'No contact details'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDialog({ type: 'edit' })}>
              Edit
            </Button>
            {supplier.isActive && (
              <>
                <Button variant="outline" onClick={() => setDialog({ type: 'rateCard' })}>
                  <Upload aria-hidden /> Upload rate card
                </Button>
                <Button onClick={() => setDialog({ type: 'add' })}>
                  <Plus aria-hidden /> Add price
                </Button>
              </>
            )}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-5 gap-y-3 rounded-lg bg-muted px-4 py-3 xl:grid-cols-4">
          {[
            ['Credit', creditText(supplier.creditDays)],
            ['Delivery days', supplier.deliveryDays || '—'],
            [
              'Minimum order',
              supplier.minimumOrder ? formatRupees(Number(supplier.minimumOrder)) : '—',
            ],
            ['Payment details', supplier.paymentDetails || '—'],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-sm font-semibold break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {priceList.isPending && (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Loading price list…
        </p>
      )}
      {priceList.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">
          <span>{getApiErrorMessage(priceList.error, 'Unable to load the price list.')}</span>
          <Button
            variant="outline"
            disabled={priceList.isFetching}
            onClick={() => void priceList.refetch()}
          >
            Retry
          </Button>
        </div>
      )}
      {priceList.data && rows.length === 0 && (
        <p className="p-6 text-sm text-muted-foreground">
          No prices yet. Add one, or upload the supplier&apos;s rate card.
        </p>
      )}
      {rows.length > 0 && (
        <>
          <ul className="flex flex-col gap-2 p-3 lg:hidden" aria-label="Price list">
            {rows.map((row) => (
              <RecordCard
                key={row.stockItem.id}
                title={itemButton(row)}
                badge={<PriceDifferenceChip setPrice={row.setPrice} difference={row.difference} />}
                fields={[
                  ['Set price', row.setPrice ? formatSupplyPrice(row.setPrice) : '—'],
                  ['Last paid', lastPaid(row)],
                ]}
              >
                {priceButton(row)}
              </RecordCard>
            ))}
          </ul>
          <Table aria-label="Price list" className="hidden lg:table">
            <TableHeader className="bg-muted/50">
              <TableRow>
                {['Ingredient', 'Set price', 'Last paid', 'Difference', 'Actions'].map((column) => (
                  <TableHead key={column} scope="col" className="px-4">
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.stockItem.id}>
                  <TableCell className="px-4 whitespace-normal">{itemButton(row)}</TableCell>
                  <TableCell className="px-4 font-semibold tabular-nums">
                    {row.setPrice ? formatSupplyPrice(row.setPrice) : '—'}
                  </TableCell>
                  <TableCell className="px-4 tabular-nums">{lastPaid(row)}</TableCell>
                  <TableCell className="px-4">
                    {row.lastPaid || !row.setPrice ? (
                      <PriceDifferenceChip setPrice={row.setPrice} difference={row.difference} />
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="px-4">{priceButton(row)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}

      {dialog?.type === 'edit' && <SupplierForm supplier={supplier} onClose={close} />}
      {dialog?.type === 'add' && <SetPriceForm supplier={supplier} onClose={close} />}
      {dialog?.type === 'price' && dialog.row.stockItem.baseUnit && (
        <SetPriceForm
          supplier={supplier}
          stockItem={{ ...dialog.row.stockItem, baseUnit: dialog.row.stockItem.baseUnit }}
          initial={dialog.row.setPrice ?? dialog.row.lastPaid}
          onClose={close}
        />
      )}
      {dialog?.type === 'rateCard' && options.isError && (
        <p role="alert" className="border-t p-4 text-sm">
          Unable to load ingredients for the rate card. Try again.
        </p>
      )}
      {dialog?.type === 'rateCard' && options.data && (
        <RateCardForm
          items={options.data.items}
          setPrices={
            new Map(
              rows.flatMap(({ stockItem, setPrice }) =>
                setPrice ? [[stockItem.id, setPrice] as const] : [],
              ),
            )
          }
          pending={savingPrices}
          confirmLabel={(count) => `Save ${count} ${count === 1 ? 'price' : 'prices'}`}
          onConfirm={(prices) =>
            savePrices(
              {
                type: 'setSupplierPrices',
                id: supplier.id,
                input: { source: 'RATE_CARD', prices },
              },
              {
                onSuccess: () => {
                  toast.success(
                    `${prices.length} ${prices.length === 1 ? 'price' : 'prices'} saved from the rate card`,
                  );
                  close();
                },
              },
            )
          }
          onClose={close}
        />
      )}
    </section>
  );
}

/** Suppliers on the left; the chosen one's terms and price list on the right. */
export function SupplierView({ onItemPrices }: { onItemPrices: ShowPrices }): ReactElement {
  const [q, setQ] = useState('');
  const search = useDebouncedValue(q.trim(), SEARCH_DEBOUNCE_MS);
  const [status, setStatus] = useState<InventorySupplierQuery['status']>('ACTIVE');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<InventorySupplierListItem | null>(null);
  // Below `lg` the list and the details are separate screens; this says which one is showing.
  const [detailOpen, setDetailOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const closeCreate = useCallback(() => setCreating(false), []);
  const query = useInventorySuppliers({ page, pageSize: PAGE_SIZE, q: search, status });
  const rows = query.data?.data;
  const meta = query.data?.meta;

  useEffect(() => setPage(1), [search, status]);
  useEffect(() => {
    if (meta && meta.page > Math.max(1, meta.totalPages)) setPage(Math.max(1, meta.totalPages));
  }, [meta]);
  // Follow the list: refresh the chosen supplier, or move to the first one when it has gone.
  useEffect(() => {
    if (!rows) return;
    const same = rows.find(({ id }) => id === selected?.id);
    setSelected(same ?? rows[0] ?? null);
    if (!same) setDetailOpen(false);
  }, [rows, selected?.id]);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <section
        aria-label="Suppliers"
        className={cn(
          'min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground max-lg:mb-20',
          detailOpen && 'max-lg:hidden',
        )}
      >
        <div className="flex flex-col gap-3 border-b p-4">
          <StickyAction>
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden /> New supplier
            </Button>
          </StickyAction>
          <label className="flex h-11 items-center gap-2 rounded-md border border-input bg-card px-3 focus-within:ring-3 focus-within:ring-ring/50 lg:h-10">
            <Search aria-hidden className="size-4 text-muted-foreground" />
            <span className="sr-only">Find supplier</span>
            <input
              type="search"
              value={q}
              maxLength={150}
              placeholder="Search by name"
              onChange={(event) => setQ(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground lg:text-sm"
            />
          </label>
          <InventorySelect
            label="Show"
            options={[
              { value: 'ACTIVE', label: 'Active suppliers' },
              { value: 'ARCHIVED', label: 'Archived suppliers' },
            ]}
            value={status}
            onChange={(event) => setStatus(event.target.value as InventorySupplierQuery['status'])}
          />
        </div>
        {query.isPending && (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            Loading suppliers…
          </p>
        )}
        {query.isError && (
          <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <span>{getApiErrorMessage(query.error, 'Unable to load suppliers.')}</span>
            <Button
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          </div>
        )}
        {rows?.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground">No suppliers found.</p>
        )}
        <ul>
          {rows?.map((supplier) => {
            const current = supplier.id === selected?.id;
            return (
              <li key={supplier.id} className="border-b last:border-b-0">
                <button
                  type="button"
                  aria-current={current || undefined}
                  onClick={() => {
                    setSelected(supplier);
                    setDetailOpen(true);
                    window.scrollTo({ top: 0 });
                  }}
                  className={cn(
                    'flex w-full flex-col gap-1 px-4 py-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset',
                    current && 'lg:bg-muted lg:shadow-[inset_3px_0_0_var(--primary)]',
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-[15px] font-semibold break-words">
                      {supplier.name}
                    </span>
                    {supplier.openPriceChanges > 0 && (
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold',
                          DIFFERENCE_CHIP.none,
                        )}
                      >
                        {supplier.openPriceChanges} to review
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {[
                      `${supplier.priceCount} set ${supplier.priceCount === 1 ? 'price' : 'prices'}`,
                      supplier.phone,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {meta && meta.totalPages > 1 && (
          <div className="flex items-center justify-between gap-2 border-t p-3 text-sm">
            <span className="text-muted-foreground">
              Page {meta.page} of {meta.totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={meta.page <= 1 || query.isFetching}
                onClick={() => setPage(meta.page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={meta.page >= meta.totalPages || query.isFetching}
                onClick={() => setPage(meta.page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </section>
      <div className={cn('min-w-0', !detailOpen && 'max-lg:hidden')}>
        {selected ? (
          <SupplierDetails
            key={selected.id}
            supplier={selected}
            onItemPrices={onItemPrices}
            onBack={() => {
              setDetailOpen(false);
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
          rows && (
            <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              Add a supplier to keep its terms and price list here.
            </p>
          )
        )}
      </div>
      {creating && <SupplierForm onClose={closeCreate} />}
    </div>
  );
}
