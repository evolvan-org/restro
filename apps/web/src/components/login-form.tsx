import type { LoginRequest } from '@rms/api-contract';
import { cn } from 'cn';
import Link from 'next/link';
import type { UseFormRegister } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';

export function LoginForm({
  className,
  errors,
  isSubmitting,
  onSubmit,
  register,
  submitError,
  notice,
  requiresCode,
  ...props
}: React.ComponentProps<'div'> & {
  errors?: Partial<Record<keyof LoginRequest, string>>;
  isSubmitting?: boolean;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  register: UseFormRegister<LoginRequest>;
  submitError?: string;
  requiresCode?: boolean;
  /** Blue, non-error notice (e.g. the restaurant isn't ready for staff yet). */
  notice?: { title: string; body: string };
}) {
  return (
    <div className={cn('flex flex-col gap-8', className)} {...props}>
      <div className="space-y-2">
        <h1 className="text-[32px] font-semibold tracking-[-0.03em]">Welcome back</h1>
        <p className="text-sm text-muted-foreground">Sign in to your Restro account to continue.</p>
      </div>
      <div>
        {notice && (
          <div
            role="status"
            className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900"
          >
            <p className="font-semibold">{notice.title}</p>
            <p>{notice.body}</p>
          </div>
        )}
        <form onSubmit={onSubmit}>
          <FieldGroup>
            <Field data-invalid={!!errors?.email}>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input
                id="email"
                type="email"
                placeholder="you@restaurant.com"
                autoComplete="email"
                className="h-11"
                aria-invalid={!!errors?.email}
                {...register('email')}
                required
              />
              <FieldError>{errors?.email}</FieldError>
            </Field>
            <Field data-invalid={!!errors?.password}>
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <Link href="/auth/forgot-password" className="text-sm underline underline-offset-4">
                  Forgot password?
                </Link>
              </div>
              <PasswordInput
                id="password"
                autoComplete="current-password"
                className="h-11"
                aria-invalid={!!errors?.password}
                {...register('password')}
                required
              />
              <FieldError>{errors?.password}</FieldError>
            </Field>
            {requiresCode && (
              <Field data-invalid={Boolean(errors?.verificationCode)}>
                <FieldLabel htmlFor="verification-code">Authenticator or recovery code</FieldLabel>
                <Input
                  id="verification-code"
                  className="h-11"
                  autoComplete="one-time-code"
                  {...register('verificationCode', {
                    setValueAs: (value: string) => value.trim() || undefined,
                  })}
                  required
                />
                <FieldError>{errors?.verificationCode}</FieldError>
              </Field>
            )}
            {submitError && <FieldError>{submitError}</FieldError>}
            <Field>
              <Button
                type="submit"
                size="lg"
                className="h-11 w-full text-sm"
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Signing in...' : 'Sign in'}
              </Button>
            </Field>
            <FieldDescription className="text-center">
              New to Restro?{' '}
              <Link
                href="/auth/register"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Start your free trial
              </Link>
            </FieldDescription>
            <FieldDescription className="text-center">
              Want to see it first?{' '}
              <Link
                href="/book-demo"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Book a demo
              </Link>
            </FieldDescription>
          </FieldGroup>
        </form>
      </div>
    </div>
  );
}
