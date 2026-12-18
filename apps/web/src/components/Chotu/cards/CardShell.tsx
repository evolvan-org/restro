'use client';

import type { AssistantCard } from '@rms/api-contract';
import { cn } from 'cn';
import { Download, Info } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, type ReactNode, useId, useState } from 'react';

import usePermissions from '@/hooks/auth/usePermissions';
import { getRoutePermissions } from '@/lib/route-access';

import styles from '../chotu.module.css';
import { downloadCard } from '../csv';

/** Whether the signed-in user may open an "Open in app" link. */
function useCanOpen(): (href: string) => boolean {
  const { canAny } = usePermissions();
  return (href) => {
    const required = getRoutePermissions(href.split('?')[0] ?? href);
    return !required || canAny(required);
  };
}

/** Card frame from the design: title, "How I read this", body, then CSV and "Open in app". */
export default function CardShell({
  card,
  delay = 0,
  children,
}: {
  card: AssistantCard;
  delay?: number;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const readId = useId();
  const canOpen = useCanOpen();
  const link = card.link && canOpen(card.link.href) ? card.link : null;

  const download = (): void => {
    downloadCard(card);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2600);
  };

  return (
    <section
      aria-label={card.title}
      className={cn(
        styles.card,
        'min-w-0 rounded-xl border border-[rgba(28,20,16,.11)] bg-white p-4 text-sm leading-[1.45] text-[#1C1410] shadow-[0_1px_2px_rgba(28,20,16,.06)]',
      )}
      style={{ animationDelay: `${delay}s` }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold">{card.title}</div>
          <div className="text-xs text-[#6B5D52]">{card.subtitle}</div>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={readId}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border border-[rgba(28,20,16,.11)] bg-[#FFF4E0] px-2.5 text-xs font-medium text-[#8A3A06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
        >
          <Info className="size-3.5" aria-hidden />
          How I read this
        </button>
      </div>
      {open && (
        <p
          id={readId}
          className="mt-2.5 rounded-lg bg-[#FFF4E0] px-3 py-2.5 text-[13px] leading-normal"
        >
          {card.interpretation}
        </p>
      )}
      <div className="mt-3">{children}</div>
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={download}
          className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[rgba(28,20,16,.11)] px-3 text-[13px] font-medium hover:bg-[#FBF6EE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] max-lg:h-11"
        >
          <Download className="size-3.5" aria-hidden />
          Download CSV
        </button>
        {link && (
          <Link
            href={link.href}
            className="inline-flex h-8 items-center rounded-[7px] px-2 text-[13px] font-semibold text-[#B45309] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] max-lg:h-11"
          >
            Open in app →
          </Link>
        )}
        {saved && (
          <span role="status" className="text-xs text-[#6B5D52]">
            Saved {card.csvName}.csv
          </span>
        )}
      </div>
    </section>
  );
}
