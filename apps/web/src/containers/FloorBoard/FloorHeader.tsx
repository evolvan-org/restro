'use client';

import { cn } from 'cn';
import { Check, Plus, Search, TriangleAlert, Users, X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import type { UseFormRegisterReturn } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type FloorHeaderProps = {
  /** Section tabs, on the left of the actions (below them when the row wraps). */
  sectionTabs: ReactNode;
  searchField: UseFormRegisterReturn<'search'>;
  hasSearch: boolean;
  onClearSearch: () => void;
  onSeatWalkIn: () => void;
  canReserve: boolean;
  /** Below `lg` the activity rail is hidden: this button opens it in a sheet. */
  attentionCount: number;
  onOpenAttention: () => void;
  /** Select mode: merge tables (REST-117) and/or assign captains. */
  canSelectTables: boolean;
  assignMode: boolean;
  onToggleAssignMode: () => void;
  /** Some QR tables have no captain: highlight and blink the Assign button until all are covered. */
  highlightAssign: boolean;
  /** Id of the element explaining why the button is highlighted. */
  highlightDescriptionId?: string;
};

export default function FloorHeader(props: FloorHeaderProps): ReactElement {
  return (
    <div className="flex flex-wrap-reverse items-center gap-x-4 px-4 sm:px-6 xl:px-8">
      <div className="min-w-0 flex-1 basis-full sm:basis-auto">{props.sectionTabs}</div>

      <div className="flex w-full min-w-0 items-center gap-2 py-2 sm:w-auto">
        <Button
          variant="outline"
          className="h-11 gap-1.5 border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 lg:hidden dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          onClick={props.onOpenAttention}
          aria-label={
            props.attentionCount > 0 ? `${props.attentionCount} need attention` : 'Floor activity'
          }
        >
          <TriangleAlert className="size-4" aria-hidden />
          {props.attentionCount > 0 && props.attentionCount}
          <span className="hidden sm:inline">
            {props.attentionCount > 0 ? 'need attention' : 'Floor activity'}
          </span>
        </Button>

        {/* 16rem wide, but shrinks when the row is tight (small tablets) instead of overflowing. */}
        <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            {...props.searchField}
            placeholder="Search table, seats or section"
            aria-label="Search tables by number, seating capacity or section"
            className="h-11 pl-9 pr-9 xl:h-9 [&::-webkit-search-cancel-button]:appearance-none"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && props.hasSearch) {
                event.preventDefault();
                props.onClearSearch();
              }
            }}
          />
          {props.hasSearch && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={props.onClearSearch}
              className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:text-foreground xl:size-7"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>

        {props.canSelectTables && (
          <Button
            variant={props.assignMode ? 'default' : 'outline'}
            className={cn(
              'h-11 gap-1.5 xl:h-9',
              props.highlightAssign && 'assign-blink',
              // Same rose tokens as the QR "no captain" banner (light and dark come from the theme).
              props.highlightAssign &&
                !props.assignMode &&
                'border-(--qs-rj) bg-(--qs-rj-b) font-semibold text-(--qs-rj-f) hover:bg-[color-mix(in_srgb,var(--qs-rj-b)_92%,var(--qs-rj))] hover:text-(--qs-rj-f) focus-visible:ring-(--qs-rj)/40 dark:border-(--qs-rj) dark:bg-(--qs-rj-b) dark:hover:bg-[color-mix(in_srgb,var(--qs-rj-b)_92%,var(--qs-rj))]',
            )}
            aria-describedby={props.highlightAssign ? props.highlightDescriptionId : undefined}
            onClick={props.onToggleAssignMode}
          >
            {props.assignMode ? (
              <Check className="size-4" aria-hidden />
            ) : (
              <Users className="size-4" aria-hidden />
            )}
            <span className="hidden sm:inline">{props.assignMode ? 'Done' : 'Select tables'}</span>
            <span className="sr-only sm:hidden">
              {props.assignMode ? 'Done selecting tables' : 'Select tables'}
            </span>
          </Button>
        )}

        {props.canReserve && (
          <Button
            className="h-11 gap-1.5 xl:h-9"
            onClick={props.onSeatWalkIn}
            data-tour="floor-seat-walk-in"
          >
            <Plus className="size-4" aria-hidden />
            <span className="hidden sm:inline">Seat walk-in</span>
            <span className="sr-only sm:hidden">Seat walk-in</span>
          </Button>
        )}
      </div>
    </div>
  );
}
