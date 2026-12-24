import Link from 'next/link';
import type { ReactElement } from 'react';

import { PAGE_ROOT, PageHeader } from '@/components/PageHeader';

export default function Support(): ReactElement {
  return (
    <main className={`${PAGE_ROOT} max-w-2xl gap-4 pt-6`}>
      <PageHeader title="Contact support" />
      <p>
        Contact your restaurant administrator for account access, printer setup, or problems using
        Restro.
      </p>
      <Link href="/profile" className="underline">
        View your account details
      </Link>
    </main>
  );
}
