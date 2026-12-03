'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { type DemoRequest, demoRequestSchema } from '@rms/api-contract';
import type { ReactElement } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCreateDemoRequest } from '@/services/api/requests/demo-requests';

type TextField = 'name' | 'email' | 'phone' | 'restaurantName' | 'city';

const TEXT_FIELDS: {
  name: TextField;
  label: string;
  type: string;
  autoComplete: string;
}[] = [
  { name: 'name', label: 'Your name', type: 'text', autoComplete: 'name' },
  { name: 'email', label: 'Work email', type: 'email', autoComplete: 'email' },
  { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel' },
  { name: 'restaurantName', label: 'Restaurant name', type: 'text', autoComplete: 'organization' },
  { name: 'city', label: 'City', type: 'text', autoComplete: 'address-level2' },
];

export type DemoRequestFormProps = {
  /** Keeps field ids unique when the page and the modal could both be mounted. */
  idPrefix: string;
  /** Shown as a button on the thank-you panel, e.g. to close the modal. */
  onDone?: () => void;
  doneLabel?: string;
};

/**
 * "Book a demo" lead form, shared by the /book-demo page and the landing-page modal. Uses the app's
 * UI primitives (not the landing `rs-*` tokens) because the modal renders in a portal outside
 * `[data-landing]`.
 */
export default function DemoRequestForm({
  idPrefix,
  onDone,
  doneLabel = 'Done',
}: DemoRequestFormProps): ReactElement {
  const request = useCreateDemoRequest();
  const form = useForm<DemoRequest>({
    resolver: zodResolver(demoRequestSchema),
    defaultValues: {
      name: '',
      email: '',
      phone: '',
      restaurantName: '',
      city: '',
      outletCount: 1,
      message: '',
      website: '',
    },
  });
  const { errors } = form.formState;
  const id = (field: string): string => `${idPrefix}-demo-${field}`;

  if (request.isSuccess) {
    return (
      <div className="space-y-4 text-sm" role="status">
        <p className="font-medium">Thanks, we&apos;ve got your request.</p>
        <p className="text-muted-foreground">
          Someone from our team will reach out within one business day to set up your demo.
        </p>
        {onDone && (
          <Button type="button" onClick={onDone}>
            {doneLabel}
          </Button>
        )}
      </div>
    );
  }

  return (
    <form
      className="relative"
      onSubmit={form.handleSubmit((input) => request.mutate(input))}
      noValidate
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          {TEXT_FIELDS.map((field) => (
            <Field key={field.name} data-invalid={Boolean(errors[field.name])}>
              <FieldLabel htmlFor={id(field.name)}>{field.label}</FieldLabel>
              <Input
                id={id(field.name)}
                type={field.type}
                autoComplete={field.autoComplete}
                disabled={request.isPending}
                aria-invalid={Boolean(errors[field.name])}
                {...form.register(field.name)}
              />
              <FieldError>{errors[field.name]?.message}</FieldError>
            </Field>
          ))}
          <Field data-invalid={Boolean(errors.outletCount)}>
            <FieldLabel htmlFor={id('outlets')}>Number of outlets</FieldLabel>
            <Input
              id={id('outlets')}
              type="number"
              inputMode="numeric"
              min={1}
              disabled={request.isPending}
              aria-invalid={Boolean(errors.outletCount)}
              {...form.register('outletCount', { valueAsNumber: true })}
            />
            <FieldError>{errors.outletCount?.message}</FieldError>
          </Field>
        </div>

        <Field data-invalid={Boolean(errors.message)}>
          <FieldLabel htmlFor={id('message')}>Anything we should know? (optional)</FieldLabel>
          <Textarea
            id={id('message')}
            rows={3}
            disabled={request.isPending}
            aria-invalid={Boolean(errors.message)}
            {...form.register('message')}
          />
          <FieldError>{errors.message?.message}</FieldError>
        </Field>

        {/* Honeypot: off-screen (not display:none, which bots skip) and out of the tab order. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor={id('website')}>Website</label>
          <input
            id={id('website')}
            type="text"
            tabIndex={-1}
            autoComplete="off"
            {...form.register('website')}
          />
        </div>

        {request.isError && (
          <FieldError>
            {getApiErrorMessage(request.error, "We couldn't send your request. Please try again.")}
          </FieldError>
        )}
        <Button type="submit" disabled={request.isPending}>
          {request.isPending ? 'Sending…' : 'Book a demo'}
        </Button>
      </FieldGroup>
    </form>
  );
}
