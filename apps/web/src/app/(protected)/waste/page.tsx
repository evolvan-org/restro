import type { Metadata } from 'next';

import WasteHome from '@/containers/Waste/WasteHome';

export const metadata: Metadata = {
  title: 'Waste | Restaurant Management System',
  description: 'Waste logged by the kitchen and bar, against the daily limit.',
};

export default WasteHome;
