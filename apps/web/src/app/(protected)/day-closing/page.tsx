import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import DayClosing from '@/containers/DayClosing';

export const metadata: Metadata = {
  title: 'Day Closing | Restaurant Management System',
  description: 'Reconcile cash, card, UPI and GST for the business day and lock it.',
};

export default function DayClosingPage(): ReactElement {
  return <DayClosing />;
}
