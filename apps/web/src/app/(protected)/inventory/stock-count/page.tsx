import type { Metadata } from 'next';

import StockCounts from '@/containers/StockCount';

export const metadata: Metadata = {
  title: 'Stock count | Restaurant Management System',
  description: 'Count stock on the shelves and apply the counts to inventory.',
};

export default StockCounts;
