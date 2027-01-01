'use client';

import { Button } from '@rms/ui/button';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';

import { AdminShell } from '@/components/AdminShell';
import { useAdminSession } from '@/lib/auth';

export default function AppLayout({ children }: { children: ReactNode }) {
  const { status, admin, signOut, retry } = useAdminSession();
  const router = useRouter();

  useEffect(() => {
    if (status === 'signed-out') router.replace('/login');
  }, [status, router]);

  if (status === 'error') {
    return (
      <main
        role="alert"
        className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <h1 className="text-lg font-semibold">Couldn&apos;t load your account</h1>
        <p className="text-sm text-muted-foreground">
          The server didn&apos;t respond as expected. You&apos;re still signed in.
        </p>
        <div className="flex gap-2">
          <Button onClick={retry}>Try again</Button>
          <Button variant="outline" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </main>
    );
  }

  if (!admin) {
    return (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        Loading…
      </p>
    );
  }

  return (
    <AdminShell admin={admin} onSignOut={signOut}>
      {children}
    </AdminShell>
  );
}
