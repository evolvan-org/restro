import type { Metadata } from 'next';
import Link from 'next/link';

import DemoRequestForm from '@/components/DemoRequestForm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = {
  title: 'Book a demo | Restro',
  description: 'Tell us about your restaurant and we will walk you through Restro.',
};

/** Public "Book a demo" page (REST-129). Self-serve registration links point here. */
export default function BookDemoPage() {
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-xl space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Book a demo</CardTitle>
            <CardDescription>
              Tell us about your restaurant and we&apos;ll walk you through Restro.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DemoRequestForm idPrefix="page" />
          </CardContent>
        </Card>
        <p className="text-center text-sm text-muted-foreground">
          <Link href="/" className="underline underline-offset-4">
            Back to home
          </Link>
          {' · '}
          Already a customer?{' '}
          <Link href="/auth/login" className="underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
