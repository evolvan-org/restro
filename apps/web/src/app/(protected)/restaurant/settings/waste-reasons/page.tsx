import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import { WasteReasonsSettings } from '@/containers/Waste/WasteSettings';

export const metadata: Metadata = {
  title: 'Waste Reasons | Restaurant Management System',
  description: 'Reasons staff pick when logging waste.',
};

export default function WasteReasonsPage(): ReactElement {
  return <WasteReasonsSettings />;
}
