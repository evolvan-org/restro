import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './globals.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import Providers from './providers';

export const metadata: Metadata = {
  title: 'Restro Master Admin',
  description: 'Restaurants, packages and plans, for the Restro team.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
