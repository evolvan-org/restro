import type { Metadata } from 'next';

import Landing from '@/containers/Landing';

export const metadata: Metadata = {
  title: 'Restro — The restaurant one step ahead',
  description:
    'Floor, kitchen, bar, billing and store in one system, with Restro AI watching every table with you.',
};

export default function HomePage() {
  return <Landing />;
}
