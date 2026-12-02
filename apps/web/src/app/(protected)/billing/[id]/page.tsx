import type { ReactElement } from 'react';

import BillDetails from '@/containers/Billing/Details';
import { getBillingReturnTo } from '@/containers/Billing/navigation';

export default async function BillPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}): Promise<ReactElement> {
  const [{ id }, { returnTo }] = await Promise.all([params, searchParams]);
  return <BillDetails id={id} returnTo={getBillingReturnTo(returnTo)} />;
}
