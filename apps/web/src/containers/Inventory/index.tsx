'use client';

import type {
  InventoryBatch,
  InventoryItemStatusFilter,
  InventoryListItem,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { ClipboardCheck, Download, MoreHorizontal, Plus, Receipt, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactElement, useCallback, useEffect, useId, useState } from 'react';

import HubTabs from '@/components/HubTabs';
import { PageHeader, PageToolbar } from '@/components/PageHeader';
import { PAGE_ROOT } from '@/components/PageHeader/classes';
import { Button, buttonVariants } from '@/components/ui/button';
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
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import {
  useExportInventoryCsv,
  useInventoryItems,
  useInventoryItemSummary,
} from '@/services/api/requests/inventory';

import ActionSheet from './ActionSheet';
import {
  AdjustmentForm,
  ArchiveItemDialog,
  ItemForm,
  OpeningForm,
  WasteForm,
} from './catalog-forms';
import CsvImportForm from './csv-import-form';
import { InventoryDialog } from './form-controls';
import IngredientDetailPanel, { type PanelAction } from './IngredientDetailPanel';
import IngredientList from './IngredientList';
import { MovementList, PurchaseList, ReceiptList } from './inventory-lists';
import { primaryAction } from './inventory-view';
import { PriceChanges } from './PriceChanges';
import { PriceHistory } from './PriceHistory';
import { DocumentForm } from './purchase-forms';
import { SupplierView } from './SupplierView';

type View = 'stock' | 'purchases' | 'receipts' | 'suppliers' | 'prices';
type ItemDialog =
  | { type: 'create' | 'import' }
  | { type: 'edit' | 'open' | 'archive' | 'purchase' | 'history'; item: InventoryListItem }
  | { type: 'prices'; item: { id: string; name: string } }
  | { type: 'adjust'; item: InventoryListItem; reason?: string }
  | { type: 'waste'; item: InventoryListItem; batch?: InventoryBatch };

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;
/**
 * Pinned beside the list from `xl` up. Unlike STICKY_RAIL_XL it sits below the full-width toolbar
 * (11.25rem = 3.5rem header + 6.75rem hub tabs and view tabs + 1rem gap) rather than straight under
 * the app header, and it caps its height instead of fixing it, so the page's bottom padding can't
 * push it up.
 */
const DETAIL_RAIL =
  'xl:sticky xl:top-[11.25rem] xl:max-h-[calc(100svh_-_11.25rem_-_var(--mobile-bottom-bar-height,0px))] xl:self-start xl:overflow-y-auto xl:overscroll-contain';

/** The Stock view: ingredient list on the left, the selected ingredient's details on the right. */
function StockView({
  filter,
  onFilter,
  q,
  onSearch,
  search,
  onDialog,
}: {
  filter: InventoryItemStatusFilter;
  onFilter: (filter: InventoryItemStatusFilter) => void;
  q: string;
  onSearch: (q: string) => void;
  search: string;
  onDialog: (dialog: ItemDialog) => void;
}): ReactElement {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<InventoryListItem | null>(null);
  // Below `lg` the list and the detail are separate screens; this says which one is showing.
  const [detailOpen, setDetailOpen] = useState(false);
  const query = useInventoryItems({ page, pageSize: PAGE_SIZE, q: search, status: filter });
  const summary = useInventoryItemSummary(search);
  const rows = query.data?.data;
  const meta = query.data?.meta;

  useEffect(() => setPage(1), [search, filter]);
  useEffect(() => {
    if (meta && meta.page > Math.max(1, meta.totalPages)) setPage(Math.max(1, meta.totalPages));
  }, [meta]);
  // Keep the selection fresh from each new page; when a filter hides it, keep showing it.
  useEffect(() => {
    if (!rows || query.isPlaceholderData) return;
    setSelected((current) => {
      if (!current) return rows[0] ?? null;
      return rows.find(({ id }) => id === current.id) ?? current;
    });
  }, [rows, query.isPlaceholderData]);

  const onAction = (action: PanelAction, batch?: InventoryBatch): void => {
    if (!selected) return;
    const item = selected;
    switch (action) {
      case 'primary':
        switch (primaryAction(item)) {
          case 'restore':
          case 'setup':
            return onDialog({ type: 'edit', item });
          case 'opening':
            return onDialog({ type: 'open', item });
          case 'recount':
            return onDialog({ type: 'adjust', item, reason: 'Recount' });
          case 'waste':
            return onDialog({ type: 'waste', item, batch });
          case 'purchase':
            return onDialog({ type: 'purchase', item });
        }
        return;
      case 'adjust':
        return onDialog({ type: 'adjust', item });
      case 'waste':
        return onDialog({ type: 'waste', item });
      default:
        return onDialog({ type: action, item });
    }
  };

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <div className={cn('min-w-0', detailOpen && 'max-lg:hidden')}>
        <IngredientList
          filter={filter}
          onFilter={onFilter}
          q={q}
          onSearch={onSearch}
          onPage={setPage}
          query={query}
          summary={summary.data}
          selectedId={selected?.id ?? null}
          onSelect={(item) => {
            setSelected(item);
            setDetailOpen(true);
            window.scrollTo({ top: 0 });
          }}
        />
      </div>
      <div className={cn(DETAIL_RAIL, !detailOpen && 'max-lg:hidden')}>
        {selected ? (
          <IngredientDetailPanel
            item={selected}
            onAction={onAction}
            onBack={() => {
              setDetailOpen(false);
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
          query.data && (
            <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              Select an ingredient to see its stock, batches and history.
            </p>
          )
        )}
      </div>
    </div>
  );
}

export default function Inventory(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.INVENTORY_MANAGE]);
  const { can } = usePermissions();
  const idBase = useId();
  const router = useRouter();
  const [actionsOpen, setActionsOpen] = useState(false);
  const [view, setView] = useState<View>('stock');
  const [filter, setFilter] = useState<InventoryItemStatusFilter>('ACTIVE');
  const [q, setQ] = useState('');
  const search = useDebouncedValue(q.trim(), SEARCH_DEBOUNCE_MS);
  const [dialog, setDialog] = useState<ItemDialog>();
  const close = useCallback(() => setDialog(undefined), []);
  const { mutateAsync: exportCsv, isPending: exporting } = useExportInventoryCsv();
  const summary = useInventoryItemSummary('', allowed).data;
  const openOrders = summary?.openPurchaseOrders ?? 0;
  const openPrices = summary?.openPriceChanges ?? 0;
  const showPrices = useCallback(
    (item: { id: string; name: string }) => setDialog({ type: 'prices', item }),
    [],
  );

  if (!allowed) return null;

  const views = [
    { value: 'stock', label: 'Stock' },
    {
      value: 'purchases',
      label: openOrders > 0 ? `Purchase orders · ${openOrders} open` : 'Purchase orders',
    },
    { value: 'receipts', label: 'Goods receipts' },
    { value: 'suppliers', label: 'Suppliers' },
    { value: 'prices', label: openPrices > 0 ? `Price changes · ${openPrices}` : 'Price changes' },
  ] as const;

  return (
    <div className={`${PAGE_ROOT} gap-4 lg:gap-5`}>
      <PageHeader
        title="Inventory"
        actions={
          <>
            <Button
              variant="outline"
              size="icon-sm"
              className="lg:hidden"
              aria-label="Inventory actions"
              onClick={() => setActionsOpen(true)}
            >
              <MoreHorizontal aria-hidden />
            </Button>
            <div className="flex items-center gap-2 max-lg:hidden">
              {can(Permission.STOCK_COUNT_WRITE) && (
                <Link
                  href="/inventory/stock-count"
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  <ClipboardCheck aria-hidden />
                  Stock count
                </Link>
              )}
              {can(Permission.INVENTORY_SCAN_INVOICE) && (
                <Link
                  href="/inventory/scan-invoice"
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  data-tour="inventory-scan"
                >
                  <Receipt aria-hidden />
                  Scan invoice
                </Link>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button variant="outline" size="sm" disabled={exporting}>
                      <Download aria-hidden />
                      {exporting ? 'Exporting…' : 'Import / Export'}
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuItem onClick={() => setDialog({ type: 'import' })}>
                    <Upload aria-hidden /> Import CSV
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={async () => {
                      try {
                        await exportCsv({ q: search, status: filter });
                      } catch {
                        // The request hook displays the error.
                      }
                    }}
                  >
                    <Download aria-hidden /> Export CSV (current filter)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button size="sm" onClick={() => setDialog({ type: 'create' })}>
                <Plus aria-hidden /> New ingredient
              </Button>
            </div>
          </>
        }
      />

      <PageToolbar tabs={<HubTabs hub="inventory" />}>
        <SegmentedControl
          idBase={idBase}
          data-tour="inventory-views"
          aria-label="Inventory views"
          options={views}
          value={view}
          onChange={setView}
          className="self-start max-lg:w-full max-lg:overflow-x-auto max-lg:[scrollbar-width:none] lg:flex-wrap"
        />
      </PageToolbar>

      <div
        role="tabpanel"
        id={segmentedPanelId(idBase, view)}
        aria-labelledby={segmentedTabId(idBase, view)}
      >
        {view === 'stock' && (
          <StockView
            filter={filter}
            onFilter={setFilter}
            q={q}
            onSearch={setQ}
            search={search}
            onDialog={setDialog}
          />
        )}
        {view === 'purchases' && <PurchaseList />}
        {view === 'receipts' && <ReceiptList />}
        {view === 'suppliers' && <SupplierView onItemPrices={showPrices} />}
        {view === 'prices' && <PriceChanges openCount={openPrices} onItemPrices={showPrices} />}
      </div>

      {dialog?.type === 'create' && <ItemForm onClose={close} />}
      {dialog?.type === 'import' && <CsvImportForm onClose={close} />}
      {dialog?.type === 'edit' && <ItemForm item={dialog.item} onClose={close} />}
      {dialog?.type === 'open' && <OpeningForm item={dialog.item} onClose={close} />}
      {dialog?.type === 'adjust' && (
        <AdjustmentForm item={dialog.item} defaultReason={dialog.reason} onClose={close} />
      )}
      {dialog?.type === 'waste' && (
        <WasteForm item={dialog.item} batch={dialog.batch} onClose={close} />
      )}
      {dialog?.type === 'archive' && dialog.item.baseUnit && (
        <ArchiveItemDialog
          item={{ ...dialog.item, baseUnit: dialog.item.baseUnit }}
          onClose={close}
        />
      )}
      {dialog?.type === 'purchase' && (
        <DocumentForm mode="purchase" initialStockItemId={dialog.item.id} onClose={close} />
      )}
      {dialog?.type === 'history' && (
        <InventoryDialog
          wide
          title="Movement history"
          description={dialog.item.name}
          onClose={close}
        >
          <MovementList item={dialog.item} />
        </InventoryDialog>
      )}
      {dialog?.type === 'prices' && (
        <InventoryDialog
          wide
          title={dialog.item.name}
          description="Prices paid and set, before GST"
          onClose={close}
        >
          <PriceHistory stockItemId={dialog.item.id} />
        </InventoryDialog>
      )}
      <ActionSheet
        open={actionsOpen}
        onOpenChange={setActionsOpen}
        title="Inventory actions"
        actions={[
          {
            label: 'New ingredient',
            icon: <Plus />,
            onSelect: () => setDialog({ type: 'create' }),
          },
          ...(can(Permission.STOCK_COUNT_WRITE)
            ? [
                {
                  label: 'Stock count',
                  icon: <ClipboardCheck />,
                  onSelect: () => router.push('/inventory/stock-count'),
                },
              ]
            : []),
          ...(can(Permission.INVENTORY_SCAN_INVOICE)
            ? [
                {
                  label: 'Scan invoice',
                  icon: <Receipt />,
                  onSelect: () => router.push('/inventory/scan-invoice'),
                },
              ]
            : []),
          { label: 'Import CSV', icon: <Upload />, onSelect: () => setDialog({ type: 'import' }) },
          {
            label: exporting ? 'Exporting…' : 'Export CSV (current filter)',
            icon: <Download />,
            disabled: exporting,
            onSelect: () => {
              exportCsv({ q: search, status: filter }).catch(() => {
                // The request hook displays the error.
              });
            },
          },
        ]}
      />
    </div>
  );
}
