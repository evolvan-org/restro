import { createHash, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

/**
 * Access rules for the internal restaurant sign-up page and its API (REST-129). Registration is
 * open only when BOTH hold:
 *   1. the visitor presents the access key that matches REGISTRATION_ACCESS_KEY, and
 *   2. when REGISTER_IP_WHITELIST is set, the visitor's address is on that list.
 * Node-only (uses node:net and node:crypto): import it from server code, never from a client
 * component.
 */

/** Splits the comma-separated IP/CIDR whitelist env value. Blank entries are ignored. */
export function parseIpWhitelist(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/** A plain IPv4/IPv6 address, or an address with a CIDR prefix, e.g. `203.0.113.7` or `10.0.0.0/8`. */
export function isValidIpEntry(entry: string): boolean {
  const [address, prefix, ...rest] = entry.split('/');
  if (rest.length > 0 || !address) return false;
  const family = isIP(address);
  if (family === 0) return false;
  if (prefix === undefined) return true;
  const max = family === 4 ? 32 : 128;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= max;
}

/** Strips the IPv4-mapped prefix Node adds to IPv4 clients on dual-stack sockets. */
function normaliseAddress(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

/** True when `ip` falls inside any whitelist entry. Invalid entries never match. */
export function isIpAllowed(ip: string, entries: readonly string[]): boolean {
  const address = normaliseAddress(ip);
  const family = isIP(address);
  if (family === 0) return false;
  const list = new BlockList();
  for (const entry of entries) {
    if (!isValidIpEntry(entry)) continue;
    const [network, prefix] = entry.split('/');
    const type = isIP(network ?? '') === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) list.addAddress(network ?? '', type);
    else list.addSubnet(network ?? '', Number(prefix), type);
  }
  return list.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

/** Constant-time comparison of the presented key with the configured one. */
export function isAccessKeyValid(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  if (!provided || !expected) return false;
  // Hash both sides first so the comparison length never depends on the key length.
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export type RegistrationAccess = {
  /** Visitor address as seen by the server (already behind the trusted proxy, if any). */
  ip: string;
  /** Key the visitor presented, if any. */
  providedKey?: string;
  /** Configured REGISTRATION_ACCESS_KEY. Unset means registration is closed. */
  accessKey?: string;
  /** Parsed REGISTER_IP_WHITELIST. Empty means no address restriction. */
  whitelist: readonly string[];
};

export function isRegistrationOpen(access: RegistrationAccess): boolean {
  if (!isAccessKeyValid(access.providedKey, access.accessKey)) return false;
  return access.whitelist.length === 0 || isIpAllowed(access.ip, access.whitelist);
}
