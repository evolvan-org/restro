// Plain class strings, kept out of the 'use client' PageHeader module: a server component that
// imports a value from a client module gets a client reference, not the string.

/**
 * A rail pinned under the 3.5rem app header at full height from `md` up, above the bottom nav where
 * it shows. It scrolls on its own, so only the middle column scrolls with the page.
 */
export const STICKY_RAIL_MD =
  'md:sticky md:top-14 md:h-[calc(100svh_-_3.5rem_-_var(--mobile-bottom-bar-height,0px))] md:self-start md:overflow-y-auto md:overscroll-contain';
/** As `STICKY_RAIL_MD`, from `xl` up: a right-hand detail panel that stacks under the list below it. */
export const STICKY_RAIL_XL =
  'xl:sticky xl:top-14 xl:h-[calc(100svh_-_3.5rem_-_var(--mobile-bottom-bar-height,0px))] xl:self-start xl:overflow-y-auto xl:overscroll-contain';

/** Root of a full-width page under the app header: no centring box and no top padding. */
export const PAGE_ROOT = 'flex min-h-[calc(100svh-3.5rem)] flex-col px-4 pb-6 sm:px-6';
