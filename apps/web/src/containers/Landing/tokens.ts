import type { CSSProperties } from 'react';

/**
 * Landing palette ("Espresso"). Four brand colours drive every token; the derived ones mirror the
 * app's light/dark token pairs. Tokens are CSS variables set inline on a container, exposed to
 * Tailwind as `*-rs-*` colours in globals.css (`@theme inline`), so a dark section is just a
 * container with `DARK` spread on it.
 */
export const PALETTE = {
  c1: '#1c1410', // dark ground
  c2: '#fffbf5', // light ground
  c3: '#b45309', // primary
  c4: '#f59e0b', // accent
} as const;

const { c1, c2, c3, c4 } = PALETTE;
const mixOk = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
const mixSrgbClear = (a: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, transparent)`;

type Vars = Record<`--rs-${string}`, string>;

const BRAND: Vars = {
  '--rs-c1': c1,
  '--rs-c2': c2,
  '--rs-c3': c3,
  '--rs-c4': c4,
  // primary on dark sections (the Espresso primary is light enough to keep as-is)
  '--rs-c3d': c3,
  '--rs-c3dfg': c2,
  '--rs-od-fg': c2,
  '--rs-od-mfg': mixOk(c2, 64, c1),
  '--rs-od-soft': mixOk(c2, 85, c1),
};

/** Light ground: the page root. */
export const LIGHT = {
  ...BRAND,
  '--rs-bg': c2,
  '--rs-fg': c1,
  '--rs-card': c2,
  '--rs-muted': mixOk(c1, 4, c2),
  '--rs-mfg': mixOk(c1, 60, c2),
  '--rs-border': mixOk(c1, 11, c2),
  '--rs-primary': c3,
  '--rs-pfg': c2,
  '--rs-n6': mixOk(c1, 70, c2),
  '--rs-n4': mixOk(c1, 40, c2),
  '--rs-n1': mixOk(c1, 5, c2),
  '--rs-glass': mixSrgbClear(c2, 75),
} as CSSProperties;

/** Dark ground: hero, offline and closing sections. */
export const DARK = {
  '--rs-bg': c1,
  '--rs-fg': c2,
  '--rs-card': mixOk(c2, 7, c1),
  '--rs-muted': mixOk(c2, 13, c1),
  '--rs-mfg': mixOk(c2, 64, c1),
  '--rs-border': mixSrgbClear(c2, 11),
  '--rs-primary': c3,
  '--rs-pfg': c2,
  '--rs-n6': mixOk(c2, 64, c1),
  '--rs-n4': mixOk(c2, 45, c1),
  '--rs-n1': mixOk(c2, 13, c1),
  '--rs-glass': mixSrgbClear(c1, 62),
} as CSSProperties;

/** A dark card on a light section (Loss Detective, "Why is food cost up?"). */
export const DARK_CARD = {
  '--rs-border': mixSrgbClear(c2, 12),
  '--rs-mfg': mixOk(c2, 64, c1),
  '--rs-n1': mixOk(c2, 13, c1),
  '--rs-card': mixOk(c2, 6, c1),
} as CSSProperties;

/** Long gradients/masks kept as values rather than unreadable arbitrary classes. */
export const BG = {
  heroFade: `linear-gradient(90deg, ${c1} 0%, ${c1} 40%, color-mix(in srgb, ${c1} 82%, transparent) 50%, color-mix(in srgb, ${c1} 35%, transparent) 64%, transparent 82%)`,
  stageMask:
    'linear-gradient(90deg, transparent 0%, #000 30%, #000 92%, transparent 100%), linear-gradient(180deg, transparent 0%, #000 16%, #000 80%, transparent 100%)',
  edgeMask: 'linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent)',
  textGrad: `linear-gradient(180deg, var(--rs-fg) 15%, color-mix(in oklab, ${c4} 75%, var(--rs-fg)) 115%)`,
  aiBorder: `linear-gradient(135deg, ${c3}, ${c4} 40%, color-mix(in oklab, ${c4} 25%, ${c2}) 60%, ${c3})`,
  scanBeam: `linear-gradient(180deg, transparent, color-mix(in srgb, ${c4} 16%, transparent) 75%, color-mix(in srgb, ${c4} 75%, transparent) 97%, transparent)`,
  paperSheen: 'linear-gradient(115deg, rgba(255,255,255,.35), transparent 40%, rgba(0,0,0,.05))',
  dishPhoto:
    'radial-gradient(circle at 40% 46%, #c2410c 0 14%, #7c2d12 28%, transparent 44%), radial-gradient(circle at 62% 58%, #ea580c 0 9%, transparent 26%), radial-gradient(circle at 50% 50%, #e7e5e4 0 42%, #a8a29e 45%, #44403c 48%, #292524 100%)',
  ctaGlow: `radial-gradient(closest-side, color-mix(in srgb, ${c2} 13%, transparent), transparent)`,
  wordmark: `linear-gradient(180deg, color-mix(in srgb, ${c2} 16%, transparent), transparent 85%)`,
  floatCard: `color-mix(in srgb, color-mix(in oklab, ${c2} 7%, ${c1}) 86%, transparent)`,
} as const;

/** Shared easing from the design: a soft ease-out. */
export const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;
