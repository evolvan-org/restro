'use client';

import { cn } from 'cn';
import type { ReactElement, ReactNode } from 'react';

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

export type SheetAction = {
  label: string;
  icon?: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

/** Mobile replacement for dropdown menus: a bottom sheet of 52px tap rows. */
export default function ActionSheet({
  open,
  onOpenChange,
  title,
  description,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  actions: readonly SheetAction[];
}): ReactElement {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="max-h-[85dvh] gap-0 rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-muted" aria-hidden />
        <SheetHeader>
          <SheetTitle className="text-base">{title}</SheetTitle>
          <SheetDescription className={description ? undefined : 'sr-only'}>
            {description ?? 'Choose an action'}
          </SheetDescription>
        </SheetHeader>
        <ul className="flex flex-col overflow-y-auto px-4 pb-3">
          {actions.map((action) => (
            <li key={action.label} className="border-b last:border-b-0">
              <button
                type="button"
                disabled={action.disabled}
                onClick={() => {
                  onOpenChange(false);
                  action.onSelect();
                }}
                className={cn(
                  'flex min-h-13 w-full items-center gap-3 text-left text-[15px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 [&_svg]:size-5 [&_svg]:shrink-0',
                  action.destructive && 'text-destructive',
                )}
              >
                {action.icon}
                {action.label}
              </button>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  );
}
