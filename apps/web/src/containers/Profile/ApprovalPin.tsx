'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { setApprovalPinRequestSchema } from '@rms/api-contract';
import { type ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useSetApprovalPin } from '@/services/api/requests/profile';

const approvalPinFormSchema = setApprovalPinRequestSchema
  .extend({ confirmPin: z.string() })
  .refine((values) => values.pin === values.confirmPin, {
    message: 'The PINs do not match',
    path: ['confirmPin'],
  });
type ApprovalPinFormValues = z.infer<typeof approvalPinFormSchema>;

/**
 * The PIN a manager types on a colleague's screen to approve a big discount or a comp (REST-133),
 * a paid bill reprint (REST-134) or a guest without a phone code (REST-179). Shown to holders of
 * bill:approve-discount, bill:reprint or reservation:approve-unverified.
 */
export default function ApprovalPin({ hasPin }: { hasPin: boolean }): ReactElement {
  const { mutateAsync: setApprovalPin, isPending } = useSetApprovalPin();
  const form = useForm<ApprovalPinFormValues>({
    resolver: zodResolver(approvalPinFormSchema),
    defaultValues: { currentPassword: '', pin: '', confirmPin: '' },
  });
  const { errors, isDirty } = form.formState;

  const submit = form.handleSubmit(async ({ currentPassword, pin }) => {
    try {
      await setApprovalPin({ currentPassword, pin });
      form.reset();
    } catch {
      // The mutation hook reports the error; keep what was typed.
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Approval PIN
          <Badge variant={hasPin ? 'active' : 'inactive'}>
            {hasPin ? 'PIN set' : 'No PIN yet'}
          </Badge>
        </CardTitle>
        <CardDescription>
          Approve what your role allows (big discounts, complimentary items or bill reprints) on a
          colleague&apos;s screen with your email and this PIN.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate>
          <FieldGroup>
            <Field data-invalid={Boolean(errors.currentPassword)}>
              <FieldLabel htmlFor="approval-pin-password">Current password</FieldLabel>
              <Input
                id="approval-pin-password"
                type="password"
                autoComplete="current-password"
                aria-invalid={Boolean(errors.currentPassword)}
                {...form.register('currentPassword')}
              />
              <FieldError>{errors.currentPassword?.message}</FieldError>
            </Field>
            <Field data-invalid={Boolean(errors.pin)}>
              <FieldLabel htmlFor="approval-pin">{hasPin ? 'New PIN' : 'PIN'}</FieldLabel>
              <Input
                id="approval-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                aria-invalid={Boolean(errors.pin)}
                {...form.register('pin')}
              />
              <FieldDescription>4–6 digits. Don&apos;t share it.</FieldDescription>
              <FieldError>{errors.pin?.message}</FieldError>
            </Field>
            <Field data-invalid={Boolean(errors.confirmPin)}>
              <FieldLabel htmlFor="approval-pin-confirm">Confirm PIN</FieldLabel>
              <Input
                id="approval-pin-confirm"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                aria-invalid={Boolean(errors.confirmPin)}
                {...form.register('confirmPin')}
              />
              <FieldError>{errors.confirmPin?.message}</FieldError>
            </Field>
            <div className="flex justify-end pt-2">
              <Button type="submit" disabled={!isDirty || isPending}>
                {isPending ? 'Saving…' : hasPin ? 'Change PIN' : 'Set PIN'}
              </Button>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
