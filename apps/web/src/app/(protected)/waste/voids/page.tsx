import type { Metadata } from 'next';

import { VoidInbox } from '@/containers/Waste/VoidResolution';

export const metadata: Metadata = {
  title: 'Voided dishes | Restaurant Management System',
  description: 'Say what happened to dishes voided after the kitchen started them.',
};

export default VoidInbox;
