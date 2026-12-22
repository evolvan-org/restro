import type { AdminRestaurantDetail, AdminRestaurantRow } from '@rms/api-contract';
import { CORE_MODULES, FEATURE_META } from '@rms/entitlements';
import { formatRupees, paiseToRupees } from '@rms/shared';
import { Button } from '@rms/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@rms/ui/sheet';
import { type ReactElement, type ReactNode, useState } from 'react';

import { LoadError } from '@/components/LoadError';
import { useAdminSession } from '@/lib/auth';
import { formatAgo, formatDate } from '@/lib/dates';
import { MODULE_GROUPS, MODULE_TOTAL, moduleCount } from '@/lib/modules';
import { useAdminRestaurant } from '@/services/restaurants';

import { AuditTrail } from './AuditTrail';
import { ChangePlanDialog } from './ChangePlanDialog';
import { EntitlementToggleDialog } from './EntitlementToggleDialog';
import { extendLabel, ExtendTrialDialog } from './ExtendTrialDialog';
import { canExtend, planDates, planStatus, planTerm } from './plan';
import { StatusPill } from './StatusPill';

/** `restaurant` is the clicked row: it fills the header while the details load. */
export function RestaurantDrawer({
  restaurant,
  open,
  onClose,
}: {
  restaurant: AdminRestaurantRow;
  open: boolean;
  onClose: () => void;
}): ReactElement {
  const detail = useAdminRestaurant(open ? restaurant.id : null);
  const { admin } = useAdminSession();
  const shown = detail.data ?? restaurant;
  const contact = [shown.owner?.name, shown.owner?.phone, shown.owner?.email].filter(Boolean);

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto bg-background data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:lg:max-w-[520px]">
        <div className="flex flex-col gap-1.5 border-b bg-card px-6 pt-5.5 pr-14 pb-4">
          <SheetTitle className="text-xl font-bold">{shown.name}</SheetTitle>
          <SheetDescription className="text-[13px]">
            {contact.length > 0 ? contact.join(' · ') : 'No owner account'}
          </SheetDescription>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <StatusPill status={planStatus(shown)} />
            {shown.staffCount} staff ·{' '}
            {shown.lastActiveAt
              ? `active ${formatAgo(new Date(shown.lastActiveAt), new Date()).replace(/^[JY]/, (letter) => letter.toLowerCase())}`
              : 'never active'}
          </div>
        </div>
        <div className="flex flex-col gap-5.5 px-6 pt-5 pb-8">
          {detail.data ? (
            <Details restaurant={detail.data} canEdit={admin?.role === 'SUPER_ADMIN'} />
          ) : detail.isError ? (
            <LoadError
              title="Couldn't load this restaurant"
              path={`/admin/restaurants/${restaurant.id}`}
              error={detail.error}
              failedAt={detail.errorUpdatedAt}
              onRetry={() => void detail.refetch()}
            />
          ) : (
            <div role="status" aria-label="Loading details" className="flex flex-col gap-5.5">
              {['h-44', 'h-9', 'h-56'].map((height) => (
                <div key={height} className={`animate-pulse rounded-[10px] bg-muted ${height}`} />
              ))}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Details({
  restaurant,
  canEdit,
}: {
  restaurant: AdminRestaurantDetail;
  canEdit: boolean;
}): ReactElement {
  return (
    <>
      <Section title="Subscription">
        <Subscription restaurant={restaurant} />
      </Section>
      {canEdit && (
        <Section title="Override actions">
          <OverrideActions restaurant={restaurant} />
        </Section>
      )}
      <Section
        title={`Entitlements · ${
          restaurant.subscription ? moduleCount(restaurant.entitlements.length) : 0
        } of ${MODULE_TOTAL} modules`}
      >
        <Entitlements restaurant={restaurant} />
      </Section>
      <Section title="Audit trail">
        <AuditTrail entries={restaurant.audit} />
      </Section>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

function priceLabel({
  status,
  interval,
  complimentary,
  subscription,
}: AdminRestaurantDetail): string {
  if (complimentary) return 'No charge';
  const pricePaise = subscription?.pricePaise ?? null;
  if (pricePaise === null) return status === 'TRIALING' || !interval ? 'Free trial' : '—';
  const term = interval === 'ANNUAL' ? 'year' : 'month';
  return `${formatRupees(paiseToRupees(pricePaise))} / ${term} + GST`;
}

function Subscription({ restaurant }: { restaurant: AdminRestaurantDetail }): ReactElement {
  const { package: pkg, subscription } = restaurant;
  if (!pkg || !subscription) {
    return (
      <p className="rounded-[10px] border bg-card px-4 py-3.5 text-muted-foreground">
        This restaurant has no package.
      </p>
    );
  }

  const dates = planDates(restaurant, new Date());
  const rows = [
    [
      'Package',
      `${pkg.name} · ${restaurant.complimentary ? 'Complimentary' : planTerm(restaurant)}`,
    ],
    ['Price locked', priceLabel(restaurant)],
    ['Started', formatDate(new Date(subscription.startedAt))],
    [dates.name, dates.date],
  ];
  if (subscription.pendingPackage) {
    const from = subscription.pendingChangeAt;
    rows.push([
      'Scheduled change',
      subscription.pendingPackage.name + (from ? ` from ${formatDate(new Date(from))}` : ''),
    ]);
  }

  return (
    <dl className="rounded-[10px] border bg-card px-4 py-1 text-[13.5px]">
      {rows.map(([name, value]) => (
        <div key={name} className="flex justify-between gap-4 border-b py-2.5 last:border-b-0">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="text-right font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function OverrideActions({ restaurant }: { restaurant: AdminRestaurantDetail }): ReactElement {
  const [dialog, setDialog] = useState<'package' | 'extend' | 'modules' | null>(null);
  const close = (): void => setDialog(null);
  const { subscription } = restaurant;
  const extendable = canExtend(restaurant);
  const hints = !subscription
    ? ['Give the restaurant a package before extending it or changing modules.']
    : [
        !extendable && 'This plan has no end date to extend.',
        subscription.isAllAccess &&
          `${restaurant.package?.name} includes every module, so there are none to grant or revoke.`,
      ].filter((hint) => hint !== false);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setDialog('package')}>
          Change package
        </Button>
        <Button variant="outline" disabled={!extendable} onClick={() => setDialog('extend')}>
          {extendLabel(restaurant)}
        </Button>
        <Button
          variant="outline"
          disabled={!subscription || subscription.isAllAccess}
          onClick={() => setDialog('modules')}
        >
          Grant or revoke a module
        </Button>
      </div>
      {hints.length > 0 && <p className="text-xs text-muted-foreground">{hints.join(' ')}</p>}
      {dialog === 'package' && <ChangePlanDialog restaurant={restaurant} onClose={close} />}
      {dialog === 'extend' && <ExtendTrialDialog restaurant={restaurant} onClose={close} />}
      {dialog === 'modules' && <EntitlementToggleDialog restaurant={restaurant} onClose={close} />}
    </>
  );
}

const CHIP = 'rounded-md border px-2 py-1 text-xs';

function Entitlements({ restaurant }: { restaurant: AdminRestaurantDetail }): ReactElement {
  const sources = new Map(restaurant.entitlements.map((row) => [row.featureKey, row.source]));
  const { subscription } = restaurant;

  return (
    <>
      <ModuleArea name="Core operations">
        {CORE_MODULES.map((name) => (
          <li
            key={name}
            className={subscription ? `${CHIP} bg-card` : `${CHIP} text-muted-foreground`}
          >
            {name}
          </li>
        ))}
      </ModuleArea>
      {MODULE_GROUPS.map(({ group, features }) => (
        <ModuleArea key={group} name={group}>
          {features.map((key) => {
            const { label } = FEATURE_META[key];
            const source = sources.get(key);
            if (source === 'GRANT') {
              return (
                <li key={key} className={`${CHIP} border-amber-500 bg-amber-100 text-amber-900`}>
                  {label} · granted
                </li>
              );
            }
            return source ? (
              <li key={key} className={`${CHIP} bg-card`}>
                {label}
              </li>
            ) : (
              <li key={key} className={`${CHIP} text-muted-foreground line-through`}>
                {label}
                <span className="sr-only"> (not included)</span>
              </li>
            );
          })}
        </ModuleArea>
      ))}
      {subscription && !subscription.isAllAccess && (
        <p className="text-xs text-muted-foreground">
          Snapshot taken when the package was bought. Later edits to the package don&apos;t change
          it.
        </p>
      )}
    </>
  );
}

function ModuleArea({ name, children }: { name: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-[12.5px] font-semibold">{name}</h4>
      <ul className="flex flex-wrap gap-1.5">{children}</ul>
    </div>
  );
}
