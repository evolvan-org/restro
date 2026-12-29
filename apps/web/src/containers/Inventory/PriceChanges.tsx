'use client';

import { convertSupplyPrice, displaySupplyPrice, type PriceChange } from '@rms/api-contract';
import { type ReactElement, useCallback, useId, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  SegmentedControl,
  segmentedPanelId,
  segmentedTabId,
} from '@/components/ui/segmented-control';
import { TableCell, TableRow } from '@/components/ui/table';
import { useInventoryCommand, usePriceChanges } from '@/services/api/requests/inventory';

import { localDate } from './form-controls';
import { InventoryTable, RecordCard } from './inventory-lists';
import { formatRupees, formatSupplyPrice } from './inventory-view';
import { PriceDifferenceChip, SetPriceForm } from './supplier-price-forms';

const PAGE_SIZE = 20;

/** Deliveries billed at a different price from the set price, to accept or keep. */
export function PriceChanges({
  openCount,
  onItemPrices,
}: {
  openCount: number;
  onItemPrices: (item: { id: string; name: string }) => void;
}): ReactElement {
  const idBase = useId();
  const [status, setStatus] = useState<'OPEN' | 'ALL'>('OPEN');
  const [page, setPage] = useState(1);
  const [other, setOther] = useState<PriceChange>();
  const closeOther = useCallback(() => setOther(undefined), []);
  const query = usePriceChanges({ page, pageSize: PAGE_SIZE, status });
  const { mutate: review, isPending } = useInventoryCommand();

  function decide(row: PriceChange, action: 'ACCEPT' | 'KEEP', price: string): void {
    review(
      { type: 'reviewPriceChange', receiptLineId: row.receiptLineId, input: { action } },
      {
        onSuccess: () =>
          toast.success(
            action === 'ACCEPT'
              ? `Set price for ${row.stockItem.name} is now ${price}`
              : `Set price for ${row.stockItem.name} stays ${price}`,
          ),
      },
    );
  }

  function actions(row: PriceChange): ReactElement {
    if (row.review !== 'OPEN') {
      return (
        <span className="text-sm text-muted-foreground">
          {row.review === 'KEPT' ? 'Kept set price' : 'Accepted'}
          {row.reviewedBy && ` · ${row.reviewedBy}`}
        </span>
      );
    }
    const paid = row.setPrice
      ? convertSupplyPrice(row.paid, displaySupplyPrice(row.setPrice))
      : displaySupplyPrice(row.paid);
    // A free delivery can't become the set price.
    const canAccept = Number(paid.unitCost) > 0;
    return (
      <div className="flex flex-wrap gap-2 max-lg:[&>button]:h-11 max-lg:[&>button]:flex-1">
        {canAccept && (
          <Button
            size="sm"
            disabled={isPending}
            onClick={() => decide(row, 'ACCEPT', formatSupplyPrice(paid))}
          >
            {row.setPrice ? 'Accept' : 'Set'} {formatRupees(Number(paid.unitCost))}
          </Button>
        )}
        {row.setPrice ? (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => row.setPrice && decide(row, 'KEEP', formatSupplyPrice(row.setPrice))}
          >
            Keep {formatRupees(Number(displaySupplyPrice(row.setPrice).unitCost))}
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={isPending} onClick={() => setOther(row)}>
            Other price
          </Button>
        )}
      </div>
    );
  }

  const itemButton = (row: PriceChange) => (
    <button
      type="button"
      className="rounded text-left font-semibold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={() => onItemPrices(row.stockItem)}
    >
      {row.stockItem.name}
    </button>
  );
  const received = (row: PriceChange) => `GRN-${row.receiptNumber} · ${localDate(row.receivedAt)}`;
  const setPrice = (row: PriceChange) => (row.setPrice ? formatSupplyPrice(row.setPrice) : '—');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Deliveries billed at a different price from the set price. Stock is already saved at the
          price paid. Prices are before GST.
        </p>
        <SegmentedControl
          idBase={idBase}
          aria-label="Price changes shown"
          options={
            [
              { value: 'OPEN', label: `To review (${openCount})` },
              { value: 'ALL', label: 'All' },
            ] as const
          }
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </div>
      <div
        role="tabpanel"
        id={segmentedPanelId(idBase, status)}
        aria-labelledby={segmentedTabId(idBase, status)}
      >
        <InventoryTable
          query={query}
          setPage={setPage}
          caption="Price changes"
          empty={
            status === 'OPEN'
              ? 'Nothing to review. Every delivery matches its set price.'
              : 'No price changes yet.'
          }
          columns={['Ingredient', 'Supplier', 'Set price', 'Paid', 'Difference', 'Review']}
          renderCard={(row) => (
            <RecordCard
              key={row.receiptLineId}
              title={itemButton(row)}
              subtitle={`${row.supplier.name} · ${received(row)}`}
              badge={<PriceDifferenceChip setPrice={row.setPrice} difference={row.difference} />}
              fields={[
                ['Set price', setPrice(row)],
                ['Paid', formatSupplyPrice(row.paid)],
              ]}
            >
              {actions(row)}
            </RecordCard>
          )}
          render={(row) => (
            <TableRow key={row.receiptLineId}>
              <TableCell className="px-4 whitespace-normal">{itemButton(row)}</TableCell>
              <TableCell className="px-4 whitespace-normal">
                {row.supplier.name}
                <span className="block text-xs text-muted-foreground">{received(row)}</span>
              </TableCell>
              <TableCell className="px-4 tabular-nums">{setPrice(row)}</TableCell>
              <TableCell className="px-4 font-semibold tabular-nums">
                {formatSupplyPrice(row.paid)}
              </TableCell>
              <TableCell className="px-4">
                <PriceDifferenceChip setPrice={row.setPrice} difference={row.difference} />
              </TableCell>
              <TableCell className="px-4">{actions(row)}</TableCell>
            </TableRow>
          )}
        />
      </div>
      {other?.stockItem.baseUnit && (
        <SetPriceForm
          supplier={other.supplier}
          stockItem={{ ...other.stockItem, baseUnit: other.stockItem.baseUnit }}
          initial={other.paid}
          receiptLineId={other.receiptLineId}
          onClose={closeOther}
        />
      )}
    </div>
  );
}
