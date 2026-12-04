import type { Metadata } from 'next';

import DemoStudio from '@/components/BookDemo/DemoStudio';

export const metadata: Metadata = {
  title: 'Book a demo | Restro',
  description: 'Tell us about your restaurant and we will walk you through Restro.',
};

/** Public "Book a demo" page (REST-129). Self-serve registration links point here. */
export default function BookDemoPage() {
  return <DemoStudio />;
}
