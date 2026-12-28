'use client';

import { TRIAL_DAYS } from '@rms/entitlements';
import * as m from 'motion/react-m';
import Link from 'next/link';

import {
  BOOK_DEMO_HREF,
  CONTACT_EMAIL,
  FREE_TRIAL_HREF,
  MODULES,
  NAV_LINKS,
  SIGN_IN_HREF,
  TRUST,
} from '../content';
import Icon from '../Icon';
import { Reveal } from '../motion';
import { BG, DARK } from '../tokens';
import { ArrowIcon, btn, cx, Eyebrow, Grad, H1, H2, LEAD, Pill, SectionHead, WRAP } from '../ui';

/** "One login for the whole restaurant." — the nine-module index. */
export function Platform() {
  return (
    <section
      id="platform"
      className="pb-[130px] pt-[140px] max-[640px]:pb-24 max-[640px]:pt-[88px]"
    >
      <div className={cx(WRAP, 'flex flex-col gap-14')}>
        <Reveal>
          <SectionHead
            eyebrow="The platform"
            title={
              <>
                One login for
                <br />
                the whole restaurant.
              </>
            }
            lead="From the host stand to the store room, and from the first booking to bar closing."
          />
        </Reveal>
        <Reveal className="grid grid-cols-3 gap-x-12 max-[1100px]:grid-cols-2 max-[640px]:grid-cols-1">
          {MODULES.map((mod, n) => (
            <a
              key={mod.t}
              href="#platform"
              className="group flex items-start gap-4 border-t border-rs-border py-[22px] transition-[padding] duration-[250ms] hover:pl-2"
            >
              <span className="grid size-10 flex-none place-items-center rounded-[10px] border border-rs-border transition-all duration-200 group-hover:bg-rs-primary group-hover:text-rs-pfg">
                <Icon name={mod.icon} size={18} />
              </span>
              <div>
                <b className="mb-1 block text-xs font-semibold tabular-nums text-rs-n4">0{n + 1}</b>
                <span className="block text-lg font-semibold tracking-[-.015em]">{mod.t}</span>
                <span className="mt-1 block text-[13.5px] font-normal leading-[1.45] text-rs-mfg">
                  {mod.e}
                </span>
              </div>
            </a>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

const OFFLINE_QUEUE = [
  { label: 'KOT-1042 · T4', delay: 1.2 },
  { label: 'Bill #8817 · UPI', delay: 2 },
  { label: 'Stock transfer · Bar', delay: 2.8 },
] as const;

/** "Internet down? Service isn't." — offline mode and trust points (dark). */
export function Offline() {
  return (
    <section className="bg-rs-bg py-[140px] text-rs-fg max-[640px]:py-[88px]" style={DARK}>
      <div className={cx(WRAP, 'flex flex-wrap items-center gap-x-24 gap-y-16')}>
        <Reveal className="flex min-w-0 flex-[1_1_440px] flex-col gap-7">
          <Eyebrow>Built for the real floor</Eyebrow>
          <h2 className={H2}>
            Internet down?
            <br />
            <Grad>Service isn&apos;t.</Grad>
          </h2>
          <p className={LEAD}>
            Orders, KOTs and bills keep working on your local Wi-Fi. When the connection comes back,
            everything syncs in order, with no duplicates.
          </p>
          <div className="flex max-w-[460px] flex-col gap-2.5">
            {OFFLINE_QUEUE.map((q) => (
              <div
                key={q.label}
                className="flex items-center gap-3 rounded-xl border border-rs-border bg-white/[.03] px-4 py-3.5 text-sm"
              >
                <Pill tone="amber" dark>
                  Offline
                </Pill>
                <span>{q.label}</span>
                <m.span
                  className="ml-auto text-[#4ade80]"
                  initial={{ opacity: 0 }}
                  whileInView={{ opacity: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.5, delay: q.delay }}
                >
                  <Icon name="check" />
                </m.span>
              </div>
            ))}
          </div>
        </Reveal>
        <Reveal className="min-w-0 flex-[1_1_420px]">
          {TRUST.map((t) => (
            <div key={t.n} className="flex gap-[18px] border-t border-rs-border py-[26px]">
              <span className="flex size-11 flex-none items-center justify-center rounded-xl border border-rs-border bg-white/[.04]">
                <Icon name={t.icon} size={18} />
              </span>
              <div>
                <div className="mb-1.5 text-lg font-semibold">{t.n}</div>
                <p className="m-0 text-[15px] leading-[1.55] text-rs-mfg">{t.p}</p>
              </div>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/** Closing call to action, oversized wordmark and footer. */
export function Cta() {
  const plans = NAV_LINKS.find((l) => l.label === 'Plans');
  const navLink = 'text-sm text-rs-mfg transition-colors duration-150 hover:text-rs-fg';
  return (
    <section
      id="contact"
      className="relative overflow-hidden border-t border-rs-border bg-rs-bg text-rs-fg"
      style={DARK}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[30%] h-[700px] w-[1100px] max-w-[200vw] -translate-x-1/2 -translate-y-1/2"
        style={{ background: BG.ctaGlow }}
      />
      <Reveal
        className={cx(
          WRAP,
          'relative flex flex-col items-center gap-7 pb-[100px] pt-[140px] text-center max-[640px]:pt-24',
        )}
      >
        <h2 className={cx(H1, '!text-[clamp(40px,7vw,92px)]')}>
          Bring Restro
          <br />
          <Grad>to your floor.</Grad>
        </h2>
        <p className={LEAD} style={{ maxWidth: 520 }}>
          Try everything in your plan free for {TRIAL_DAYS} days. No payment needed to start.
        </p>
        <Link
          href={FREE_TRIAL_HREF}
          className={cx(btn('primary', 'lg'), 'bg-rs-c3d text-rs-c3dfg')}
        >
          Start free trial <ArrowIcon />
        </Link>
        <p className="m-0 mt-4 max-w-[520px] text-[15px] leading-[1.55] text-rs-mfg">
          Rather see it first? Send us your menu and a recent invoice, and we&apos;ll show you
          Restro running on your own data.
        </p>
        <div className="mx-auto flex w-full max-w-[620px] items-center gap-3 rounded-[14px] border border-[color-mix(in_srgb,var(--rs-c2)_16%,transparent)] bg-[color-mix(in_srgb,var(--rs-c2)_5%,transparent)] py-2 pl-5 pr-2 text-left backdrop-blur-[10px] max-[640px]:flex-wrap max-[640px]:p-3.5">
          <Icon name="mail" className="text-rs-od-mfg" />
          <span className="min-w-0 flex-1 text-base text-rs-od-soft">{CONTACT_EMAIL}</span>
          <Link
            href={BOOK_DEMO_HREF}
            className={cx(btn('outlineClear', 'lg'), 'h-11 max-[640px]:w-full')}
          >
            Book a demo
          </Link>
        </div>
      </Reveal>
      <footer className={cx(WRAP, 'relative pb-8')}>
        <p
          aria-hidden="true"
          className="m-0 select-none bg-clip-text text-[clamp(90px,22vw,320px)] font-extrabold leading-[.8] tracking-[-.07em] text-transparent"
          style={{ backgroundImage: BG.wordmark }}
        >
          Restro
        </p>
        <div className="flex flex-wrap justify-between gap-4 border-t border-rs-border pt-6 text-[13px] text-rs-mfg">
          <span>© {new Date().getFullYear()} Restro by Evolvan</span>
          <div className="flex flex-wrap gap-6">
            {plans && (
              <a className={navLink} href={plans.href}>
                Plans
              </a>
            )}
            <Link href={FREE_TRIAL_HREF} className={navLink}>
              Start free trial
            </Link>
            <Link href={BOOK_DEMO_HREF} className={cx(navLink, 'cursor-pointer')}>
              Book a demo
            </Link>
            <span>{CONTACT_EMAIL}</span>
            <Link className={navLink} href={SIGN_IN_HREF}>
              Sign in
            </Link>
          </div>
        </div>
      </footer>
    </section>
  );
}
