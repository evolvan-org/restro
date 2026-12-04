import type { RegisterRequest } from '@rms/api-contract';
import { cn } from 'cn';
import Link from 'next/link';
import type { UseFormRegister } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';

/** Register form values, including the FE-only confirm-password field. */
export type RegisterFormValues = RegisterRequest & { confirmPassword: string };

export function RegisterForm({
  className,
  errors,
  isSubmitting,
  onSubmit,
  register,
  submitError,
  ...props
}: React.ComponentProps<'div'> & {
  errors?: Partial<Record<keyof RegisterFormValues, string>>;
  isSubmitting?: boolean;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  register: UseFormRegister<RegisterFormValues>;
  submitError?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-8', className)} {...props}>
      <div className="space-y-2">
        <h1 className="text-[32px] font-semibold tracking-[-0.03em]">Create your account</h1>
        <p className="text-sm text-muted-foreground">
          Tell us about you and your restaurant. Setup takes a few minutes.
        </p>
      </div>
      <div>
        <form onSubmit={onSubmit}>
          <FieldGroup>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field data-invalid={!!errors?.name}>
                <FieldLabel htmlFor="name">Name</FieldLabel>
                <Input
                  id="name"
                  type="text"
                  placeholder="Jane Doe"
                  autoComplete="name"
                  className="h-11"
                  aria-invalid={!!errors?.name}
                  {...register('name')}
                  required
                />
                <FieldError>{errors?.name}</FieldError>
              </Field>
              <Field data-invalid={!!errors?.restaurantName}>
                <FieldLabel htmlFor="restaurantName">Restaurant name</FieldLabel>
                <Input
                  id="restaurantName"
                  type="text"
                  placeholder="Jane's Bistro"
                  autoComplete="organization"
                  className="h-11"
                  aria-invalid={!!errors?.restaurantName}
                  {...register('restaurantName')}
                  required
                />
                <FieldError>{errors?.restaurantName}</FieldError>
              </Field>
            </div>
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
            <div className="grid gap-5 sm:grid-cols-2">
              <Field data-invalid={!!errors?.password}>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <PasswordInput
                  id="password"
                  autoComplete="new-password"
                  className="h-11"
                  aria-invalid={!!errors?.password}
                  {...register('password')}
                  required
                />
                <FieldError>{errors?.password}</FieldError>
              </Field>
              <Field data-invalid={!!errors?.confirmPassword}>
                <FieldLabel htmlFor="confirmPassword">Confirm password</FieldLabel>
                <PasswordInput
                  id="confirmPassword"
                  autoComplete="new-password"
                  className="h-11"
                  aria-invalid={!!errors?.confirmPassword}
                  {...register('confirmPassword')}
                  required
                />
                <FieldError>{errors?.confirmPassword}</FieldError>
              </Field>
            </div>
            {submitError && <FieldError>{submitError}</FieldError>}
            <Field>
              <Button
                type="submit"
                size="lg"
                className="h-11 w-full text-sm"
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Creating account...' : 'Create account'}
              </Button>
            </Field>
            <FieldDescription className="text-center">
              Already have an account?{' '}
              <Link
                href="/auth/login"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Sign in
              </Link>
            </FieldDescription>
          </FieldGroup>
        </form>
      </div>
    </div>
  );
}
