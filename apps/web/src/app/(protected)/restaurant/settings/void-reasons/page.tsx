import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import VoidReasonsSettings from '@/containers/RestaurantSettings/VoidReasons';

export const metadata: Metadata = {
  title: 'Void Reasons | Restaurant Management System',
  description: 'Reasons staff pick when voiding an order or a sent item.',
};

export default function VoidReasonsPage(): ReactElement {
  return <VoidReasonsSettings />;
}
