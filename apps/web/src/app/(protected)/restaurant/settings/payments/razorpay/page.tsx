'use client';

import {
  type RazorpayPaymentMode,
  type RestaurantRazorpaySettings,
  restaurantRazorpaySettingsSchema,
  type UpdateRestaurantRazorpaySettings,
  updateRestaurantRazorpaySettingsSchema,
} from '@rms/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Copy, KeyRound, LockKeyhole, TriangleAlert, Webhook } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { api } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/api-error';

import { PAYMENTS_PATH } from '../providers';
import styles from './payments.module.css';
import {
  RAZORPAY_SETTINGS_ENDPOINT as ENDPOINT,
  RAZORPAY_SETTINGS_QUERY_KEY as QUERY_KEY,
  razorpayStatus,
  useRazorpaySettings,
} from './razorpay-settings';
import RouteSettings from './route-settings';

const WEBHOOK_EVENTS = ['payment.captured', 'payment.failed', 'payment_link.paid'] as const;

export default function RazorpaySettingsPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string>();
  const settings = useRazorpaySettings();
  const saved = settings.data;
  const ownKeys = saved?.mode !== 'ROUTE';
  const webhookUrl = saved
    ? `${(api.defaults.baseURL ?? '').replace(/\/+$/, '')}${saved.webhookPath}`
    : '';
  const showCredentials = saved?.canEdit && saved.storageAvailable && (!saved.keyId || editing);
  const status = saved && razorpayStatus(saved);
  // The mode is shown by the "How you get paid" choice below, so only Test/Live goes here.
  const paymentMode = status?.details.find((detail) => detail.endsWith(' mode'));

  function replace(next: RestaurantRazorpaySettings): void {
    void queryClient.cancelQueries({ queryKey: QUERY_KEY });
    queryClient.setQueryData(QUERY_KEY, next);
  }

  async function chooseMode(mode: RazorpayPaymentMode): Promise<void> {
    if (!saved || saved.mode === mode) return;
    setSaving(true);
    setFormError(undefined);
    try {
      const response = await api.put(`${ENDPOINT}/mode`, { mode }, { errorDisplay: 'inline' });
      replace(restaurantRazorpaySettingsSchema.parse(response.data));
      toast.success(
        mode === 'ROUTE'
          ? 'Switched to payments through Restro.'
          : 'Switched to your Razorpay account.',
      );
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Couldn’t change how you get paid. Try again.'));
    } finally {
      setSaving(false);
    }
  }

  async function save(input: UpdateRestaurantRazorpaySettings): Promise<void> {
    setSaving(true);
    setFormError(undefined);
    try {
      const response = await api.put(ENDPOINT, input, { errorDisplay: 'inline' });
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      queryClient.setQueryData(QUERY_KEY, restaurantRazorpaySettingsSchema.parse(response.data));
      setEditing(false);
      toast.success('Razorpay settings saved.');
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Couldn’t save Razorpay settings. Try again.'));
    } finally {
      setSaving(false);
    }
  }

  async function saveCredentials(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const parsed = updateRestaurantRazorpaySettingsSchema.safeParse({
      enabled: false,
      credentials: {
        keyId: fields.get('keyId'),
        keySecret: fields.get('keySecret'),
        webhookSecret: fields.get('webhookSecret'),
      },
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Check the Razorpay credentials.');
      return;
    }
    await save(parsed.data);
  }

  async function copyWebhook(): Promise<void> {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      toast.success('Webhook URL copied.');
    } catch {
      toast.error('Select the webhook URL and copy it manually.');
    }
  }

  return (
    <section className="@container w-full max-w-[1120px] space-y-5 pb-6">
      <header className="space-y-5 border-b pb-5">
        <div className="space-y-1">
          <Link
            href={PAYMENTS_PATH}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-4" aria-hidden />
            Payments
          </Link>
          <h1 className="text-3xl font-bold tracking-tight @xl:text-[36px]">Razorpay</h1>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 @xl:flex-nowrap">
            <div className="shrink-0 rounded-lg bg-[#101b2f] px-3.5 py-2.5">
              <Image src="/razorpay-logo.svg" alt="Razorpay" width={116} height={24} unoptimized />
            </div>
            <div className="space-y-1.5 @xl:border-l @xl:pl-4">
              {status && (
                <div role="status" className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                      status.active ? 'bg-(--qs-rd-b) text-(--qs-rd-f)' : 'bg-accent text-primary'
                    }`}
                  >
                    <span className="size-1.5 rounded-full bg-current" aria-hidden />
                    {status.label}
                  </span>
                  {paymentMode && (
                    <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
                      {paymentMode}
                    </span>
                  )}
                </div>
              )}
              <p className="text-sm leading-relaxed text-muted-foreground">
                {ownKeys
                  ? 'Payments settle directly to your restaurant’s Razorpay account.'
                  : 'Restro collects payments and Razorpay Route transfers them to your bank account.'}
              </p>
            </div>
          </div>

          {ownKeys && saved?.canEdit && saved.keyId && !editing && (
            <Button
              size="sm"
              variant={saved.enabled ? 'outline' : 'default'}
              disabled={saving || !saved.storageAvailable}
              onClick={() => void save({ enabled: !saved.enabled })}
            >
              {saved.enabled ? 'Disable payments' : 'Enable payments'}
            </Button>
          )}
        </div>
      </header>

      {settings.isPending && (
        <p
          role="status"
          className="rounded-xl border bg-card px-5 py-4 text-sm text-muted-foreground"
        >
          Loading payment settings…
        </p>
      )}
      {settings.isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-5 py-4">
          <p role="alert" className="text-sm">
            Couldn’t load payment settings.
          </p>
          <Button variant="outline" onClick={() => void settings.refetch()}>
            Retry
          </Button>
        </div>
      )}

      {saved && (
        <>
          <section aria-labelledby="razorpay-mode" className="space-y-2.5">
            <h2 id="razorpay-mode" className="text-sm font-semibold">
              How you get paid
            </h2>
            <div
              role="radiogroup"
              aria-labelledby="razorpay-mode"
              className="grid gap-2 @xl:grid-cols-2"
            >
              <ModeOption
                checked={ownKeys}
                disabled={!saved.canEdit || saving}
                onSelect={() => void chooseMode('OWN_ACCOUNT')}
                title="Your Razorpay account"
                description="Connect your own Razorpay keys. Money settles to your Razorpay account."
              />
              <ModeOption
                checked={!ownKeys}
                disabled={!saved.canEdit || saving || (ownKeys && !saved.route.available)}
                onSelect={() => void chooseMode('ROUTE')}
                title="Through Restro"
                description={
                  saved.route.available
                    ? 'No Razorpay keys needed. Restro collects and Razorpay Route pays your bank account.'
                    : 'Not available yet. Contact your Restro administrator.'
                }
              />
            </div>
            {!ownKeys && formError && (
              <p
                role="alert"
                className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </p>
            )}
          </section>

          {!ownKeys && <RouteSettings settings={saved} onChange={replace} />}

          {ownKeys && !saved.storageAvailable && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border bg-(--qs-aw-b) px-4 py-3 text-sm text-(--qs-aw-f)"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>Razorpay credential storage is unavailable. Contact your Restro administrator.</p>
            </div>
          )}

          {ownKeys && (
            <div
              className={
                saved.canEdit
                  ? 'grid items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_minmax(190px,24%)] @5xl:gap-7'
                  : 'max-w-xl'
              }
            >
              <div className="min-w-0 space-y-4">
                <section
                  aria-labelledby="razorpay-credentials"
                  className="@container rounded-xl border bg-card p-4 @xl:p-6"
                >
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                      <KeyRound className="size-[18px]" aria-hidden />
                    </span>
                    <h2 id="razorpay-credentials" className="text-lg font-semibold tracking-tight">
                      API credentials
                    </h2>
                  </div>

                  {!saved.canEdit && (
                    <p className="mt-3 text-sm text-muted-foreground">
                      Only the Account Owner can change these settings.
                    </p>
                  )}

                  {showCredentials && (
                    <form
                      className="mt-4 space-y-4"
                      onSubmit={(event) => void saveCredentials(event)}
                    >
                      <fieldset disabled={saving} className="grid gap-4 @sm:grid-cols-2">
                        <legend className="sr-only">Razorpay credentials</legend>
                        <div className="min-w-0 space-y-1.5">
                          <label htmlFor="razorpay-key-id" className="block text-sm font-medium">
                            Key ID
                          </label>
                          <Input
                            id="razorpay-key-id"
                            name="keyId"
                            placeholder="rzp_test_… or rzp_live_…"
                            autoComplete="off"
                            maxLength={100}
                            className={`${styles.input} font-mono`}
                            required
                          />
                        </div>
                        <div className="min-w-0 space-y-1.5">
                          <label
                            htmlFor="razorpay-key-secret"
                            className="block text-sm font-medium"
                          >
                            Key Secret
                          </label>
                          <PasswordInput
                            id="razorpay-key-secret"
                            name="keySecret"
                            placeholder="Enter key secret"
                            autoComplete="new-password"
                            maxLength={255}
                            className={styles.input}
                            required
                          />
                        </div>
                        <div className="min-w-0 space-y-1.5 @sm:col-span-2">
                          <label
                            htmlFor="razorpay-webhook-secret"
                            className="block text-sm font-medium"
                          >
                            Webhook secret
                          </label>
                          <PasswordInput
                            id="razorpay-webhook-secret"
                            name="webhookSecret"
                            placeholder="Enter webhook secret"
                            autoComplete="new-password"
                            maxLength={255}
                            className={styles.input}
                            required
                          />
                        </div>
                      </fieldset>
                      {saved.keyId && (
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          Finish or cancel open payments before switching accounts or revoking old
                          keys. Saving replacement credentials pauses new payments until you enable
                          them again.
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <Button disabled={saving} type="submit" className="h-10 rounded-lg px-5">
                          {saving ? 'Checking credentials…' : 'Save credentials'}
                        </Button>
                        {editing && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={saving}
                            onClick={() => {
                              setEditing(false);
                              setFormError(undefined);
                            }}
                          >
                            Cancel
                          </Button>
                        )}
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <LockKeyhole className="size-3.5 shrink-0" aria-hidden />
                          Encrypted storage
                        </span>
                      </div>
                    </form>
                  )}

                  {!showCredentials && saved.keyId && (
                    <div className="mt-4 space-y-4">
                      <dl className="space-y-1 rounded-lg border bg-muted/45 p-3.5">
                        <dt className="text-xs font-medium text-muted-foreground">Key ID</dt>
                        <dd className="font-mono text-sm [overflow-wrap:anywhere]">
                          {saved.keyId}
                        </dd>
                      </dl>
                      {saved.canEdit && !editing && (
                        <Button
                          variant="outline"
                          disabled={saving || !saved.storageAvailable}
                          onClick={() => {
                            setFormError(undefined);
                            setEditing(true);
                          }}
                        >
                          Replace credentials
                        </Button>
                      )}
                    </div>
                  )}

                  {formError && (
                    <p
                      role="alert"
                      className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                    >
                      {formError}
                    </p>
                  )}
                </section>

                {saved.canEdit && (
                  <section
                    aria-labelledby="razorpay-webhook"
                    className="space-y-4 rounded-xl border bg-card p-4 @xl:p-6"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                          <Webhook className="size-[18px]" aria-hidden />
                        </span>
                        <h2 id="razorpay-webhook" className="text-lg font-semibold tracking-tight">
                          Webhook setup
                        </h2>
                      </div>
                      <p className="text-sm leading-relaxed text-muted-foreground">
                        In Razorpay, open{' '}
                        <span className="font-medium text-foreground">
                          Account &amp; Settings → Webhooks
                        </span>
                        .
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p id="razorpay-webhook-url-label" className="text-sm font-medium">
                        Webhook URL
                      </p>
                      <div
                        role="group"
                        aria-labelledby="razorpay-webhook-url-label"
                        className="flex min-h-11 items-center gap-1 rounded-lg border bg-muted/65 px-2.5 py-1"
                      >
                        <code className="min-w-0 flex-1 select-all py-1 text-xs leading-relaxed [overflow-wrap:anywhere]">
                          {webhookUrl}
                        </code>
                        <div className="border-l pl-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-primary hover:text-primary"
                            aria-label="Copy webhook URL"
                            onClick={() => void copyWebhook()}
                          >
                            <Copy className="size-3.5" aria-hidden />
                            Copy
                          </Button>
                        </div>
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Use a publicly reachable URL so Razorpay can deliver events.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p id="razorpay-webhook-events-label" className="text-sm font-medium">
                        Events to subscribe to
                      </p>
                      <ul
                        aria-labelledby="razorpay-webhook-events-label"
                        className="flex flex-wrap gap-2"
                      >
                        {WEBHOOK_EVENTS.map((name) => (
                          <li
                            key={name}
                            className="min-w-0 rounded-md border border-primary/10 bg-accent/50 px-2 py-1 text-xs [overflow-wrap:anywhere]"
                          >
                            <code>{name}</code>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </section>
                )}
              </div>

              {saved.canEdit && (
                <aside
                  aria-label="Razorpay setup guide"
                  className="border-t pt-4 @3xl:self-stretch @3xl:border-t-0 @3xl:border-l @3xl:pt-2 @3xl:pl-5 @5xl:pl-6"
                >
                  <ol className={styles.steps}>
                    <li className={styles.step}>
                      <span
                        className="grid size-8 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
                        aria-hidden
                      >
                        1
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">Save API credentials</p>
                        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                          Enter your Key ID and Key Secret from the Razorpay Dashboard, then choose
                          a webhook secret.
                        </p>
                      </div>
                    </li>
                    <li className={styles.step}>
                      <span
                        className="grid size-8 place-items-center rounded-full bg-accent text-sm font-semibold text-primary"
                        aria-hidden
                      >
                        2
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">Add the webhook</p>
                        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                          Register the URL and events in Razorpay. Use the same webhook secret and
                          select the same Test or Live mode as your API keys.
                          {!saved.enabled && ' Then enable payments.'}
                        </p>
                      </div>
                    </li>
                  </ol>
                </aside>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ModeOption({
  checked,
  disabled,
  onSelect,
  title,
  description,
}: {
  checked: boolean;
  disabled: boolean;
  onSelect: () => void;
  title: string;
  description: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled && !checked}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onSelect();
      }}
      className={`rounded-xl border p-4 text-left transition-colors disabled:opacity-60 ${
        checked ? 'border-primary bg-accent/60' : 'bg-card hover:bg-muted/50'
      }`}
    >
      <span className="flex items-center gap-2 text-sm font-semibold">
        <span
          aria-hidden
          className={`grid size-4 place-items-center rounded-full border ${
            checked ? 'border-primary' : ''
          }`}
        >
          {checked && <span className="size-2 rounded-full bg-primary" />}
        </span>
        {title}
      </span>
      <span className="mt-1.5 block pl-6 text-xs leading-relaxed text-muted-foreground">
        {description}
      </span>
    </button>
  );
}
