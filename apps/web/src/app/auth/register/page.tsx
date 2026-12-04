import { isRegistrationOpen, parseIpWhitelist } from '@rms/shared/server';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import Register from '@/containers/Auth/Register';

export const metadata: Metadata = {
  title: 'Register | Restaurant Management System',
  description: 'Create an account for the restaurant management dashboard.',
};

type RegisterPageProps = { searchParams: Promise<{ key?: string | string[] }> };

/**
 * Sign-up is internal only (REST-129). Visitors without the access key, or from an address off
 * REGISTER_IP_WHITELIST, are sent to the demo page. The API enforces the same rules again, so this
 * check only keeps the form from showing to people who cannot use it.
 */
export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const { key } = await searchParams;
  const providedKey = typeof key === 'string' ? key : undefined;

  const open = isRegistrationOpen({
    ip: await visitorAddress(),
    providedKey,
    accessKey: process.env.REGISTRATION_ACCESS_KEY,
    whitelist: parseIpWhitelist(process.env.REGISTER_IP_WHITELIST),
  });
  if (!open) redirect('/book-demo');

  return <Register accessKey={providedKey} />;
}

/**
 * The proxy appends the address it received from the client to X-Forwarded-For (nginx and Caddy both
 * do), so the last entry is the visitor. Without the header the request did not pass a proxy, so it
 * is local, and the web port is only reachable from the host in production.
 */
async function visitorAddress(): Promise<string> {
  const forwarded = (await headers()).get('x-forwarded-for');
  const last = forwarded?.split(',').pop()?.trim();
  return last && last.length > 0 ? last : '127.0.0.1';
}
