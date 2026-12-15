import './globals.css';

import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import AppLayout from '@/components/AppLayout';
import { initializeStaffPreferences } from '@/components/StaffPreferences/initialize';
import AppProvider from '@/providers';

export const metadata: Metadata = {
  title: 'Restaurant Management System',
  description: 'Modern, scalable restaurant management platform.',
};

export const viewport: Viewport = {
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: initializeStaffPreferences }} />
      </head>
      <body>
        <AppProvider>
          <AppLayout>{children}</AppLayout>
        </AppProvider>
      </body>
    </html>
  );
}
