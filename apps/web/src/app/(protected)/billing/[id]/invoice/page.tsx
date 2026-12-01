import type { ReactElement } from 'react';

import Invoice from '@/containers/Billing/Invoice';
import { getBillingReturnTo } from '@/containers/Billing/navigation';

export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}): Promise<ReactElement> {
  const [{ id }, { returnTo }] = await Promise.all([params, searchParams]);
  return <Invoice id={id} returnTo={getBillingReturnTo(returnTo)} />;
}
