import { cn } from 'cn';
import type { ReactElement } from 'react';

import styles from './chotu.module.css';

export type ChotuMood = 'idle' | 'typing' | 'thinking' | 'happy' | 'error' | 'sleep';

const LABELS: Record<ChotuMood, string> = {
  idle: 'Chotu, smiling and ready',
  typing: 'Chotu, watching you type',
  thinking: 'Chotu, thinking',
  happy: 'Chotu, happy with the answer',
  error: 'Chotu, rained on: no connection',
  sleep: 'Chotu, asleep till midnight',
};

const INK = '#1C1410';

/** The cloud character from the design ("cream" look). `eye` (-1..1) follows the typing caret. */
export default function ChotuCharacter({
  mood = 'idle',
  size = 92,
  eye = 0,
  compact = false,
}: {
  mood?: ChotuMood;
  size?: number;
  eye?: number;
  /** Header size: thicker outline and bigger movement, so both still read when small. */
  compact?: boolean;
}): ReactElement {
  const open = mood === 'idle';
  const ex = (Math.max(-1, Math.min(1, eye)) * 2.6).toFixed(2);
  const ey = mood === 'typing' ? 1 : 0;
  const stroke = { fill: 'none', stroke: INK, strokeLinecap: 'round' as const };
  return (
    <div className={cn(styles.ch, styles[mood], compact && styles.compact)} style={{ width: size }}>
      <svg viewBox="0 0 124 122" role="img" aria-label={LABELS[mood]}>
        {(mood === 'idle' || mood === 'thinking') && (
          <g fill="none" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" opacity=".75">
            <path className={styles.stm} d="M70 30 q-5 -6 0 -11 q5 -5 0 -10" />
            <path
              className={styles.stm}
              style={{ animationDelay: '1.2s' }}
              d="M82 34 q-4 -5 0 -9 q4 -4 0 -8"
            />
            <path
              className={styles.stm}
              style={{ animationDelay: '2.4s' }}
              d="M58 34 q-4 -5 0 -9 q4 -4 0 -8"
            />
          </g>
        )}
        {mood === 'sleep' && (
          <>
            <path d="M20 8 a10 10 0 1 0 10 14 a8 8 0 1 1 -10 -14z" fill="#F59E0B" />
            <g fill="#6B5D52" fontFamily="Georgia,serif" fontWeight="700">
              <text className={styles.zz} x="100" y="34" fontSize="12">
                z
              </text>
              <text
                className={styles.zz}
                style={{ animationDelay: '.8s' }}
                x="108"
                y="24"
                fontSize="10"
              >
                z
              </text>
              <text
                className={styles.zz}
                style={{ animationDelay: '1.6s' }}
                x="114"
                y="14"
                fontSize="8"
              >
                z
              </text>
            </g>
          </>
        )}
        <g className={styles.bob}>
          <path
            className={styles.bd}
            d="M32 104 C15 104 6 91 11 78 C4 67 13 52 28 54 C30 37 49 29 61 38 C69 25 93 27 97 46 C111 44 120 59 114 73 C121 84 113 104 97 104 Z"
          />
          <circle cx="40" cy="85" r="5" fill="#F59E0B" opacity=".32" />
          <circle cx="85" cy="85" r="5" fill="#F59E0B" opacity=".32" />
          <g className={styles.eyes} style={{ transform: `translate(${ex}px, ${ey}px)` }}>
            {open && (
              <>
                <ellipse className={styles.blink} cx="50" cy="74" rx="4.2" ry="5.4" fill={INK} />
                <ellipse className={styles.blink} cx="74" cy="74" rx="4.2" ry="5.4" fill={INK} />
                <circle cx="51.4" cy="72" r="1.3" fill="#fff" />
                <circle cx="75.4" cy="72" r="1.3" fill="#fff" />
              </>
            )}
            {mood === 'typing' && (
              <>
                <ellipse cx="50" cy="73" rx="5" ry="6.4" fill={INK} />
                <ellipse cx="74" cy="73" rx="5" ry="6.4" fill={INK} />
                <circle cx="52" cy="70.5" r="1.7" fill="#fff" />
                <circle cx="76" cy="70.5" r="1.7" fill="#fff" />
              </>
            )}
            {mood === 'thinking' && (
              <path
                d="M45 75 h10 M69 75 h10 M45 66 l9 3 M79 66 l-9 3"
                {...stroke}
                strokeWidth="2.4"
              />
            )}
            {mood === 'happy' && (
              <path d="M45 76 q5 -7 10 0 M69 76 q5 -7 10 0" {...stroke} strokeWidth="2.6" />
            )}
            {mood === 'error' && (
              <>
                <ellipse cx="50" cy="75" rx="3.4" ry="4.4" fill={INK} />
                <ellipse cx="74" cy="75" rx="3.4" ry="4.4" fill={INK} />
                <path d="M44 67 L54 64 M80 67 L70 64" {...stroke} strokeWidth="2.2" />
              </>
            )}
            {mood === 'sleep' && (
              <path d="M45 73 q5 4 10 0 M69 73 q5 4 10 0" {...stroke} strokeWidth="2.4" />
            )}
          </g>
          {open && <path d="M56 86 q6 5 12 0" {...stroke} strokeWidth="2.4" />}
          {mood === 'typing' && <circle cx="62" cy="88" r="2.8" fill={INK} />}
          {mood === 'sleep' && <circle cx="62" cy="88" r="1.8" fill={INK} />}
          {mood === 'thinking' && <path d="M58 88 q4 -2 8 0" {...stroke} strokeWidth="2.4" />}
          {mood === 'happy' && (
            <path
              d="M55 84 q7 10 14 0 z"
              fill={INK}
              stroke={INK}
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          )}
          {mood === 'error' && <path d="M56 91 q6 -5 12 0" {...stroke} strokeWidth="2.4" />}
        </g>
        {mood === 'error' && (
          <g stroke="#7E9AB6" strokeWidth="2.4" strokeLinecap="round">
            <path className={styles.drop} d="M44 108 v6" />
            <path className={styles.drop} style={{ animationDelay: '.35s' }} d="M62 110 v6" />
            <path className={styles.drop} style={{ animationDelay: '.7s' }} d="M80 108 v6" />
          </g>
        )}
      </svg>
    </div>
  );
}
