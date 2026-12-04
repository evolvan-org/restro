import type { Request } from 'express';

/**
 * The caller's IP for per-IP rate limits. Only the real client address when `TRUST_PROXY=true`
 * behind the reverse proxy; otherwise every request shares the proxy's address.
 */
export function clientIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}
