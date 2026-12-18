'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { type ManagerApproval, managerApprovalSchema } from '@rms/api-contract';
import { type ReactElement, useEffect } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InfoBanner, VoidSurface } from '@/components/VoidDialogs/parts';

type Props = {
  open: boolean;
  title: string;
  /** What is being approved, e.g. "25% discount (₹500) on INV-2026-000123". */
  summary: string;
  pending: boolean;
  /** The API's message, e.g. "Manager email or PIN is incorrect". */
  error: string | null;
  onCancel: () => void;
  onApprove: (approval: ManagerApproval) => void;
};

const FORM_ID = 'manager-approval-form';

/**
 * A manager approves a big discount or a comp on the actor's own screen with their email and
 * approval PIN (REST-133). The request is resent with `approval`; nothing waits in a queue.
 */
export default function ManagerApprovalDialog({
  open,
  title,
  summary,
  pending,
  error,
  onCancel,
  onApprove,
}: Props): ReactElement | null {
  const form = useForm<ManagerApproval>({
    resolver: zodResolver(managerApprovalSchema),
    defaultValues: { email: '', pin: '' },
  });
  const { errors } = form.formState;

  // Start empty each time; never keep a manager's PIN around.
  useEffect(() => {
    if (open) form.reset({ email: '', pin: '' });
  }, [open, form]);

  if (!open) return null;

  return (
    <VoidSurface
      title={title}
      subtitle={summary}
      onClose={onCancel}
      busy={pending}
      footer={
        <>
          <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} disabled={pending}>
            {pending ? 'Checking…' : 'Approve'}
          </Button>
        </>
      }
    >
      <InfoBanner>A manager enters their email and approval PIN on this screen.</InfoBanner>
      <form
        id={FORM_ID}
        noValidate
        onSubmit={form.handleSubmit((values) => onApprove(values))}
        className="flex flex-col gap-4"
      >
        <FieldGroup>
          <Field data-invalid={Boolean(errors.email)}>
            <FieldLabel htmlFor="manager-approval-email">Manager email</FieldLabel>
            <Input
              id="manager-approval-email"
              type="email"
              autoComplete="off"
              aria-invalid={Boolean(errors.email)}
              disabled={pending}
              {...form.register('email')}
            />
            <FieldError>{errors.email?.message}</FieldError>
          </Field>
          <Field data-invalid={Boolean(errors.pin || error)}>
            <FieldLabel htmlFor="manager-approval-pin">Approval PIN</FieldLabel>
            <Input
              id="manager-approval-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              aria-invalid={Boolean(errors.pin || error)}
              disabled={pending}
              {...form.register('pin')}
            />
            <FieldDescription>Set in My profile → Approval PIN.</FieldDescription>
            <FieldError>{errors.pin?.message ?? error}</FieldError>
          </Field>
        </FieldGroup>
      </form>
    </VoidSurface>
  );
}
