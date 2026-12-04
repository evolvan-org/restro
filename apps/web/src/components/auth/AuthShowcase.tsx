'use client';

import { useReducedMotion } from 'motion/react';
import * as motion from 'motion/react-client';
import Image from 'next/image';
import type { ReactElement, ReactNode } from 'react';

import BrandMark from './BrandMark';

export type ShowcaseCopy = {
  eyebrow: string;
  title: [string, string];
  body: string;
};

type Status = 'A' | 'O' | 'R' | 'C';

const STATUS: Record<Status, string> = {
  A: '#22c55e',
  O: '#94a3b8',
  R: '#3b82f6',
  C: '#ef4444',
};

const XS = [190, 432, 674] as const;
const YS = [270, 450, 630] as const;
const SEATS = [4, 2, 4, 2, 4, 6, 4, 4, 2] as const;
const LAYOUT: Status[] = ['O', 'A', 'O', 'R', 'O', 'R', 'A', 'C', 'O'];

function Chairs({ seats, r }: { seats: number; r: number }): ReactElement {
  return (
    <>
      {Array.from({ length: seats }).map((_, i) => {
        const a = (i / seats) * Math.PI * 2 + Math.PI / seats;
        return (
          <circle
            key={i}
            cx={Math.cos(a) * (r + 17)}
            cy={Math.sin(a) * (r + 17)}
            r={8}
            fill="#2b211b"
            stroke="#4a3b31"
            strokeWidth={1.5}
          />
        );
      })}
    </>
  );
}

/** Top-down floor plan of a dining room, drawn in the product's own table status colours. */
function FloorPlan({ animate }: { animate: boolean }): ReactElement {
  return (
    <svg
      viewBox="0 0 864 900"
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 size-full"
      aria-hidden="true"
    >
      <defs>
        <pattern id="auth-grid" width="28" height="28" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="1.1" fill="#fffbf5" opacity=".08" />
        </pattern>
        <radialGradient id="auth-glow" cx="50%" cy="40%" r="70%">
          <stop offset="0" stopColor="#b45309" stopOpacity=".45" />
          <stop offset=".55" stopColor="#7c2d12" stopOpacity=".15" />
          <stop offset="1" stopColor="#1c1410" stopOpacity="0" />
        </radialGradient>
        {(Object.keys(STATUS) as Status[]).map((k) => (
          <radialGradient key={k} id={`auth-halo-${k}`}>
            <stop offset="0" stopColor={STATUS[k]} stopOpacity=".55" />
            <stop offset="1" stopColor={STATUS[k]} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      <rect width="864" height="900" fill="url(#auth-glow)" />
      <rect width="864" height="900" fill="url(#auth-grid)" />
      <rect
        x="72"
        y="150"
        width="720"
        height="690"
        rx="28"
        fill="none"
        stroke="#fffbf5"
        strokeOpacity=".14"
        strokeWidth="2"
        strokeDasharray="2 9"
        strokeLinecap="round"
      />
      <rect x="172" y="770" width="520" height="36" rx="18" fill="#2b211b" stroke="#4a3b31" />
      {[222, 300, 378, 456, 534, 612, 668].map((x) => (
        <circle key={x} cx={x} cy={830} r={9} fill="#2b211b" stroke="#4a3b31" strokeWidth="1.5" />
      ))}

      {LAYOUT.map((status, i) => {
        const seats = SEATS[i] ?? 4;
        const x = XS[i % 3] ?? 0;
        const y = YS[Math.floor(i / 3)] ?? 0;
        const r = seats === 6 ? 42 : seats === 4 ? 34 : 26;
        const color = STATUS[status];
        return (
          <g key={i} transform={`translate(${x} ${y})`}>
            <circle r={r + 52} fill={`url(#auth-halo-${status})`} opacity={0.55} />
            <Chairs seats={seats} r={r} />
            <circle r={r} fill="#1c1410" stroke={color} strokeWidth="2.5" />
            <circle r={r - 8} fill={color} opacity=".12" />
            <text
              textAnchor="middle"
              dy=".35em"
              fontSize="14"
              fontWeight="700"
              fill="#fffbf5"
              opacity=".9"
            >
              T{i + 1}
            </text>
            {status === 'C' && (
              <>
                <circle
                  r={r + 14}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2"
                  className={animate ? 'auth-pick-ring' : undefined}
                />
                <circle r={r + 26} fill="none" stroke="#f59e0b" strokeWidth="1" opacity=".4" />
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function FloatingCard({
  className,
  delay,
  animate,
  children,
}: {
  className: string;
  delay: number;
  animate: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <motion.div
      className={`absolute rounded-2xl border border-white/15 bg-[#1c1410]/75 px-4 py-3 text-[13px] text-[#fffbf5] shadow-[0_24px_60px_-20px_rgba(0,0,0,.7)] backdrop-blur-md ${className}`}
      initial={{ opacity: 0, y: 18 }}
      animate={animate ? { opacity: 1, y: [0, -8, 0] } : { opacity: 1, y: 0 }}
      transition={{
        opacity: { duration: 0.7, delay },
        y: animate ? { duration: 7, repeat: Infinity, ease: 'easeInOut', delay } : { duration: 0 },
      }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Left "image" panel of every /auth screen (hidden below `lg`). Defaults to an on-brand
 * illustration of a live floor; pass `photoSrc` (a file in /public) to use a photograph instead.
 */
export default function AuthShowcase({
  copy,
  photoSrc,
}: {
  copy: ShowcaseCopy;
  photoSrc?: string;
}): ReactElement {
  const reduce = useReducedMotion();
  const animate = !reduce;

  return (
    <aside className="relative hidden min-h-svh overflow-hidden bg-[#1c1410] text-[#fffbf5] lg:block">
      {photoSrc ? (
        <Image src={photoSrc} alt="" fill priority sizes="60vw" className="object-cover" />
      ) : (
        <FloorPlan animate={animate} />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-[#1c1410]/80 via-transparent to-[#1c1410]/95" />

      <div className="relative z-10 flex min-h-svh flex-col justify-between p-12 xl:p-14">
        <div className="flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <span className="text-xl font-semibold tracking-tight">Restro</span>
        </div>

        <FloatingCard className="top-[33%] right-12 xl:right-14" delay={0.5} animate={animate}>
          <p className="flex items-center gap-2 font-semibold">
            <span className="size-2 rounded-full bg-[#ef4444]" /> Table 8 · Needs cleaning
          </p>
          <p className="mt-0.5 text-[#fffbf5]/70">Restro AI is routing a runner now</p>
        </FloatingCard>
        <FloatingCard className="top-[62%] left-12 xl:left-14" delay={1.1} animate={animate}>
          <p className="flex items-center gap-2 font-semibold">
            <span className="size-2 rounded-full bg-[#22c55e]" /> Kitchen · 11 min avg
          </p>
          <p className="mt-0.5 text-[#fffbf5]/70">3 tickets in flight, none late</p>
        </FloatingCard>

        <div className="max-w-md">
          <p className="mb-4 text-xs font-semibold tracking-[0.18em] text-[#f59e0b] uppercase">
            {copy.eyebrow}
          </p>
          <h2 className="text-4xl leading-[1.05] font-semibold tracking-[-0.03em] xl:text-5xl">
            {copy.title[0]}
            <br />
            <span className="text-[#f59e0b]">{copy.title[1]}</span>
          </h2>
          <p className="mt-5 text-base leading-relaxed text-[#fffbf5]/72">{copy.body}</p>
        </div>
      </div>
    </aside>
  );
}
