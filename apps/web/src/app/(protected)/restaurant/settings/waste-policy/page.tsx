import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import { WastePolicySettings } from '@/containers/Waste/WasteSettings';

export const metadata: Metadata = {
  title: 'Waste Policy | Restaurant Management System',
  description: 'Daily waste threshold, single-entry limit and escalation.',
};

export default function WastePolicyPage(): ReactElement {
  return <WastePolicySettings />;
}
