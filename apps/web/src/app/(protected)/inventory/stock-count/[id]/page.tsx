'use client';

import { useParams } from 'next/navigation';
import type { ReactElement } from 'react';

import CountSheet from '@/containers/StockCount/CountSheet';

export default function StockCountSheetPage(): ReactElement | null {
  const { id } = useParams<{ id: string }>();
  return <CountSheet id={id} />;
}
