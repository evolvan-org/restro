'use client';

import type { WasteOverviewResponse, WasteStation } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactElement, useState } from 'react';

import HubTabs from '@/components/HubTabs';
import { buttonVariants } from '@/components/ui/button';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { useProfile } from '@/services/api/requests/profile';
import { usePendingVoids } from '@/services/api/requests/voids';
import {
  useWasteEntries,
  useWasteOverview,
  useWasteReviewCount,
  useWasteToday,
} from '@/services/api/requests/waste';

import EntrySheet from './EntrySheet';
import { PhotoMissingList } from './PhotoMissing';
import { LogWasteButton } from './PhotoSourceMenu';
import { quantityLabel, rupees, WasteMeter, WastePhoto, WasteStatusBadge } from './waste-ui';

/**
 * Overview · Log · Review for people who see everyone's waste; Today · Log for staff, whose
 * "Today" is their own home (meter and today's logs).
 */
export function WasteTabs(): ReactElement {
  const pathname = usePathname();
  const { can } = usePermissions();
  const reviewCount = useWasteReviewCount(can(Permission.WASTE_REVIEW));
  const tabs = [
    { href: '/waste', label: can(Permission.WASTE_READ) ? 'Overview' : 'Today', show: true },
    { href: '/waste/log', label: 'Log', show: true },
    {
      href: '/waste/review',
      label: reviewCount ? `Review · ${reviewCount}` : 'Review',
      show: can(Permission.WASTE_REVIEW),
    },
  ].filter((tab) => tab.show);
  // The Inventory hub tabs sit above the Waste views, so every Waste view shows them.
  return (
    <>
      {/* REST-176: move into the sticky page toolbar once it lands. */}
      <HubTabs hub="inventory" />
      <nav
        aria-label="Waste views"
        className="flex flex-wrap gap-1 rounded-xl border bg-card p-1.5"
        data-tour="waste-tabs"
      >
        {tabs.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={buttonVariants({ variant: active ? 'secondary' : 'ghost' })}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}

export function WasteHeader({ subtitle }: { subtitle: string }): ReactElement {
  const { can } = usePermissions();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Waste</h1>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {can(Permission.WASTE_LOG) && (
        <span className="inline-flex" data-tour="waste-log">
          <LogWasteButton />
        </span>
      )}
    </div>
  );
}

const todayLabel = (): string =>
  new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

export default function WasteHome(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.WASTE_LOG, Permission.WASTE_READ]);
  const { can } = usePermissions();
  if (!allowed) return null;
  return can(Permission.WASTE_READ) ? <ManagerOverview /> : <StaffHome />;
}

/** REST-115: dishes voided after cooking started that still need an answer from the station. */
function PendingVoidsBanner(): ReactElement | null {
  const pending = usePendingVoids(undefined);
  const count = pending.data?.length ?? 0;
  if (!count) return null;
  return (
    <Link
      href="/waste/voids"
      className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
    >
      <span className="flex-1">
        {count} voided dish{count === 1 ? '' : 'es'} need{count === 1 ? 's' : ''} an answer
      </span>
      <span aria-hidden>›</span>
    </Link>
  );
}

// ---- Staff: my logs today ------------------------------------------------------

