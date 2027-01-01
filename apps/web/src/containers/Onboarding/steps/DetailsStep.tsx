'use client';

import {
  completeOnboardingDetailsSchema,
  ONBOARDING_GST_RATES,
  type OnboardingDetailsDraft,
} from '@rms/api-contract';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import AddressFields from '@/components/AddressFields';
import { type AddressValue, withState } from '@/components/AddressFields/address-value';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { addressStateFromGstin, checkGstin } from '@/lib/gstin';

import BillPreview from '../BillPreview';
import { useOnboarding } from '../OnboardingProvider';
import Shell, { Section } from '../Shell';
import { useStepNavigation } from '../useStepNavigation';
import { issuesByPath } from '../validation';

/** The shared address component's field names, on this step's flat draft. */
const ADDRESS_FIELD = {
  line1: 'addressLine1',
  line2: 'addressLine2',
  stateCode: 'stateCode',
  district: 'district',
  pincode: 'pincode',
} as const satisfies Record<keyof AddressValue, keyof OnboardingDetailsDraft>;

const FIELD_LABELS: Record<string, string> = {
  name: 'restaurant name',
  gstNumber: 'a valid GSTIN',
  addressLine1: 'address line 1',
  addressLine2: 'address line 2',
  stateCode: 'state',
  district: 'district',
  pincode: 'PIN code',
  defaultGstRate: 'GST rate',
  maxDiscountPercent: 'staff discount limit',
};

function toAddressValue(details: OnboardingDetailsDraft): AddressValue {
  return {
    line1: details.addressLine1,
    line2: details.addressLine2,
    stateCode: details.stateCode,
    district: details.district,
    pincode: details.pincode,
  };
}

function toAddressDraft(address: AddressValue) {
  return {
    addressLine1: address.line1,
    addressLine2: address.line2,
    stateCode: address.stateCode,
    district: address.district,
    pincode: address.pincode,
  };
}

