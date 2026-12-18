'use client';

import { cn } from 'cn';
import { type ReactElement, useEffect, useState } from 'react';

import styles from './chotu.module.css';
import ChotuCharacter from './ChotuCharacter';
import { useChotu } from './ChotuProvider';
import { shortcutLabel } from './shortcut';

/** The floating cloud, bottom-right; lifted above the mobile bottom bar where it shows. */
export default function ChotuLauncher(): ReactElement {
  const { toggle, limited } = useChotu();
  const [shortcut, setShortcut] = useState('Ctrl K');
  useEffect(() => setShortcut(shortcutLabel()), []);
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Open Chotu assistant (${shortcut})`}
      className={cn(
        styles.launcher,
        'fixed right-6 z-40 flex flex-col items-center gap-0.5 border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]',
      )}
    >
      <ChotuCharacter mood={limited ? 'sleep' : 'idle'} size={92} />
      <span className="rounded-full bg-[#1C1410] px-2.5 py-1 text-xs font-semibold text-[#FFFBF5]">
        Ask Chotu · {shortcut}
      </span>
    </button>
  );
}
