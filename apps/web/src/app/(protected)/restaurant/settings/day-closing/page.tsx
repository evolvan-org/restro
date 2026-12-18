import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import DayClosingSettings from '@/containers/DayClosingSettings';

export const metadata: Metadata = {
  title: 'Day Closing Settings | Restaurant Management System',
  description: 'Set when the business day rolls over and when a cash variance needs a note.',
};

export default function DayClosingSettingsPage(): ReactElement {
  return <DayClosingSettings />;
}
