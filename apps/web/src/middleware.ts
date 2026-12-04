import { isRegistrationOpen, parseIpWhitelist } from '@rms/shared/server';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * Sign-up gate (REST-129). Runs before the page renders, so a visitor without access is redirected
 * at once and never sees the register form. The API enforces the same rules again.
 */
export const config = {
  matcher: '/auth/register',
  runtime: 'nodejs',
};

export function middleware(request: NextRequest): NextResponse {
  const open = isRegistrationOpen({
    ip: visitorAddress(request),
    providedKey: request.nextUrl.searchParams.get('key') ?? undefined,
    accessKey: process.env.REGISTRATION_ACCESS_KEY,
    whitelist: parseIpWhitelist(process.env.REGISTER_IP_WHITELIST),
  });
  if (!open) return NextResponse.redirect(new URL('/book-demo', request.url));
  return NextResponse.next();
}

/**
 * The proxy appends the address it received from the client to X-Forwarded-For (nginx and Caddy
 * both do), so the last entry is the visitor. Without the header the request did not pass a proxy,
 * so it is local.
 */
function visitorAddress(request: NextRequest): string {
  const last = request.headers.get('x-forwarded-for')?.split(',').pop()?.trim();
  return last && last.length > 0 ? last : '127.0.0.1';
}
