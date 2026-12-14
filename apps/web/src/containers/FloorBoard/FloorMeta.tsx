'use client';

import { Popover } from '@base-ui/react/popover';
import { cn } from 'cn';
import { Info } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

type FloorMetaProps = {
  updatedLabel: string;
  isReconnecting: boolean;
  coversLabel: string;
  /** QR ordering is on: the legend explains the QR tile markers too. */
  qrEnabled: boolean;
};

function LegendRow({ swatch, children }: { swatch: ReactNode; children: ReactNode }): ReactElement {
  return (
    <li className="flex items-center gap-2.5">
      {swatch}
      {children}
    </li>
  );
}

const BADGE_CLASS =
  'grid size-[18px] shrink-0 place-items-center rounded-full bg-amber-500 text-[11px] font-bold leading-none text-stone-900';

/** One quiet line under the floor header: live status, covers and the tile legend. */
export default function FloorMeta(props: FloorMetaProps): ReactElement {
  return (
    <div className="flex items-center gap-3.5 whitespace-nowrap text-[13px] text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span
          className={cn(
            'size-2 rounded-full ring-[3px]',
            props.isReconnecting
              ? 'bg-amber-500 ring-amber-100 dark:ring-amber-900/50'
              : 'bg-green-500 ring-green-100 dark:ring-green-900/50',
          )}
          aria-hidden
        />
        {props.isReconnecting ? 'Reconnecting' : 'Live'} · {props.updatedLabel}
      </span>
      <span className="tabular-nums">
        Covers <b className="font-semibold text-foreground">{props.coversLabel}</b>
      </span>
      <Popover.Root>
        <Popover.Trigger className="flex min-h-11 min-w-11 items-center gap-1.5 rounded-md px-2 hover:bg-muted hover:text-foreground">
          <Info className="size-3.5" aria-hidden />
          Legend
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            className="z-50"
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={12}
          >
            <Popover.Popup className="w-68 max-w-[var(--available-width)] max-h-[var(--available-height)] overflow-auto whitespace-normal rounded-xl border bg-popover p-3.5 text-[13px] text-popover-foreground shadow-lg focus:outline-none">
              <Popover.Title className="sr-only">Tile legend</Popover.Title>
              <ul className="flex flex-col gap-2.5">
                {props.qrEnabled && (
                  <>
                    <LegendRow
                      swatch={
                        <span
                          className="size-[18px] shrink-0 rounded-[5px]"
                          style={{ border: '2px solid var(--qs-aw)', background: 'var(--qs-aw-b)' }}
                          aria-hidden
                        />
                      }
                    >
                      QR order waiting
                    </LegendRow>
                    <LegendRow
                      swatch={
                        <span
                          className="size-[18px] shrink-0 rounded-[5px]"
                          style={{ border: '2px dashed var(--qs-es)' }}
                          aria-hidden
                        />
                      }
                    >
                      No captain · QR ordering off
                    </LegendRow>
                  </>
                )}
                <LegendRow
                  swatch={
                    <span className={BADGE_CLASS} aria-hidden>
                      !
                    </span>
                  }
                >
                  Needs attention
                </LegendRow>
                <LegendRow
                  swatch={
                    <span className={BADGE_CLASS} aria-hidden>
                      ✓
                    </span>
                  }
                >
                  Food ready to serve
                </LegendRow>
              </ul>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
