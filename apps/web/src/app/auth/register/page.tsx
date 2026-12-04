import type { Metadata } from 'next';

import Register from '@/containers/Auth/Register';

export const metadata: Metadata = {
  title: 'Register | Restaurant Management System',
  description: 'Create an account for the restaurant management dashboard.',
};

type RegisterPageProps = { searchParams: Promise<{ key?: string | string[] }> };

/**
 * Internal sign-up only. The access gate runs in src/middleware.ts before this renders; the key
 * from the URL is passed on so the form can send it with the sign-up request.
 */
export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const { key } = await searchParams;
  return <Register accessKey={typeof key === 'string' ? key : undefined} />;
}
