'use client';

import type {
  InventoryItem,
  InventoryMovementQuery,
  InventoryPurchase,
  InventoryPurchaseQuery,
  InventoryReceipt,
  InventorySupplier,
  InventorySupplierQuery,
} from '@rms/api-contract';
import type { Paginated } from '@rms/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { type ReactElement, type ReactNode, useCallback, useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useInventoryMovements,
  useInventoryPurchases,
  useInventoryReceipts,
  useInventorySuppliers,
} from '@/services/api/requests/inventory';

import { SupplierForm } from './catalog-forms';
import { InventoryInput, InventorySelect, localDate, withUnit } from './form-controls';
import { MOVEMENT_LABELS } from './inventory-view';
import { DocumentForm, PurchaseDetails, ReceiptDetails } from './purchase-forms';

const PAGE_SIZE = 20;

function useListFilters<Status extends string>(initial: Status) {
  const form = useForm({ defaultValues: { page: 1, q: '', status: String(initial), search: '' } });
  const { control, register, setValue, getValues } = form;
  const [page, status, q] = useWatch({ control, name: ['page', 'status', 'q'] });
  const setPage = useCallback((value: number) => setValue('page', value), [setValue]);
  return {
    page,
    status: status as Status,
    q,
    setPage,
    search: register('search'),
    select: register('status', { onChange: () => setValue('page', 1) }),
    applySearch: form.handleSubmit(() => {
      setValue('q', getValues('search').trim());
      setPage(1);
    }),
  };
}

