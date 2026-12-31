'use client';

import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import Link from 'next/link';
import { type ReactElement, type ReactNode, useEffect } from 'react';

import {
  SETTINGS_PATH,
  visibleSettingsGroups,
} from '@/app/(protected)/restaurant/settings/settings-nav';
import { initialsOf } from '@/components/AppSidebar/navigation';
import { Button } from '@/components/ui/button';
import useShowApiError from '@/hooks/api/useShowApiError';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { formatTrialEnd } from '@/lib/trial';
import { formatRoleLabel } from '@/lib/utils';
import { useProfile } from '@/services/api/requests/profile';

const LINK_CLASS =
  'flex min-h-11 items-center rounded-sm text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-[30px]';

function ProfileRow({
  label,
  value,
  link,
}: {
  label: string;
  value?: ReactNode;
  link?: { segment: 'profile' | 'security'; text: string };
}): ReactElement {
  return (
    <li className="flex min-h-11 items-center gap-3 py-1 text-sm">
      <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
        <span className="block shrink-0 text-muted-foreground sm:w-40">{label}</span>
        {value && <span className="block min-w-0 break-words font-medium">{value}</span>}
      </span>
      {link && (
        <Link
          href={`${SETTINGS_PATH}/${link.segment}`}
          aria-label={`${link.text} ${label.toLowerCase()}`}
          className={cn(LINK_CLASS, 'shrink-0')}
        >
          {link.text}
        </Link>
      )}
    </li>
  );
}

/** The Settings landing page: the user's profile, then a card of links per settings group. */
export default function SettingsHome(): ReactElement {
  const profile = useProfile();
  const { can, canAny } = usePermissions();
  const { has, subscription } = useFeatures();
  const showApiError = useShowApiError('Unable to load your profile.');

  useEffect(() => {
    if (profile.error) showApiError(profile.error);
  }, [profile.error, profile.errorUpdatedAt, showApiError]);

  if (profile.isPending) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-sm text-muted-foreground">Loading your profile…</p>
      </div>
    );
  }

  if (profile.isError || !profile.data) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="space-y-4 text-center">
          <p role="alert" className="text-sm text-destructive">
            Unable to load your profile.
          </p>
          <Button type="button" variant="outline" onClick={() => profile.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const { name, role, phone, email, hasApprovalPin } = profile.data;
  const canUsePin = canAny([
    Permission.BILL_APPROVE_DISCOUNT,
    Permission.BILL_REPRINT,
    Permission.RESERVATION_APPROVE_UNVERIFIED,
  ]);
  // Profile and Security are linked from the profile card.
  const cards = visibleSettingsGroups(can, has).filter((group) => group.id !== 'account');

  return (
    <div className="space-y-8" data-tour="settings-nav">
      <section
        aria-label="Your profile"
        className="overflow-hidden rounded-xl border bg-card md:flex"
      >
        <div className="flex items-center gap-4 bg-accent p-5 text-accent-foreground md:w-72 md:shrink-0 md:flex-col md:items-start md:justify-center">
          <span
            className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary text-lg font-semibold text-primary-foreground"
            aria-hidden
          >
            {initialsOf(name)}
          </span>
          <div className="min-w-0 max-w-full">
            <h2 className="text-base font-semibold break-words">{name}</h2>
            <p className="text-sm">{formatRoleLabel(role)}</p>
            {subscription && can(Permission.SUBSCRIPTION_MANAGE) && (
              <p className="mt-1 text-sm">
                {subscription.package.name}
                {subscription.state === 'TRIAL' &&
                  subscription.trialEndsAt &&
                  `, trial ends ${formatTrialEnd(subscription.trialEndsAt)}`}
              </p>
            )}
          </div>
        </div>
        <ul className="min-w-0 flex-1 divide-y px-5 py-2">
          <ProfileRow
            label="Phone"
            value={phone ?? 'Not added'}
            link={{ segment: 'profile', text: 'Edit' }}
          />
          <ProfileRow label="Login email" value={email} />
          <ProfileRow
            label="Password"
            value="••••••••"
            link={{ segment: 'security', text: 'Change' }}
          />
          {canUsePin && (
            <ProfileRow
              label="Approval PIN"
              value={hasApprovalPin ? 'Set' : 'Not set'}
              link={{ segment: 'profile', text: hasApprovalPin ? 'Change' : 'Set' }}
            />
          )}
          <ProfileRow label="Security and sign-in" link={{ segment: 'security', text: 'Manage' }} />
        </ul>
      </section>

      {cards.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-base font-semibold">Restaurant settings</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {cards.map(({ id, label, icon: Icon, iconClassName, items }) => (
              <section
                key={id}
                aria-labelledby={`settings-card-${id}`}
                className="rounded-xl border bg-card p-5"
              >
                <div className="mb-3 flex items-center gap-3">
                  <span
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-full text-white',
                      iconClassName,
                    )}
                    aria-hidden
                  >
                    <Icon className="size-[18px]" />
                  </span>
                  <h3 id={`settings-card-${id}`} className="text-sm font-semibold">
                    {label}
                  </h3>
                </div>
                <ul>
                  {items.map((item) => (
                    <li key={item.segment}>
                      <Link href={`${SETTINGS_PATH}/${item.segment}`} className={LINK_CLASS}>
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
