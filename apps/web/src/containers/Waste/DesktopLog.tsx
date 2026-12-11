'use client';

import { cn } from 'cn';
import { Check, ChevronLeft, ImageUp, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';

import PhotoSourceMenu from './PhotoSourceMenu';
import type { CatalogEntry, WasteLogForm } from './useWasteLogForm';
import {
  EstimateNotice,
  PortionField,
  QuantityField,
  ReasonField,
  ResultSummary,
  SubmitButton,
} from './waste-log-parts';
import { DeductionList, rupees } from './waste-ui';

const FILTERS = [
  { value: 'ALL', label: 'All' },
  { value: 'DISH', label: 'Dishes' },
  { value: 'INGREDIENT', label: 'Ingredients' },
] as const;

function Panel({
  step,
  title,
  done,
  children,
  className,
}: {
  step: number;
  title: string;
  done: boolean;
  children: React.ReactNode;
  className?: string;
}): ReactElement {
  return (
    <section className={cn('flex min-h-0 flex-col rounded-xl border bg-card', className)}>
      <h2 className="flex items-center gap-2.5 border-b px-5 py-3.5 font-medium">
        <span
          className={cn(
            'flex size-6 items-center justify-center rounded-full text-xs font-semibold',
            done ? 'bg-emerald-600 text-white' : 'bg-primary text-primary-foreground',
          )}
          aria-hidden
        >
          {done ? <Check className="size-3.5" /> : step}
        </span>
        {title}
      </h2>
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-5">{children}</div>
    </section>
  );
}

/**
 * PC layout for logging waste: everything on one page in three panels — the proof photo (drop or
 * upload), what was wasted (search and pick), and quantity, reason and the estimate.
 */
export default function DesktopLog({ form }: { form: WasteLogForm }): ReactElement {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('ALL');
  const [dragging, setDragging] = useState(false);
  const { photo, picked, result } = form;
  const query = form.search.trim().toLowerCase();
  const entries: CatalogEntry[] = form.catalog
    .filter((entry) => filter === 'ALL' || entry.kind === filter)
    .filter((entry) => !query || entry.name.toLowerCase().includes(query))
    .sort((a, b) => (query ? 0 : b.recent - a.recent));
  const pickedKey = picked
    ? picked.kind === 'DISH'
      ? `d-${picked.dish.id}`
      : `i-${picked.ingredient.id}`
    : null;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link
            href="/waste"
            aria-label="Back to Waste"
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
          >
            <ChevronLeft aria-hidden />
          </Link>
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Log waste</h1>
            <ContextualHelp topic="Waste quantity and reason">
              {
                'Enter the quantity actually wasted and choose the reason so it appears in the right reporting category.'
              }
            </ContextualHelp>
            <p className="text-sm text-muted-foreground">
              Add the photo, pick what was wasted, then the quantity and reason.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:h-[calc(100dvh-13rem)] lg:min-h-[560px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1.1fr)]">
        {/* 1. Photo */}
        <Panel step={1} title="Proof photo" done={Boolean(photo)}>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void form.onPhoto(event.dataTransfer.files[0]);
            }}
            className={cn(
              'relative flex min-h-64 flex-1 flex-col items-center justify-center gap-3 overflow-hidden rounded-lg border-2 border-dashed p-4 text-center transition-colors',
              dragging ? 'border-primary bg-muted' : 'border-input',
              photo && 'border-solid border-transparent p-0',
            )}
          >
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview
              <img
                src={photo.url}
                alt="Waste photo"
                className="absolute inset-0 size-full object-cover"
              />
            ) : (
              <>
                <ImageUp className="size-8 text-muted-foreground" aria-hidden />
                <div className="text-sm font-medium">
                  {form.preparing ? 'Preparing photo…' : 'Drop a photo here'}
                </div>
                <div className="text-xs text-muted-foreground">
                  JPEG, PNG, WebP or HEIC. Every entry needs one photo.
                </div>
              </>
            )}
          </div>
          {form.photoError && (
            <p role="alert" className="text-sm text-destructive">
              {form.photoError}
            </p>
          )}
          <div className="flex gap-2">
            <PhotoSourceMenu
              align="start"
              onFile={(file) => void form.onPhoto(file)}
              trigger={
                <Button variant="outline" className="flex-1" disabled={form.preparing}>
                  <ImageUp aria-hidden />
                  {photo ? 'Replace photo' : 'Upload picture'}
                </Button>
              }
            />
            {photo && (
              <Button variant="ghost" aria-label="Remove photo" onClick={() => form.setPhoto(null)}>
                <Trash2 aria-hidden />
              </Button>
            )}
          </div>
        </Panel>

        {/* 2. Item */}
        <Panel step={2} title="What was wasted?" done={Boolean(picked)}>
          <label className="relative block">
            <span className="sr-only">Search dishes and ingredients</span>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={form.search}
              onChange={(event) => form.setSearch(event.target.value)}
              placeholder="Search dishes and ingredients"
              className="pl-9"
            />
          </label>
          <div className="flex gap-1" role="group" aria-label="Show">
            {FILTERS.map((option) => (
              <Button
                key={option.value}
                size="sm"
                variant={filter === option.value ? 'secondary' : 'ghost'}
                aria-pressed={filter === option.value}
                onClick={() => setFilter(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <ul className="min-h-64 flex-1 overflow-y-auto rounded-lg border">
            {form.options.isLoading && (
              <li className="p-4 text-sm text-muted-foreground">Loading…</li>
            )}
            {!form.options.isLoading && entries.length === 0 && (
              <li className="p-4 text-sm text-muted-foreground">Nothing matches.</li>
            )}
            {entries.map((entry) => {
              const selected = entry.key === pickedKey;
              return (
                <li key={entry.key} className="border-b last:border-0">
                  <button
                    type="button"
                    disabled={Boolean(entry.disabled) || Boolean(result)}
                    aria-pressed={selected}
                    onClick={() => form.pick(entry.pick)}
                    className={cn(
                      'flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-muted/60 focus-visible:bg-muted disabled:opacity-60',
                      selected && 'bg-muted',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{entry.name}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {entry.disabled ?? entry.detail}
                      </div>
                    </div>
                    {entry.recent > 0 && !selected && (
                      <span className="text-[11px] text-muted-foreground">Frequent</span>
                    )}
                    {selected && <Check className="size-4" aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>

        {/* 3. Quantity, reason, estimate — or the result */}
        <Panel
          step={3}
          title={result ? 'Logged' : 'Quantity and reason'}
          done={Boolean(result)}
          className="lg:overflow-hidden"
        >
          {result ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 overflow-y-auto">
                <ResultSummary result={result} />
              </div>
              <div className="flex gap-2 pt-4">
                <Button className="flex-1" onClick={form.reset}>
                  Log another
                </Button>
                <Link
                  href="/waste/log"
                  className={cn(buttonVariants({ variant: 'outline' }), 'flex-1')}
                >
                  Open waste log
                </Link>
              </div>
            </div>
          ) : !picked ? (
            <p className="m-auto max-w-56 text-center text-sm text-muted-foreground">
              Pick a dish or an ingredient to enter the quantity and reason.
            </p>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-5 overflow-y-auto pr-1">
                <div>
                  <div className="text-lg font-semibold">
                    {picked.kind === 'DISH' ? picked.dish.name : picked.ingredient.name}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {picked.kind === 'DISH'
                      ? `Dish${picked.dish.portionCost ? ` · ${rupees(picked.dish.portionCost)} a portion` : ''} · deducts each recipe ingredient`
                      : 'Ingredient'}
                  </div>
                </div>
                <PortionField form={form} compact />
                <QuantityField form={form} compact />
                <ReasonField form={form} compact />
                {form.estimate && form.request && form.estimate.lines.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Will deduct
                    </h3>
                    <DeductionList lines={form.estimate.lines} />
                  </div>
                )}
              </div>
              <div className="space-y-2 border-t pt-4">
                <EstimateNotice form={form} />
                {!photo && (
                  <p className="text-center text-[13px] text-amber-800">
                    Add the proof photo first.
                  </p>
                )}
                {form.submitError && (
                  <p role="alert" className="text-sm text-destructive">
                    {form.submitError}
                  </p>
                )}
                <SubmitButton form={form} className="h-11" />
              </div>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
