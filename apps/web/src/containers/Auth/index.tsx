'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import AuthShowcase, { type ShowcaseCopy } from '@/components/auth/AuthShowcase';
import BrandMark from '@/components/auth/BrandMark';

const COPY: Record<'login' | 'register' | 'default', ShowcaseCopy> = {
  login: {
    eyebrow: 'Welcome back',
    title: ['Your floor is', 'already moving.'],
    body: 'Tables, kitchen, bar and billing, live in one place. Sign in and pick up exactly where service left off.',
  },
  register: {
    eyebrow: 'Start with Restro',
    title: ['Run service one', 'step ahead.'],
    body: 'Set up your restaurant in minutes: floor plan, menu and team. Restro AI starts watching every table with you from day one.',
  },
  default: {
    eyebrow: 'Restro',
    title: ['The restaurant', 'one step ahead.'],
    body: 'Floor, kitchen, bar and billing in one system, with Restro AI watching every table with you.',
  },
};

/**
 * Shared shell for every /auth route: an image panel on the left (60%, large screens only) and the
 * page's own content on the right (40%). Mounted from the auth-root layout at `app/auth/layout.tsx`.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const copy = pathname.endsWith('/register')
    ? COPY.register
    : pathname.endsWith('/login')
      ? COPY.login
      : COPY.default;

  return (
    <div className="grid min-h-svh w-full lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <AuthShowcase copy={copy} />
      <main className="relative flex min-h-svh flex-col bg-background">
        <header className="flex items-center justify-between p-6 md:px-14 lg:justify-end">
          <Link href="/" className="flex items-center gap-2 lg:hidden">
            <BrandMark className="size-8" />
            <span className="text-base font-semibold tracking-tight">Restro</span>
          </Link>
          <Link
            href="/"
            className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Back to home
          </Link>
        </header>
        <div className="flex flex-1 items-center justify-center px-6 pb-16 md:px-14">
          <div className="w-full max-w-[420px]">{children}</div>
        </div>
      </main>
    </div>
  );
}
