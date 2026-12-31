'use client';

import { usePathname } from 'next/navigation';
import { type ReactElement, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { ASSISTANT_SLOT_ID } from '@/components/AppHeader';

import ChotuCharacter from './ChotuCharacter';
import { useChotu } from './ChotuProvider';
import { shortcutLabel } from './shortcut';

/** Chotu's button, rendered into the app header; it opens and closes the chat. */
export default function ChotuLauncher(): ReactElement | null {
  const { open, toggle, limited } = useChotu();
  const pathname = usePathname();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [shortcut, setShortcut] = useState('Ctrl K');
  // This outlives the header (some pages have none), so look the slot up again on every page.
  useEffect(() => setSlot(document.getElementById(ASSISTANT_SLOT_ID)), [pathname]);
  useEffect(() => setShortcut(shortcutLabel()), []);
  if (!slot) return null;
  return createPortal(
    <button
      type="button"
      onClick={toggle}
      aria-expanded={open}
      aria-label={`Open Chotu assistant (${shortcut})`}
      className="flex h-10 items-center gap-2 rounded-full border bg-card px-1 text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 lg:pr-3"
    >
      <ChotuCharacter compact size={34} mood={limited ? 'sleep' : 'idle'} />
      <span className="hidden lg:inline">Ask Chotu</span>
      <span className="hidden text-xs text-muted-foreground xl:inline">{shortcut}</span>
    </button>,
    slot,
  );
}
