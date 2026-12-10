'use client';

import {
  completeOnboardingDetailsSchema,
  ONBOARDING_GST_RATES,
  type OnboardingDetailsDraft,
} from '@rms/api-contract';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';

import { checkGstin } from '../gst';
import { useOnboarding } from '../OnboardingProvider';
import Shell, { Section } from '../Shell';
import { useStepNavigation } from '../useStepNavigation';
import { issuesByPath } from '../validation';

const CURRENCIES = [
  { code: 'INR', label: 'INR — Indian Rupee' },
  { code: 'USD', label: 'USD — US Dollar' },
  { code: 'AED', label: 'AED — UAE Dirham' },
  { code: 'GBP', label: 'GBP — British Pound' },
  { code: 'EUR', label: 'EUR — Euro' },
  { code: 'SGD', label: 'SGD — Singapore Dollar' },
];

function timezoneLabel(zone: string): string {
  if (zone === 'Asia/Kolkata') return 'Asia/Kolkata (IST, UTC+5:30)';
  return zone.replaceAll('_', ' ');
}

export default function DetailsStep(): ReactElement {
  const { draft, server, setStepData } = useOnboarding();
  const nav = useStepNavigation('details');
  const [interacted, setInteracted] = useState<ReadonlySet<string>>(() => new Set());
  const [attemptedContinue, setAttemptedContinue] = useState(false);
  const timezones = useMemo(() => Intl.supportedValuesOf('timeZone'), []);

  const value: OnboardingDetailsDraft = draft.data.details ?? {
    name: server.restaurant.name,
    address: server.restaurant.address ?? '',
    gstNumber: server.restaurant.gstNumber ?? '',
    // A new restaurant starts at 0%; most standalone restaurants charge 5%.
    defaultGstRate: server.restaurant.defaultGstRate || 5,
    maxDiscountPercent: String(server.restaurant.maxDiscountPercent),
    currency: server.restaurant.currency,
    timezone: server.restaurant.timezone,
  };
  function markInteracted(field: keyof OnboardingDetailsDraft): void {
    setInteracted((previous) => (previous.has(field) ? previous : new Set(previous).add(field)));
  }

  function update<K extends keyof OnboardingDetailsDraft>(
    field: K,
    nextValue: OnboardingDetailsDraft[K],
  ): void {
    markInteracted(field);
    setStepData('details', { ...value, [field]: nextValue });
  }
  const gstin = checkGstin(value.gstNumber);

  // Recommended step: every field must be filled in (and valid) before continuing or exiting.
  const problems = issuesByPath(completeOnboardingDetailsSchema.safeParse(value).error);
  if (!value.address.trim()) problems.address = 'Address is required';
  if (gstin.status === 'empty') problems.gstNumber = 'GSTIN is required';
  else if (gstin.status === 'invalid') problems.gstNumber = gstin.message;
  const complete = Object.keys(problems).length === 0;
  const errors = Object.fromEntries(
    Object.entries(problems).filter(([field]) => attemptedContinue || interacted.has(field)),
  );
  const FIELD_LABELS: Record<string, string> = {
    name: 'restaurant name',
    address: 'address',
    gstNumber: 'a valid GSTIN',
    defaultGstRate: 'GST rate',
    maxDiscountPercent: 'max discount',
    currency: 'currency',
    timezone: 'time zone',
  };
  const hint = `To continue, fill in: ${Object.keys(problems)
    .map((key) => FIELD_LABELS[key] ?? key)
    .join(', ')}. Or choose Skip for now.`;

  async function onContinue(): Promise<void> {
    setAttemptedContinue(true);
    if (!complete) return;
    setStepData('details', value);
    await nav.next();
  }

  return (
    <Shell
      step="details"
      title="Restaurant details"
      description="These appear on your bills and GST invoices. Skip for now and we keep your signup name, INR and IST; change any of it later in Restaurant settings."
      complete={complete}
      hint={attemptedContinue ? hint : undefined}
      footer={{
        onBack: nav.back,
        onSkip: () => void nav.skip(),
        primary: (
          <Button className="h-11 px-5" onClick={() => void onContinue()} disabled={nav.busy}>
            Save and continue
          </Button>
        ),
      }}
    >
      <Section title="Basics">
        <Field data-invalid={Boolean(errors.name)}>
          <FieldLabel htmlFor="r-name">
            Restaurant name <span className="text-red-700">*</span>
          </FieldLabel>
          <Input
            id="r-name"
            className="h-11"
            value={value.name}
            aria-invalid={Boolean(errors.name)}
            onBlur={() => markInteracted('name')}
            onChange={(event) => update('name', event.target.value)}
          />
          {errors.name ? (
            <FieldError>{errors.name}</FieldError>
          ) : (
            <FieldDescription>Filled in from signup</FieldDescription>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.address)}>
          <FieldLabel htmlFor="r-addr">
            Address <span className="font-normal text-muted-foreground">· printed on invoices</span>
          </FieldLabel>
          <Textarea
            id="r-addr"
            rows={2}
            value={value.address}
            aria-invalid={Boolean(errors.address)}
            onBlur={() => markInteracted('address')}
            onChange={(event) => update('address', event.target.value)}
          />
          <FieldError>{errors.address}</FieldError>
        </Field>
      </Section>

      <Section title="Tax & billing">
        <Field data-invalid={Boolean(errors.gstNumber)}>
          <FieldLabel
            htmlFor="r-gst"
            help={{
              topic: 'GST number',
              text: 'Use the restaurant GST registration number for billing.',
            }}
          >
            GSTIN{' '}
            <span className="font-normal text-muted-foreground">· needed on your GST invoices</span>
          </FieldLabel>
          <Input
            id="r-gst"
            className="h-11 tracking-wide tabular-nums"
            value={value.gstNumber}
            maxLength={15}
            autoComplete="off"
            aria-invalid={Boolean(errors.gstNumber)}
            aria-describedby="r-gst-status"
            onBlur={() => markInteracted('gstNumber')}
            onChange={(event) => update('gstNumber', event.target.value.toUpperCase())}
          />
          <span id="r-gst-status" aria-live="polite">
            {gstin.status === 'valid' && (
              <span className="flex items-center gap-1.5 text-xs text-emerald-700">
                <CircleCheck className="size-3.5" aria-hidden />
                Valid format · state code {gstin.stateCode} ({gstin.state})
              </span>
            )}
            {errors.gstNumber && (
              <span className="flex items-center gap-1.5 text-xs text-red-700">
                <CircleAlert className="size-3.5" aria-hidden />
                {errors.gstNumber}
              </span>
            )}
          </span>
        </Field>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">
            Default GST rate on food{' '}
            <ContextualHelp topic="Default GST rate" besideLabel>
              {'The starting GST percentage for restaurant billing.'}
            </ContextualHelp>
          </legend>
          <div
            role="radiogroup"
            aria-label="Default GST rate"
            aria-invalid={Boolean(errors.defaultGstRate)}
            className="flex flex-wrap gap-2 aria-invalid:rounded-lg aria-invalid:ring-2 aria-invalid:ring-destructive"
          >
            {ONBOARDING_GST_RATES.map((rate) => {
              const checked = value.defaultGstRate === rate;
              return (
                <button
                  key={rate}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  onClick={() => update('defaultGstRate', rate)}
                  className={`h-11 min-w-16 rounded-full border px-4 text-sm transition-colors ${
                    checked
                      ? 'border-primary bg-primary font-semibold text-white'
                      : 'border-input bg-card font-medium hover:border-input'
                  }`}
                >
                  {rate}%
                </button>
              );
            })}
          </div>
          <FieldError>{errors.defaultGstRate}</FieldError>
          <p className="text-xs text-muted-foreground">
            Most standalone restaurants charge 5%. You can override it per bill.
          </p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.maxDiscountPercent)}>
            <FieldLabel
              htmlFor="r-disc"
              help={{
                topic: 'Maximum discount',
                text: 'The discount limit is a percentage of the bill subtotal, before GST.',
              }}
            >
              Max discount a manager can give
            </FieldLabel>
            <div className="relative">
              <Input
                id="r-disc"
                className="h-11 pr-8"
                inputMode="decimal"
                value={value.maxDiscountPercent}
                aria-invalid={Boolean(errors.maxDiscountPercent)}
                onBlur={() => markInteracted('maxDiscountPercent')}
                onChange={(event) => update('maxDiscountPercent', event.target.value)}
              />
              <span className="absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
                %
              </span>
            </div>
            <FieldError>{errors.maxDiscountPercent}</FieldError>
          </Field>
          <Field data-invalid={Boolean(errors.currency)}>
            <FieldLabel
              htmlFor="r-cur"
              help={{ topic: 'Currency', text: 'Sets the currency used for restaurant billing.' }}
            >
              Currency
            </FieldLabel>
            <NativeSelect
              className="w-full [&_select]:h-11"
              id="r-cur"
              value={value.currency}
              aria-invalid={Boolean(errors.currency)}
              onBlur={() => markInteracted('currency')}
              onChange={(event) => update('currency', event.target.value)}
            >
              {CURRENCIES.some(({ code }) => code === value.currency) ? null : (
                <option value={value.currency}>{value.currency}</option>
              )}
              {CURRENCIES.map(({ code, label }) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </NativeSelect>
            <FieldError>{errors.currency}</FieldError>
          </Field>
        </div>

        <Field data-invalid={Boolean(errors.timezone)}>
          <FieldLabel
            htmlFor="r-tz"
            help={{
              topic: 'Timezone',
              text: 'Sets the restaurant\u2019s local time zone for service times and date-based views.',
            }}
          >
            Time zone{' '}
            <span className="font-normal text-muted-foreground">
              · used for reports and day close
            </span>
          </FieldLabel>
          <NativeSelect
            className="w-full [&_select]:h-11"
            id="r-tz"
            value={value.timezone}
            aria-invalid={Boolean(errors.timezone)}
            onBlur={() => markInteracted('timezone')}
            onChange={(event) => update('timezone', event.target.value)}
          >
            {timezones.map((zone) => (
              <option key={zone} value={zone}>
                {timezoneLabel(zone)}
              </option>
            ))}
          </NativeSelect>
          <FieldError>{errors.timezone}</FieldError>
        </Field>
      </Section>
    </Shell>
  );
}
