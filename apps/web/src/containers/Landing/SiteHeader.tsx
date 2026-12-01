'use client';

import { AnimatePresence } from 'motion/react';
import * as m from 'motion/react-m';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { CONTACT_EMAIL, NAV_LINKS, SIGN_IN_HREF } from './content';
import Icon from './Icon';
import { btn, cx, WRAP } from './ui';

/** Restro brand mark (rounded square, cloche). */
export function BrandMark() {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" className="size-8">
      <rect width="512" height="512" rx="112" className="fill-rs-primary" />
      <circle cx="256" cy="150" r="22" className="fill-rs-pfg" />
      <path d="M108 340a148 148 0 0 1 296 0Z" className="fill-rs-pfg" />
      <path
        d="M158 300a100 100 0 0 1 56-80"
        fill="none"
        className="stroke-rs-primary"
        strokeWidth="14"
        strokeLinecap="round"
        opacity=".55"
      />
      <rect x="84" y="360" width="344" height="30" rx="15" className="fill-rs-pfg" />
    </svg>
  );
}

const NAV_LINK = 'text-sm text-rs-mfg transition-colors duration-150 hover:text-rs-fg';

/**
 * Top bar over the hero. Below 820px the links fold into a menu button so the bar stays on one
 * row on phones.
 */
export default function SiteHeader() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const close = () => setOpen(false);

  return (
    <header
      className={cx(
        WRAP,
        'relative z-[5] flex w-full flex-wrap items-center justify-between gap-4 py-5',
      )}
    >
      <Link href="/" className="flex items-center gap-2.5 text-[17px] font-semibold">
        <BrandMark />
        Restro
      </Link>
      <nav aria-label="Main" className="flex flex-wrap gap-7 max-[820px]:hidden">
        {NAV_LINKS.map((l) => (
          <a key={l.href} className={NAV_LINK} href={l.href}>
            {l.label}
          </a>
        ))}
      </nav>
      <div className="flex gap-2">
        <Link className={cx(btn('outlineClear'), 'max-[820px]:hidden')} href={SIGN_IN_HREF}>
          Sign in
        </Link>
        <a className={btn('primary')} href={`mailto:${CONTACT_EMAIL}`}>
          Talk to us
        </a>
        <button
          type="button"
          className={cx(btn('outlineClear'), 'hidden size-11 px-0 max-[820px]:inline-flex')}
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="rs-mobile-nav"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name={open ? 'close' : 'menu'} size={20} />
        </button>
      </div>
      <AnimatePresence>
        {open && (
          <m.nav
            id="rs-mobile-nav"
            aria-label="Main mobile"
            className="hidden basis-full flex-col rounded-[14px] border border-rs-border bg-rs-glass p-2 backdrop-blur-[18px] max-[820px]:flex"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
          >
            {[...NAV_LINKS, { href: SIGN_IN_HREF, label: 'Sign in' }].map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={close}
                className="flex min-h-11 items-center rounded-lg px-3 text-[15px] hover:bg-rs-n1"
              >
                {l.label}
              </a>
            ))}
          </m.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
