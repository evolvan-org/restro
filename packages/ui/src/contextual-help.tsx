'use client';

import { Popover } from '@base-ui/react/popover';
import { Info } from 'lucide-react';
import { type ReactElement, type ReactNode, useRef } from 'react';

type ContextualHelpProps = {
  topic: string;
  children: ReactNode;
  icon?: ReactNode;
  besideLabel?: boolean;
};

export function ContextualHelp({
  topic,
  children,
  icon,
  besideLabel,
}: ContextualHelpProps): ReactElement {
  // The popup is placed against the icon, not the 44px touch target around it.
  const iconRef = useRef<HTMLSpanElement>(null);
  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        openOnHover
        closeDelay={100}
        aria-label={`Help for ${topic}`}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md align-middle text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[beside-label]:h-6 data-[beside-label]:justify-start data-[beside-label]:pl-1 [@media(any-pointer:coarse)]:data-[beside-label]:h-11"
        data-beside-label={besideLabel ? '' : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <span ref={iconRef} className="inline-flex" aria-hidden="true">
          {icon ?? <Info className="size-4" />}
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="z-[100] print:hidden"
          anchor={iconRef}
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          <Popover.Popup className="w-max max-w-[min(14rem,var(--available-width),calc(100dvw-24px))] max-h-[var(--available-height)] overflow-auto rounded-md border bg-popover px-2.5 py-2 text-left text-[13px] leading-snug font-normal text-popover-foreground shadow-md [overflow-wrap:anywhere]">
            <Popover.Title className="sr-only">{topic}</Popover.Title>
            <Popover.Description>{children}</Popover.Description>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
