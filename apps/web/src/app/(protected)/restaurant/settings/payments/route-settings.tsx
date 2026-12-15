'use client';

import {
  linkRazorpayRouteAccountSchema,
  type OnboardRazorpayRouteAccount,
  type RestaurantRazorpaySettings,
  restaurantRazorpaySettingsSchema,
} from '@rms/api-contract';
import { Landmark, Link2, RefreshCw, TriangleAlert } from 'lucide-react';
import { type FormEvent, type ReactElement, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/api-error';

import styles from './payments.module.css';
import RouteOnboardingForm from './route-onboarding-form';

const ENDPOINT = '/restaurant/settings/razorpay/route';

const ACTIVATION_LABELS: Record<string, string> = {
  requested: 'Submitted',
  needs_clarification: 'Needs details',
  under_review: 'Under review',
  activated: 'Activated',
  suspended: 'Suspended',
};

export function routeStatusLabel(settings: RestaurantRazorpaySettings): string {
  const account = settings.route.account;
  if (!account) return 'Not configured';
  if (account.enabled && account.ready) return 'Enabled';
  if (account.ready) return 'Paused';
  return ACTIVATION_LABELS[account.activationStatus ?? ''] ?? 'Pending';
}

type Props = {
  settings: RestaurantRazorpaySettings;
  onChange: (next: RestaurantRazorpaySettings) => void;
};

/** Route: Restro's platform account collects and Razorpay transfers to the restaurant. */
export default function RouteSettings({ settings, onChange }: Props): ReactElement {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [setup, setSetup] = useState<'link' | 'onboard'>('onboard');
  const [resubmitting, setResubmitting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const account = settings.route.account;
  const fee = Number(settings.route.platformFeePercent);

  async function run(
    call: () => Promise<{ data: unknown }>,
    success: string,
    fallback: string,
  ): Promise<boolean> {
    setSaving(true);
    setError(undefined);
    try {
      const response = await call();
      onChange(restaurantRazorpaySettingsSchema.parse(response.data));
      toast.success(success);
      return true;
    } catch (caught) {
      setError(getApiErrorMessage(caught, fallback));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function link(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const parsed = linkRazorpayRouteAccountSchema.safeParse({
      accountId: new FormData(event.currentTarget).get('accountId'),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the account ID.');
      return;
    }
    await run(
      () => api.post(`${ENDPOINT}/link`, parsed.data, { errorDisplay: 'inline' }),
      'Linked account connected.',
      'Couldn’t connect the linked account. Try again.',
    );
  }

  async function onboard(input: OnboardRazorpayRouteAccount): Promise<void> {
    const ok = await run(
      () => api.post(`${ENDPOINT}/onboard`, input, { errorDisplay: 'inline' }),
      'Details sent to Razorpay.',
      'Couldn’t submit the details to Razorpay. Try again.',
    );
    if (ok) setResubmitting(false);
  }

  const feeNote =
    fee > 0
      ? `Restro keeps ${settings.route.platformFeePercent}% of each bill. Tips go to you in full.`
      : 'Razorpay transfers the full amount, tips included, to your account.';

  return (
    <section
      aria-labelledby="razorpay-route"
      className="@container space-y-4 rounded-xl border bg-card p-4 @xl:p-6"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
          <Landmark className="size-[18px]" aria-hidden />
        </span>
        <div>
          <h2 id="razorpay-route" className="text-lg font-semibold tracking-tight">
            Paid through Restro (Razorpay Route)
          </h2>
          <p className="text-sm text-muted-foreground">{feeNote}</p>
        </div>
      </div>

      {!settings.route.available && (
        <p
          role="status"
          className="flex items-start gap-2.5 rounded-lg bg-(--qs-aw-b) px-3 py-2 text-sm text-(--qs-aw-f)"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          Payments through Restro aren’t available yet. Contact your Restro administrator.
        </p>
      )}

      {!settings.canEdit && (
        <p className="text-sm text-muted-foreground">
          Only the Account Owner can change these settings.
        </p>
      )}

      {account && (
        <div className="space-y-4">
          <dl className="grid gap-3 rounded-lg border bg-muted/45 p-3.5 @sm:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">Linked account</dt>
              <dd className="font-mono text-sm [overflow-wrap:anywhere]">{account.accountId}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted-foreground">Set up</dt>
              <dd className="text-sm">
                {account.source === 'LINKED' ? 'Linked by ID' : 'Onboarded in Restro'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted-foreground">Status</dt>
              <dd className="text-sm font-medium">{routeStatusLabel(settings)}</dd>
            </div>
          </dl>

          {account.requirements.length > 0 && (
            <div className="rounded-lg border border-(--qs-aw-f)/30 bg-(--qs-aw-b) px-3.5 py-3 text-sm text-(--qs-aw-f)">
              <p className="font-medium">Razorpay needs more details</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                {account.requirements.map((item, index) => (
                  <li key={`${item.field ?? 'field'}-${index}`}>
                    {item.description ?? item.field ?? item.reason ?? 'Details required'}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {settings.canEdit && (
            <div className="flex flex-wrap gap-2">
              {account.ready && (
                <Button
                  size="sm"
                  variant={account.enabled ? 'outline' : 'default'}
                  disabled={saving}
                  onClick={() =>
                    void run(
                      () =>
                        api.put(
                          ENDPOINT,
                          { enabled: !account.enabled },
                          { errorDisplay: 'inline' },
                        ),
                      account.enabled ? 'Payments paused.' : 'Payments enabled.',
                      'Couldn’t update Route payments. Try again.',
                    )
                  }
                >
                  {account.enabled ? 'Disable payments' : 'Enable payments'}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() =>
                  void run(
                    () => api.post(`${ENDPOINT}/refresh`, {}, { errorDisplay: 'inline' }),
                    'Status updated.',
                    'Couldn’t check the status with Razorpay. Try again.',
                  )
                }
              >
                <RefreshCw className="size-3.5" aria-hidden />
                Check status
              </Button>
              {account.source === 'ONBOARDED' && !account.ready && !resubmitting && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => setResubmitting(true)}
                >
                  Update details
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                disabled={saving}
                onClick={() => setConfirmDisconnect(true)}
              >
                Disconnect
              </Button>
            </div>
          )}

          {resubmitting && (
            <RouteOnboardingForm
              saving={saving}
              onSubmit={onboard}
              onCancel={() => setResubmitting(false)}
            />
          )}
        </div>
      )}

      {!account && settings.canEdit && settings.route.available && (
        <div className="space-y-4">
          <div role="radiogroup" aria-label="How to connect" className="grid gap-2 @md:grid-cols-2">
            <SetupOption
              checked={setup === 'onboard'}
              onSelect={() => setSetup('onboard')}
              title="Set up a new account"
              description="Enter your business and bank details. Razorpay reviews them before payments start."
            />
            <SetupOption
              checked={setup === 'link'}
              onSelect={() => setSetup('link')}
              title="I already have a linked account"
              description="Restro created one for you in Razorpay. Enter its account ID."
            />
          </div>

          {setup === 'link' ? (
            <form className="space-y-3" onSubmit={(event) => void link(event)}>
              <div className="max-w-sm space-y-1.5">
                <label htmlFor="route-account-id" className="block text-sm font-medium">
                  Linked account ID
                </label>
                <Input
                  id="route-account-id"
                  name="accountId"
                  placeholder="acc_…"
                  autoComplete="off"
                  maxLength={40}
                  className={`${styles.input} font-mono`}
                  required
                />
              </div>
              <Button disabled={saving} type="submit" className="h-10 rounded-lg px-5">
                <Link2 className="size-4" aria-hidden />
                {saving ? 'Checking with Razorpay…' : 'Connect account'}
              </Button>
            </form>
          ) : (
            <RouteOnboardingForm saving={saving} onSubmit={onboard} />
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <Dialog open={confirmDisconnect} onOpenChange={setConfirmDisconnect}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect this Route account?</DialogTitle>
            <DialogDescription>
              New online payments stop until you connect an account again. Payments already made
              still transfer to this account.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setConfirmDisconnect(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={saving}
              onClick={() =>
                void run(
                  () => api.delete(ENDPOINT, { errorDisplay: 'inline' }),
                  'Route account disconnected.',
                  'Couldn’t disconnect the account. Try again.',
                ).then(() => setConfirmDisconnect(false))
              }
            >
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function SetupOption({
  checked,
  onSelect,
  title,
  description,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  description: string;
}): ReactElement {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={`rounded-lg border p-3.5 text-left transition-colors ${
        checked ? 'border-primary bg-accent/60' : 'hover:bg-muted/50'
      }`}
    >
      <span className="block text-sm font-semibold">{title}</span>
      <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
        {description}
      </span>
    </button>
  );
}
