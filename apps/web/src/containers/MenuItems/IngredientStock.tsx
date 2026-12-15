'use client';

import type { MenuItemStock, MenuItemStockLine, Unit } from '@rms/api-contract';
import { cn } from 'cn';
import { Loader2 } from 'lucide-react';
import type { ReactElement } from 'react';

import { useMenuItemStock } from '@/services/api/requests/menu-items';

const UNIT_SHORT: Record<Unit, string> = { G: 'g', KG: 'kg', ML: 'ml', L: 'l', UNIT: 'unit' };

const amount = (value: number): string =>
  new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);

/** Stock in its base unit, shown in kg / l once it reaches a thousand. */
export function formatBaseQuantity(value: string, baseUnit: MenuItemStockLine['baseUnit']): string {
  const n = Number(value);
  if (baseUnit === 'G') return Math.abs(n) >= 1000 ? `${amount(n / 1000)} kg` : `${amount(n)} g`;
  if (baseUnit === 'ML') return Math.abs(n) >= 1000 ? `${amount(n / 1000)} l` : `${amount(n)} ml`;
  return `${amount(n)} ${n === 1 ? 'unit' : 'units'}`;
}

/** Panel section (REST-152): each ingredient, how much a portion uses and the stock on hand. */
export default function IngredientStock({ itemId }: { itemId: string }): ReactElement {
  const stock = useMenuItemStock(itemId, true);

  return (
    <section aria-labelledby="panel-item-stock" className="mx-5 mb-4 flex flex-col gap-1.5">
      <h3 id="panel-item-stock" className="text-sm font-medium">
        Ingredients &amp; stock
      </h3>
      {stock.isPending ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading ingredients…
        </p>
      ) : stock.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Unable to load ingredients.{' '}
          <button type="button" className="underline" onClick={() => stock.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <StockBody data={stock.data} />
      )}
    </section>
  );
}

function StockBody({ data }: { data: MenuItemStock }): ReactElement {
  if (!data.recipeRequired) {
    return (
      <p className="text-sm text-muted-foreground">
        A combo: stock comes off through its dishes&apos; own recipes.
      </p>
    );
  }
  if (data.lines.length === 0) {
    return (
      <p className="text-sm text-amber-800">No recipe yet, so stock can&apos;t be worked out.</p>
    );
  }
  const limiting = data.lines.find((line) => line.stockItemId === data.limitingStockItemId);

  return (
    <>
      {data.stockVisible && data.portions !== null && (
        <p
          className={cn(
            'rounded-md px-3 py-2 text-sm',
            data.portions === 0 ? 'bg-red-50 text-red-800' : 'bg-muted',
          )}
        >
          <b>
            {data.portions === 0
              ? 'Out of stock for this dish'
              : `Can make ~${amount(data.portions)} ${data.portions === 1 ? 'portion' : 'portions'}`}
          </b>
          {limiting && <span className="text-muted-foreground"> · limited by {limiting.name}</span>}
        </p>
      )}
      <ul className="divide-y overflow-hidden rounded-lg border text-sm">
        {data.lines.map((line) => (
          <li key={line.stockItemId} className="flex items-start gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  'truncate font-medium',
                  line.stockItemId === data.limitingStockItemId && 'text-primary',
                )}
              >
                {line.name}
              </p>
              <p className="text-xs text-muted-foreground">
                {amount(Number(line.quantity))} {UNIT_SHORT[line.unit]} a portion
                {Number(line.bufferPct) > 0 && ` + ${amount(Number(line.bufferPct))}% buffer`}
              </p>
            </div>
            {data.stockVisible && <StockFigure line={line} />}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {data.stockVisible
          ? `${data.lines.length} ${data.lines.length === 1 ? 'ingredient' : 'ingredients'}. Portions count the prep-waste buffer, so they err on the low side.`
          : `${data.lines.length} ${data.lines.length === 1 ? 'ingredient' : 'ingredients'}. Stock levels need stock access.`}
      </p>
    </>
  );
}

function StockFigure({ line }: { line: MenuItemStockLine }): ReactElement {
  if (!line.opened) {
    return <span className="text-right text-xs font-medium text-amber-800">No opening stock</span>;
  }
  const out = line.portions === 0;
  return (
    <div className="text-right">
      <p
        className={cn(
          'font-medium whitespace-nowrap tabular-nums',
          out ? 'text-red-700' : line.lowStock && 'text-amber-800',
        )}
      >
        {line.currentStock !== null ? formatBaseQuantity(line.currentStock, line.baseUnit) : '—'}
      </p>
      <p className="text-xs whitespace-nowrap text-muted-foreground">
        {out
          ? 'Out'
          : line.portions !== null
            ? `~${amount(line.portions)} ${line.portions === 1 ? 'portion' : 'portions'}${line.lowStock ? ' · low' : ''}`
            : line.lowStock
              ? 'Low'
              : ''}
      </p>
    </div>
  );
}
