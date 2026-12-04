import type { Metadata } from 'next';
import Script from 'next/script';

import Landing from '@/containers/Landing';

export const metadata: Metadata = {
  title: 'Restro — The restaurant one step ahead',
  description:
    'Floor, kitchen, bar, billing and store in one system, with Restro AI watching every table with you.',
};

/** Inlined at build time; unset in dev and previews, so only production reports traffic. */
const CF_ANALYTICS_TOKEN = process.env.NEXT_PUBLIC_CF_ANALYTICS_TOKEN?.trim();

export default function HomePage() {
  return (
    <>
      <Landing />
      {CF_ANALYTICS_TOKEN && (
        // Cloudflare Web Analytics (REST-129): cookieless, landing page only.
        <Script
          defer
          strategy="afterInteractive"
          src="https://static.cloudflareinsights.com/beacon.min.js"
          data-cf-beacon={JSON.stringify({ token: CF_ANALYTICS_TOKEN })}
        />
      )}
    </>
  );
}
