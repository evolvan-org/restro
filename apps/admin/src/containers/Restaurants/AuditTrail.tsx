import type { AdminAuditEntry } from '@rms/api-contract';
import { FEATURE_META, isFeature } from '@rms/entitlements';
import { formatRupees, paiseToRupees } from '@rms/shared';
import type { ReactElement } from 'react';

import { formatDate, formatTime } from '@/lib/dates';

type Snapshot = AdminAuditEntry['before'];

function text(snapshot: Snapshot, key: string): string | null {
  const value = snapshot?.[key];
  return typeof value === 'string' ? value : null;
}

/** "Gold (monthly)" */
function planName(after: Snapshot): string {
  const interval = text(after, 'interval');
  const name = text(after, 'packageName') ?? 'another package';
  return interval ? `${name} (${interval.toLowerCase()})` : name;
}

function moduleName({ before, after }: AdminAuditEntry): string {
  const key = text(after, 'featureKey') ?? text(before, 'featureKey');
  return key && isFeature(key) ? FEATURE_META[key].label : (key ?? 'a module');
}

function hadEnded({ before, createdAt }: AdminAuditEntry): boolean {
  const status = text(before, 'status');
  if (status === 'EXPIRED' || status === 'CANCELED') return true;
  const end = text(before, status === 'TRIALING' ? 'trialEndsAt' : 'currentPeriodEnd');
  return end !== null && new Date(end) <= new Date(createdAt);
}

function describe(entry: AdminAuditEntry): string {
  const { action, after } = entry;
  switch (action) {
    case 'SUBSCRIPTION_CHANGED': {
      if (text(after, 'effective') !== 'TERM_END') return `changed package to ${planName(after)}`;
      const from = text(after, 'pendingChangeAt');
      const when = from ? ` from ${formatDate(new Date(from))}` : '';
      return `scheduled a change to ${planName(after)}${when}`;
    }
    case 'TRIAL_EXTENDED': {
      const days = Number(after?.days);
      const length = `${days} ${days === 1 ? 'day' : 'days'}`;
      if (hadEnded(entry)) return `restored access for ${length}`;
      return `extended ${text(after, 'status') === 'TRIALING' ? 'trial' : 'access'} by ${length}`;
    }
    case 'ENTITLEMENT_GRANTED':
      return `granted ${moduleName(entry)}`;
    case 'ENTITLEMENT_REVOKED':
      return `revoked ${moduleName(entry)}`;
    case 'PACKAGE_CREATED':
      return 'created a package';
    case 'PACKAGE_UPDATED':
      return 'edited a package';
    case 'PAYMENT_REFUNDED': {
      const plan = text(after, 'packageName') ?? 'plan';
      return `marked a ${plan} payment of ${formatRupees(paiseToRupees(Number(after?.totalPaise)))} as refunded`;
    }
  }
}

export function AuditTrail({ entries }: { entries: AdminAuditEntry[] }): ReactElement {
  if (entries.length === 0) {
    return (
      <div className="flex flex-col gap-1 rounded-[10px] border border-dashed px-4 py-5 text-center">
        <span className="font-semibold">No changes yet</span>
        <span className="text-[12.5px] text-muted-foreground">
          Package changes, extensions and module overrides made here appear with the admin, the
          reason and the time.
        </span>
      </div>
    );
  }

  return (
    <ol className="flex flex-col">
      {entries.map((entry) => {
        const at = new Date(entry.createdAt);
        return (
          <li key={entry.id} className="flex gap-3 border-b py-2.5 text-[13px] last:border-b-0">
            <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
            <div className="flex min-w-0 flex-col gap-0.5 break-words">
              <span>
                <b>{entry.adminName}</b> {describe(entry)}
              </span>
              <span className="text-muted-foreground">
                {entry.reason && `‘${entry.reason}’ · `}
                <time dateTime={entry.createdAt}>
                  {formatDate(at)}, {formatTime(at)}
                </time>
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
