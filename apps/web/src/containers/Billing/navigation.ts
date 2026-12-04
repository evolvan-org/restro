export function getBillingReturnTo(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string' && (value === '/billing' || value.startsWith('/billing?'))) {
    return value;
  }
  return undefined;
}

export function withBillingReturnTo(href: string, returnTo?: string): string {
  return returnTo ? `${href}?${new URLSearchParams({ returnTo }).toString()}` : href;
}
