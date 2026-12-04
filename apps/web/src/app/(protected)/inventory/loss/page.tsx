import type { Metadata } from 'next';
import { Suspense } from 'react';

import LossDetectiveOverview from '@/containers/LossDetective/Overview';

export const metadata: Metadata = {
  title: 'Loss Detective | Restaurant Management System',
  description: 'Inventory variance analysis, live flags and AI case investigations.',
};

export default function LossDetectivePage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-7xl px-4 py-10 text-center text-sm text-muted-foreground">
          Loading Loss Detective…
        </div>
      }
    >
      <LossDetectiveOverview />
    </Suspense>
  );
}
