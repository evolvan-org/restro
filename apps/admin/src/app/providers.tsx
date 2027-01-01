'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { type ReactNode, useState } from 'react';
import { Toaster } from 'sonner';

import { AuthProvider } from '@/lib/auth';

const MAX_RETRIES = 2;
const STALE_TIME = 60_000; // 1 minute

/** A 401 or 404 won't change on a retry. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  return failureCount < MAX_RETRIES && status !== 401 && status !== 404;
}

export default function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: STALE_TIME, refetchOnWindowFocus: false, retry: shouldRetry },
        },
      }),
  );

  return (
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
      <Toaster position="top-right" richColors closeButton />
    </QueryClientProvider>
  );
}