function InventoryTable<T>({
  query,
  columns,
  render,
  empty,
  caption,
  setPage,
}: {
  query: UseQueryResult<Paginated<T>>;
  columns: string[];
  render: (row: T) => ReactElement;
  empty: string;
  caption: string;
  setPage: (page: number) => void;
}): ReactElement {
  const meta = query.data?.meta;
  useEffect(() => {
    if (meta && meta.page > Math.max(1, meta.totalPages)) setPage(Math.max(1, meta.totalPages));
  }, [meta, setPage]);

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      {query.isPending && (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Loading {caption.toLowerCase()}…
        </p>
      )}
      {query.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">
          <span>{getApiErrorMessage(query.error, `Unable to load ${caption.toLowerCase()}.`)}</span>
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Retry
          </Button>
        </div>
      )}
      {query.data && !query.isError && (
        <>
          <Table aria-label={caption}>
            <TableHeader className="bg-muted/50">
              <TableRow>
                {columns.map((column) => (
                  <TableHead key={column} scope="col" className="px-4">
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.data.map(render)}
              {query.data.data.length === 0 && (
                <TableRow>
                  <TableCell colSpan={columns.length} className="p-6 text-sm text-muted-foreground">
                    {empty}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {meta && meta.total > PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-3 text-sm">
              <span className="text-muted-foreground">
                Page {meta.page} of {meta.totalPages} · {meta.total} records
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
        </>
      )}
    </div>
  );
}

function Badge({
  children,
  attention = false,
}: {
  children: ReactNode;
  attention?: boolean;
}): ReactElement {
  return (
    <span
      className={
        attention
          ? 'inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200'
          : 'inline-block rounded-full bg-muted px-2 py-0.5 text-xs font-medium'
      }
    >
      {children}
    </span>
  );
}

export function MovementList({
  item,
  onClear,
}: {
  item?: InventoryItem;
  /** Shows a button that drops the ingredient filter; leave out to keep it fixed. */
  onClear?: () => void;
}): ReactElement {
  const filters = useListFilters<NonNullable<InventoryMovementQuery['kind']> | ''>('');
  const query = useInventoryMovements({
    page: filters.page,
    pageSize: PAGE_SIZE,
    kind: filters.status || undefined,
    stockItemId: item?.id,
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <InventorySelect
          label="Movement type"
          options={[
            { value: '', label: 'All movements' },
            ...Object.entries(MOVEMENT_LABELS).map(([value, label]) => ({ value, label })),
          ]}
          {...filters.select}
        />
        {item && onClear && (
          <Button
            variant="outline"
            onClick={() => {
              filters.setPage(1);
              onClear();
            }}
          >
            Clear ingredient filter: {item.name}
          </Button>
        )}
      </div>
      <InventoryTable
        query={query}
        setPage={filters.setPage}
        caption="Movement history"
        empty="No stock movements found."
        columns={[
          'When',
          'Ingredient',
          'Type',
          'Change',
          'Unit cost',
          'Batch',
          'Reason',
          'Recorded by',
        ]}
        render={(movement) => (
          <TableRow key={movement.id}>
            <TableCell className="px-4">{localDate(movement.createdAt)}</TableCell>
            <TableCell className="px-4 font-medium">{movement.stockItem.name}</TableCell>
            <TableCell className="px-4">
              <Badge>{MOVEMENT_LABELS[movement.kind]}</Badge>
            </TableCell>
            <TableCell className="px-4 tabular-nums">
              {Number(movement.quantity) > 0 && '+'}
              {withUnit(movement.quantity, movement.stockItem.baseUnit)}
            </TableCell>
            <TableCell className="px-4 tabular-nums">{movement.unitCost ?? '—'}</TableCell>
            <TableCell className="px-4 whitespace-normal break-all">
              {movement.batchNumber ?? '—'}
            </TableCell>
            <TableCell className="max-w-64 px-4 whitespace-normal break-words">
              {movement.reason}
            </TableCell>
            <TableCell className="px-4">{movement.actorName}</TableCell>
          </TableRow>
        )}
      />
    </div>
  );
}

export function SupplierList(): ReactElement {
  const filters = useListFilters<InventorySupplierQuery['status']>('ACTIVE');
  const query = useInventorySuppliers({
    page: filters.page,
    pageSize: PAGE_SIZE,
    q: filters.q,
    status: filters.status,
  });
  const [dialog, setDialog] = useState<{ supplier?: InventorySupplier }>();
  const close = useCallback(() => setDialog(undefined), []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form
          className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-end sm:gap-2"
          onSubmit={filters.applySearch}
        >
          <InventoryInput
            label="Find supplier"
            placeholder="Supplier name"
            maxLength={150}
            {...filters.search}
          />
          <div className="w-full sm:w-52">
            <InventorySelect
              label="Show"
              options={[
                { value: 'ACTIVE', label: 'Active suppliers' },
                { value: 'ARCHIVED', label: 'Archived suppliers' },
              ]}
              {...filters.select}
            />
          </div>
          <Button type="submit" variant="outline" className="w-full sm:w-auto">
            Search
          </Button>
        </form>
        <Button className="w-full sm:w-auto" onClick={() => setDialog({})}>
          <Plus /> New supplier
        </Button>
      </div>
      <InventoryTable
        query={query}
        setPage={filters.setPage}
        caption="Suppliers"
        empty="No suppliers found."
        columns={['Supplier', 'Contact', 'Email', 'Phone', 'Status', 'Actions']}
        render={(supplier) => (
          <TableRow key={supplier.id}>
            <TableCell className="px-4 font-medium">{supplier.name}</TableCell>
            <TableCell className="px-4">{supplier.contactName || '—'}</TableCell>
            <TableCell className="px-4">{supplier.email || '—'}</TableCell>
            <TableCell className="px-4">{supplier.phone || '—'}</TableCell>
            <TableCell className="px-4">
              <Badge>{supplier.isActive ? 'Active' : 'Archived'}</Badge>
            </TableCell>
            <TableCell className="px-4">
              <Button variant="ghost" size="sm" onClick={() => setDialog({ supplier })}>
                Edit
              </Button>
            </TableCell>
          </TableRow>
        )}
      />
      {dialog && <SupplierForm supplier={dialog.supplier} onClose={close} />}
    </div>
  );
}

const purchaseLabels: Record<InventoryPurchase['status'], string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PARTIALLY_RECEIVED: 'Partially received',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
};
type PurchaseDialog =
  { type: 'create' } | { type: 'details' | 'receive'; purchase: InventoryPurchase };

export function PurchaseList(): ReactElement {
  const filters = useListFilters<NonNullable<InventoryPurchaseQuery['status']> | ''>('');
  const query = useInventoryPurchases({
    page: filters.page,
    pageSize: PAGE_SIZE,
    status: filters.status || undefined,
  });
  const [dialog, setDialog] = useState<PurchaseDialog>();
  const close = useCallback(() => setDialog(undefined), []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full sm:w-52">
          <InventorySelect
            label="Status"
            options={[
              { value: '', label: 'All orders' },
              ...Object.entries(purchaseLabels).map(([value, label]) => ({ value, label })),
            ]}
            {...filters.select}
          />
        </div>
        <Button className="w-full sm:w-auto" onClick={() => setDialog({ type: 'create' })}>
          <Plus /> New purchase order
        </Button>
      </div>
      <InventoryTable
        query={query}
        setPage={filters.setPage}
        caption="Purchase orders"
        empty="No purchase orders found."
        columns={['Order', 'Supplier', 'Status', 'Expected delivery', 'Created', 'Actions']}
        render={(purchase) => (
          <TableRow key={purchase.id}>
            <TableCell className="px-4 font-medium">PO-{purchase.number}</TableCell>
            <TableCell className="px-4">{purchase.supplier.name}</TableCell>
            <TableCell className="px-4">
              <Badge>{purchaseLabels[purchase.status]}</Badge>
            </TableCell>
            <TableCell className="px-4">{purchase.expectedDate ?? '—'}</TableCell>
            <TableCell className="px-4">{localDate(purchase.createdAt)}</TableCell>
            <TableCell className="px-4">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog({ type: 'details', purchase })}
              >
                View order
              </Button>
            </TableCell>
          </TableRow>
        )}
      />
      {dialog?.type === 'create' && <DocumentForm mode="purchase" onClose={close} />}
      {dialog?.type === 'details' && (
        <PurchaseDetails
          purchase={dialog.purchase}
          onClose={close}
          onReceive={() => setDialog({ type: 'receive', purchase: dialog.purchase })}
        />
      )}
      {dialog?.type === 'receive' && (
        <DocumentForm mode="receipt" purchase={dialog.purchase} onClose={close} />
      )}
    </div>
  );
}

export function ReceiptList(): ReactElement {
  const filters = useListFilters('');
  const query = useInventoryReceipts({ page: filters.page, pageSize: PAGE_SIZE });
  const [dialog, setDialog] = useState<{ receipt?: InventoryReceipt }>();
  const close = useCallback(() => setDialog(undefined), []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end">
        <Button onClick={() => setDialog({})}>
          <Plus /> Record direct receipt
        </Button>
      </div>
      <InventoryTable
        query={query}
        setPage={filters.setPage}
        caption="Goods receipts"
        empty="No goods receipts found."
        columns={['Receipt', 'Supplier', 'Purchase order', 'Received', 'Actions']}
        render={(receipt) => (
          <TableRow key={receipt.id}>
            <TableCell className="px-4 font-medium">GRN-{receipt.number}</TableCell>
            <TableCell className="px-4">{receipt.supplier.name}</TableCell>
            <TableCell className="px-4">
              {receipt.purchaseOrder ? `PO-${receipt.purchaseOrder.number}` : 'Direct'}
            </TableCell>
            <TableCell className="px-4">{localDate(receipt.createdAt)}</TableCell>
            <TableCell className="px-4">
              <Button size="sm" variant="outline" onClick={() => setDialog({ receipt })}>
                View receipt
              </Button>
            </TableCell>
          </TableRow>
        )}
      />
      {dialog?.receipt && <ReceiptDetails receipt={dialog.receipt} onClose={close} />}
      {dialog && !dialog.receipt && <DocumentForm mode="receipt" onClose={close} />}
    </div>
  );
}