function StaffHome(): ReactElement {
  const profile = useProfile();
  const [openId, setOpenId] = useState<string | null>(null);
  const today = useWasteToday();
  const day = today.data?.day;
  const mine = useWasteEntries(
    { mine: true, page: 1, pageSize: 50, ...(day && { from: day, to: day }) },
    Boolean(day),
  );
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-md flex-col">
      <div className="flex-1 space-y-4 px-4 py-5">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Waste</h1>
          {profile.data && <p className="text-sm text-muted-foreground">{profile.data.name}</p>}
        </div>
        {/* REST-176: move into the sticky page toolbar once it lands. */}
        <HubTabs hub="inventory" />
        <PendingVoidsBanner />
        <PhotoMissingList />
        {today.data && (
          <div className="rounded-xl border bg-card p-4">
            <WasteMeter day={today.data} />
          </div>
        )}
        <section className="space-y-1">
          <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Your logs today
          </h2>
          {mine.isLoading && <p className="py-3 text-sm text-muted-foreground">Loading…</p>}
          {mine.data?.data.length === 0 && (
            <p className="py-3 text-sm text-muted-foreground">Nothing logged yet today.</p>
          )}
          <ul>
            {mine.data?.data.map((entry) => (
              <li key={entry.id} className="border-b">
                <button
                  type="button"
                  onClick={() => setOpenId(entry.id)}
                  className="flex w-full items-center gap-3 py-3 text-left outline-none focus-visible:bg-muted/50"
                >
                  <WastePhoto entryId={entry.id} alt="" className="size-10 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{entry.itemName}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {quantityLabel(entry)} · {entry.reason.name}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <div className="text-sm font-medium tabular-nums">{rupees(entry.cost)}</div>
                    <WasteStatusBadge status={entry.status} />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="sticky bottom-0 border-t bg-background p-4">
        <LogWasteButton size="lg" className="h-12 w-full" />
      </div>
      <EntrySheet entryId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

// ---- Manager: allowance meter first ------------------------------------------

const STATIONS: { value: WasteStation | 'ALL'; label: string }[] = [
  { value: 'ALL', label: 'All stations' },
  { value: 'KITCHEN', label: 'Kitchen' },
  { value: 'BAR', label: 'Bar' },
];

function ManagerOverview(): ReactElement {
  const [station, setStation] = useState<WasteStation | 'ALL'>('ALL');
  const overview = useWasteOverview(station === 'ALL' ? {} : { station });
  const data = overview.data;
  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <WasteHeader subtitle={`${todayLabel()} · Kitchen and Bar`} />
      <WasteTabs />
      <PhotoMissingList />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Station">
        {STATIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={station === option.value}
            onClick={() => setStation(option.value)}
            className={cn(
              'h-9 rounded-full border px-4 text-sm font-medium',
              station === option.value
                ? 'border-primary bg-primary text-primary-foreground'
                : 'bg-card',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      {overview.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {data && <OverviewBody data={data} />}
    </div>
  );
}

function Kpi({
  label,
  value,
  detail,
  tone,
  href,
}: {
  label: string;
  value: string;
  detail: string;
  tone?: 'amber' | 'blue';
  href?: string;
}): ReactElement {
  const body = (
    <>
      <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </div>
      <div
        className={cn(
          'mt-1 text-2xl font-semibold',
          tone === 'amber' && 'text-amber-800',
          tone === 'blue' && 'text-blue-800',
        )}
      >
        {value}
      </div>
      <div className="text-xs text-muted-foreground">{detail}</div>
    </>
  );
  const className = cn(
    'rounded-xl border bg-card p-4',
    tone === 'amber' && 'border-amber-200 bg-amber-50/60',
  );
  return href ? (
    <Link href={href} className={cn(className, 'block hover:bg-muted/50')}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

function OverviewBody({ data }: { data: WasteOverviewResponse }): ReactElement {
  const { totals, today } = data;
  const threshold = Number(today.thresholdPct);
  const maxPercent = Math.max(
    threshold * 1.5,
    ...data.trend.map((day) => Number(day.percent ?? 0)),
  );
  const maxReason = Math.max(1, ...data.byReason.map((row) => Number(row.cost)));
  const maxItem = Math.max(1, ...data.byItem.map((row) => Number(row.cost)));
  return (
    <div className="space-y-5">
      <div className="rounded-xl border bg-card p-5">
        <WasteMeter day={today} large />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Entries today"
          value={String(totals.entries)}
          detail={`${totals.kitchen} Kitchen · ${totals.bar} Bar`}
        />
        <Kpi
          label="Needs review"
          value={String(totals.needsReview)}
          detail={
            totals.needsReview
              ? `${rupees(totals.needsReviewCost)} · over limit`
              : 'Nothing waiting'
          }
          tone={totals.needsReview ? 'amber' : undefined}
          href="/waste/review"
        />
        <Kpi
          label="In buffer"
          value={String(totals.inBuffer)}
          detail={`${rupees(totals.inBufferCost)} not counted`}
          tone="blue"
        />
        <Kpi label="Total waste" value={rupees(totals.totalCost)} detail="before buffer" />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <section className="rounded-xl border bg-card p-5 lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-medium">Last 14 days · beyond buffer</h2>
            <span className="text-xs text-muted-foreground">Days over the limit in amber</span>
          </div>
          <div className="relative mt-4 flex h-44 items-end gap-1.5 border-b">
            <div
              className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-amber-500"
              style={{ bottom: `${(threshold / maxPercent) * 100}%` }}
            >
              <span className="absolute -top-5 right-0 text-[11px] text-amber-800">
                Limit {threshold.toFixed(1)}%
              </span>
            </div>
            {data.trend.map((day) => {
              const percent = Number(day.percent ?? 0);
              return (
                <div
                  key={day.day}
                  className="flex h-full flex-1 flex-col justify-end"
                  title={`${day.day}: ${day.percent ?? '—'}%`}
                >
                  <div
                    className={cn(
                      'w-full rounded-t-sm',
                      percent > threshold ? 'bg-amber-500' : 'bg-muted',
                    )}
                    style={{
                      height: `${Math.max(day.percent === null ? 0 : 2, (percent / maxPercent) * 100)}%`,
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex gap-1.5 text-center text-[11px] text-muted-foreground">
            {data.trend.map((day) => (
              <span key={day.day} className="flex-1">
                {Number(day.day.slice(8))}
              </span>
            ))}
          </div>
          {/* Clip the wrapper so the table's intrinsic height cannot extend the page. */}
          <div className="sr-only">
            <table>
              <caption>Waste beyond buffer per day</caption>
              <tbody>
                {data.trend.map((day) => (
                  <tr key={day.day}>
                    <th scope="row">{day.day}</th>
                    <td>{day.percent === null ? 'no sales' : `${day.percent}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <div className="space-y-5">
          <Breakdown title="By reason · today" rows={data.byReason} max={maxReason} />
          <Breakdown title="By item · today" rows={data.byItem} max={maxItem} />
        </div>
      </div>
    </div>
  );
}

function Breakdown({
  title,
  rows,
  max,
}: {
  title: string;
  rows: { name: string; cost: string }[];
  max: number;
}): ReactElement {
  return (
    <section className="rounded-xl border bg-card p-5">
      <h2 className="font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No waste logged today.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {rows.map((row) => (
            <li key={row.name} className="text-sm">
              <div className="flex justify-between gap-2">
                <span className="truncate">{row.name}</span>
                <span className="font-medium tabular-nums">{rupees(row.cost)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden>
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${(Number(row.cost) / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
