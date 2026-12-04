import type { Metadata } from 'next';
import { type ReactElement, Suspense } from 'react';

import QuickLog from '@/containers/Waste/QuickLog';

export const metadata: Metadata = {
  title: 'Log waste | Restaurant Management System',
  description: 'Log waste with one photo.',
};

/** Suspense: the log reads `?void=` (a dish voided after cooking, REST-115). */
export default function LogWastePage(): ReactElement {
  return (
    <Suspense>
      <QuickLog />
    </Suspense>
  );
}
