'use client';

import { domAnimation, LazyMotion, MotionConfig } from 'motion/react';
import * as m from 'motion/react-m';
import type { ReactNode } from 'react';

import { EASE_OUT } from './tokens';

/**
 * Motion setup for the landing page. `LazyMotion` + `m.*` keeps the bundle small (only the
 * animation and in-view features load), and `reducedMotion="user"` honours the OS setting.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}

/** Fades a block up into place the first time it scrolls into view. */
export function Reveal({
  children,
  className,
  as = 'div',
  id,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'article';
  id?: string;
  delay?: number;
}) {
  const Comp = as === 'article' ? m.article : m.div;
  return (
    <Comp
      id={id}
      className={className}
      initial={{ opacity: 0, y: 40 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.8, ease: EASE_OUT, delay }}
    >
      {children}
    </Comp>
  );
}

/** Infinite loop helper: `loop(8)` → repeat forever over 8 s. */
export const loop = (duration: number, extra: Record<string, unknown> = {}) => ({
  duration,
  repeat: Infinity,
  ease: 'linear' as const,
  ...extra,
});
