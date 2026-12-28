import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import DispatchSettings from '@/containers/DispatchSettings';

export const metadata: Metadata = {
  title: 'Order Dispatch Settings | Restaurant Management System',
  description: 'Check ready orders at a dispatch table before they go to guests.',
};

export default function DispatchSettingsPage(): ReactElement {
  return <DispatchSettings />;
}