export default function DetailsStep(): ReactElement {
  const { draft, server, setStepData } = useOnboarding();
  const nav = useStepNavigation('details');
  const [interacted, setInteracted] = useState<ReadonlySet<string>>(() => new Set());
  const [attemptedContinue, setAttemptedContinue] = useState(false);

  const value: OnboardingDetailsDraft = draft.data.details ?? {
    name: server.restaurant.name,
    gstRegistered: true,
    gstNumber: server.restaurant.gstNumber ?? '',
    addressLine1: server.restaurant.address ?? '',
    addressLine2: '',
    stateCode: addressStateFromGstin(server.restaurant.gstNumber ?? '') ?? '',
    district: '',
    pincode: '',
    // A new restaurant starts at 0%; most standalone restaurants charge 5%.
    defaultGstRate: server.restaurant.defaultGstRate || 5,
    maxDiscountPercent: String(server.restaurant.maxDiscountPercent),
  };
  function markInteracted(field: keyof OnboardingDetailsDraft): void {
    setInteracted((previous) => (previous.has(field) ? previous : new Set(previous).add(field)));
  }

  // Errors wait for blur, so a half-typed GSTIN or PIN code isn't marked wrong.
  function update(changes: Partial<OnboardingDetailsDraft>): void {
    setStepData('details', { ...value, ...changes });
  }

  /** A valid GSTIN also picks its state. Only on a change, so a state chosen by hand stays. */
  function updateGstin(input: string): void {
    const gstNumber = input.toUpperCase();
    const stateCode = addressStateFromGstin(gstNumber);
    update({
      gstNumber,
      ...(stateCode && toAddressDraft(withState(toAddressValue(value), stateCode))),
    });
  }
  const gstin = checkGstin(value.gstNumber);

  // Recommended step: every field must be filled in (and valid) before continuing or exiting.
  const problems = issuesByPath(completeOnboardingDetailsSchema.safeParse(value).error);
  const complete = Object.keys(problems).length === 0;
  const errors = Object.fromEntries(
    Object.entries(problems).filter(([field]) => attemptedContinue || interacted.has(field)),
  );
  const hint = `To continue, fill in: ${Object.keys(problems)
    .map((key) => FIELD_LABELS[key] ?? key)
    .join(', ')}. Or choose Skip this step.`;
  const gstRate = value.gstRegistered ? value.defaultGstRate : 0;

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
      description="This is what guests see at the top of every bill. You can change it later in Restaurant settings."
      width="wide"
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
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-10">
        <div className="flex min-w-0 flex-col gap-4">
          <Section title="GST registration">
            <Field data-invalid={Boolean(errors.gstNumber)}>
              <FieldLabel htmlFor="r-gst">GSTIN</FieldLabel>
              <Input
                id="r-gst"
                className="h-[52px] text-lg tracking-[0.08em] tabular-nums md:text-lg"
                value={value.gstNumber}
                maxLength={15}
                autoComplete="off"
                spellCheck={false}
                disabled={!value.gstRegistered}
                aria-invalid={Boolean(errors.gstNumber)}
                aria-describedby="r-gst-status"
                onBlur={() => markInteracted('gstNumber')}
                onChange={(event) => updateGstin(event.target.value)}
              />
              <span id="r-gst-status" aria-live="polite" className="text-[13px]">
                {!value.gstRegistered ? (
                  <span className="text-muted-foreground">
                    Pick your state below. You can add a GSTIN later in Tax &amp; discounts.
                  </span>
                ) : errors.gstNumber ? (
                  <span className="flex items-center gap-1.5 text-red-700 dark:text-red-400">
                    <CircleAlert className="size-3.5 flex-none" aria-hidden />
                    {gstin.status === 'invalid' ? gstin.message : errors.gstNumber}
                  </span>
                ) : gstin.status === 'valid' ? (
                  <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                    <CircleCheck className="size-3.5 flex-none" aria-hidden />
                    Valid format · {gstin.state}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    The first two digits tell us your state.
                  </span>
                )}
              </span>
            </Field>
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
              <Checkbox
                checked={!value.gstRegistered}
                onCheckedChange={(checked) => update({ gstRegistered: checked !== true })}
              />
              I don&apos;t have a GSTIN
            </label>
          </Section>

          <Section title="Name and address">
            <Field data-invalid={Boolean(errors.name)}>
              <FieldLabel htmlFor="r-name">Restaurant name</FieldLabel>
              <Input
                id="r-name"
                className="h-11"
                value={value.name}
                aria-invalid={Boolean(errors.name)}
                onBlur={() => markInteracted('name')}
                onChange={(event) => update({ name: event.target.value })}
              />
              <FieldError>{errors.name}</FieldError>
            </Field>
            <AddressFields
              idPrefix="r-addr"
              value={toAddressValue(value)}
              onChange={(address) => update(toAddressDraft(address))}
              onBlur={(field) => markInteracted(ADDRESS_FIELD[field])}
              errors={{
                line1: errors.addressLine1,
                line2: errors.addressLine2,
                stateCode: errors.stateCode,
                district: errors.district,
                pincode: errors.pincode,
              }}
              gstStateCode={
                value.gstRegistered ? addressStateFromGstin(value.gstNumber) : undefined
              }
            />
          </Section>

          <Section title="Billing defaults">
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
                  const checked = gstRate === rate;
                  return (
                    <button
                      key={rate}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      disabled={!value.gstRegistered}
                      onClick={() => update({ defaultGstRate: rate })}
                      className={`h-11 min-w-16 rounded-full border px-4 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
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
                {value.gstRegistered
                  ? 'Most standalone restaurants charge 5%.'
                  : "Without a GSTIN you can't charge GST, so bills go out at 0%."}
              </p>
            </fieldset>

            <Field data-invalid={Boolean(errors.maxDiscountPercent)} className="max-w-[260px]">
              <FieldLabel
                htmlFor="r-disc"
                help={{
                  topic: 'Staff discount limit',
                  text: 'A percentage of the bill subtotal, before GST.',
                }}
              >
                Staff discount limit
              </FieldLabel>
              <div className="relative">
                <Input
                  id="r-disc"
                  className="h-11 pr-8"
                  inputMode="decimal"
                  value={value.maxDiscountPercent}
                  aria-invalid={Boolean(errors.maxDiscountPercent)}
                  onBlur={() => markInteracted('maxDiscountPercent')}
                  onChange={(event) => update({ maxDiscountPercent: event.target.value })}
                />
                <span className="absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
                  %
                </span>
              </div>
              {errors.maxDiscountPercent ? (
                <FieldError>{errors.maxDiscountPercent}</FieldError>
              ) : (
                <FieldDescription>
                  Bigger discounts need a manager&apos;s approval.
                </FieldDescription>
              )}
            </Field>
          </Section>
        </div>
        <BillPreview details={value} />
      </div>
    </Shell>
  );
}
