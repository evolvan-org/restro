'use client';

import {
  type OnboardRazorpayRouteAccount,
  onboardRazorpayRouteAccountSchema,
  type RazorpayRouteBusinessType,
  ROUTE_BUSINESS_PAN_REQUIRED,
} from '@rms/api-contract';
import { LockKeyhole } from 'lucide-react';
import { type FormEvent, type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';

import styles from './payments.module.css';

const BUSINESS_TYPES: readonly [RazorpayRouteBusinessType, string][] = [
  ['proprietorship', 'Proprietorship'],
  ['partnership', 'Partnership'],
  ['llp', 'LLP'],
  ['private_limited', 'Private limited company'],
  ['public_limited', 'Public limited company'],
  ['individual', 'Individual'],
  ['trust', 'Trust'],
  ['society', 'Society'],
  ['ngo', 'NGO'],
  ['not_yet_registered', 'Not yet registered'],
  ['other', 'Other'],
];

type Props = {
  saving: boolean;
  onSubmit: (input: OnboardRazorpayRouteAccount) => Promise<void>;
  onCancel?: () => void;
};

function text(fields: FormData, name: string): string | undefined {
  const value = String(fields.get(name) ?? '').trim();
  return value === '' ? undefined : value;
}

/**
 * Creates the restaurant's Razorpay Route linked account. PAN and bank details go straight to
 * Razorpay through the API; Restro does not keep them.
 */
export default function RouteOnboardingForm({ saving, onSubmit, onCancel }: Props): ReactElement {
  const [businessType, setBusinessType] = useState<RazorpayRouteBusinessType>('proprietorship');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [error, setError] = useState<string>();
  const panRequired = ROUTE_BUSINESS_PAN_REQUIRED.includes(businessType);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(undefined);
    const fields = new FormData(event.currentTarget);
    const parsed = onboardRazorpayRouteAccountSchema.safeParse({
      business: {
        legalName: text(fields, 'legalName'),
        displayName: text(fields, 'displayName'),
        type: businessType,
        email: text(fields, 'businessEmail'),
        phone: text(fields, 'businessPhone')?.replace(/\D/g, '').slice(-10),
        contactName: text(fields, 'contactName'),
        pan: text(fields, 'businessPan'),
        gst: text(fields, 'gst'),
        address: {
          street1: text(fields, 'street1'),
          street2: text(fields, 'street2'),
          city: text(fields, 'city'),
          state: text(fields, 'state'),
          postalCode: text(fields, 'postalCode'),
        },
      },
      stakeholder: {
        name: text(fields, 'stakeholderName'),
        email: text(fields, 'stakeholderEmail'),
        pan: text(fields, 'stakeholderPan'),
      },
      bank: {
        accountNumber: text(fields, 'accountNumber'),
        ifsc: text(fields, 'ifsc'),
        beneficiaryName: text(fields, 'beneficiaryName'),
      },
      acceptTerms,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? `${fieldLabel(issue.path)}${issue.message}` : 'Check the details.');
      return;
    }
    await onSubmit(parsed.data);
  }

  return (
    <form className="mt-4 space-y-6" onSubmit={(event) => void submit(event)} noValidate>
      <fieldset disabled={saving} className="space-y-6">
        <Section title="Business">
          <Field label="Legal business name" name="legalName" required wide />
          <Field label="Name guests see (optional)" name="displayName" />
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="route-business-type" className="block text-sm font-medium">
              Business type
            </label>
            <TomSelect
              id="route-business-type"
              className="w-full"
              value={businessType}
              onChange={(event) => setBusinessType(event.target.value as RazorpayRouteBusinessType)}
            >
              {BUSINESS_TYPES.map(([value, label]) => (
                <TomSelectOption key={value} value={value}>
                  {label}
                </TomSelectOption>
              ))}
            </TomSelect>
          </div>
          <Field label="Contact person" name="contactName" required />
          <Field label="Business email" name="businessEmail" type="email" required />
          <Field label="Business phone" name="businessPhone" type="tel" required />
          <Field
            label={panRequired ? 'Business PAN' : 'Business PAN (optional)'}
            name="businessPan"
            required={panRequired}
            mono
          />
          <Field label="GSTIN (optional)" name="gst" mono />
        </Section>

        <Section title="Registered address">
          <Field label="Street address" name="street1" required wide />
          <Field label="Area / landmark (optional)" name="street2" wide />
          <Field label="City" name="city" required />
          <Field label="State" name="state" required />
          <Field label="PIN code" name="postalCode" inputMode="numeric" required />
        </Section>

        <Section
          title="Owner or signatory"
          description="Razorpay allows one stakeholder for Route. Use their personal PAN."
        >
          <Field label="Full name (as on PAN)" name="stakeholderName" required />
          <Field label="Email" name="stakeholderEmail" type="email" required />
          <Field label="Personal PAN" name="stakeholderPan" required mono />
        </Section>

        <Section title="Settlement bank account">
          <Field label="Account holder name" name="beneficiaryName" required wide />
          <Field label="Account number" name="accountNumber" inputMode="numeric" required mono />
          <Field label="IFSC" name="ifsc" required mono />
        </Section>

        <label className="flex items-start gap-2.5 text-sm leading-relaxed">
          <Checkbox
            checked={acceptTerms}
            onCheckedChange={(checked) => setAcceptTerms(checked === true)}
            className="mt-0.5"
            aria-label="Accept Razorpay’s terms"
          />
          <span>
            I accept Razorpay’s terms for Route linked accounts and confirm these details are
            correct.
          </span>
        </label>
      </fieldset>

      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button disabled={saving} type="submit" className="h-10 rounded-lg px-5">
          {saving ? 'Submitting to Razorpay…' : 'Submit to Razorpay'}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <LockKeyhole className="size-3.5 shrink-0" aria-hidden />
          Sent to Razorpay, not stored by Restro
        </span>
      </div>
    </form>
  );
}

const FIELD_LABELS: Record<string, string> = {
  legalName: 'Legal business name',
  email: 'Email',
  phone: 'Phone',
  contactName: 'Contact person',
  pan: 'PAN',
  gst: 'GSTIN',
  street1: 'Street address',
  city: 'City',
  state: 'State',
  postalCode: 'PIN code',
  name: 'Name',
  accountNumber: 'Account number',
  ifsc: 'IFSC',
  beneficiaryName: 'Account holder name',
};

function fieldLabel(path: (string | number)[]): string {
  const last = path[path.length - 1];
  const label = typeof last === 'string' ? FIELD_LABELS[last] : undefined;
  return label ? `${label}: ` : '';
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}): ReactElement {
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <div className="grid gap-4 @sm:grid-cols-2">{children}</div>
    </div>
  );
}

function Field({
  label,
  name,
  type = 'text',
  required,
  wide,
  mono,
  inputMode,
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  wide?: boolean;
  mono?: boolean;
  inputMode?: 'numeric';
}): ReactElement {
  const id = `route-${name}`;
  return (
    <div className={`min-w-0 space-y-1.5 ${wide ? '@sm:col-span-2' : ''}`}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        required={required}
        autoComplete="off"
        className={`${styles.input} ${mono ? 'font-mono uppercase' : ''}`}
      />
    </div>
  );
}
