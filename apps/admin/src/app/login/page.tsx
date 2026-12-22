'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { LoginForm } from '@/components/LoginForm';
import { useAdminSession } from '@/lib/auth';

export default function LoginPage() {
  const { status } = useAdminSession();
  const router = useRouter();

  useEffect(() => {
    if (status === 'signed-in') router.replace('/restaurants');
  }, [status, router]);

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex w-full max-w-100 flex-col gap-6">
        <div className="flex items-center gap-2.5">
          <div
            aria-hidden="true"
            className="flex size-9 items-center justify-center rounded-[9px] bg-(--espresso) font-bold text-(--amber)"
          >
            R
          </div>
          <span className="text-xl font-bold">Restro</span>
          <span className="rounded-full bg-(--espresso) px-2 py-0.5 text-xs font-semibold text-(--cream)">
            Master Admin
          </span>
        </div>
        <LoginForm />
      </div>
    </main>
  );
}
