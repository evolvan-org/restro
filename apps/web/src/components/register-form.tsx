import type { RegisterRequest } from '@rms/api-contract';
import { TRIAL_DAYS } from '@rms/entitlements';
import { cn } from 'cn';
import Link from 'next/link';
import type { UseFormRegister } from 'react-hook-form';

import PhoneOtpVerification from '@/components/PhoneOtpVerification';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { PhoneInput } from '@/components/ui/phone-input';
import type { PhoneOtp } from '@/hooks/usePhoneOtp';

/**
 * Register form values, including the FE-only confirm-password field. The phone proof is sent
 * alongside, from the inline WhatsApp code check.
 */
export type RegisterFormValues = Omit<RegisterRequest, 'phoneVerificationToken'> & {
  confirmPassword: string;
};

export function RegisterForm({
  className,
  errors,
  isSubmitting,
  onSubmit,
  register,
  phone,
  onPhoneChange,
  otp,
  phoneVerified,
  waOptIn,
  onWaOptInChange,
  submitError,
  ...props
}: React.ComponentProps<'div'> & {
  errors?: Partial<Record<keyof RegisterFormValues, string>>;
  isSubmitting?: boolean;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  register: UseFormRegister<RegisterFormValues>;
  phone: string;
  onPhoneChange: (value: string) => void;
  otp: PhoneOtp;
  /** The create button stays disabled until this is true. */
  phoneVerified: boolean;
  waOptIn: boolean;
  onWaOptInChange: (value: boolean) => void;
  submitError?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-8', className)} {...props}>
      <div className="space-y-2">
        <h1 className="text-[32px] font-semibold tracking-[-0.03em]">Create your account</h1>
        <p className="text-sm text-muted-foreground">
          Free for {TRIAL_DAYS} days, with no payment to start. Setup takes a few minutes.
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
            <Field data-invalid={!!errors?.phone}>
              <FieldLabel htmlFor="phone">Mobile number</FieldLabel>
              <PhoneInput
                id="phone"
                placeholder="98765 43210"
                inputClassName="h-11"
                countryClassName="h-11"
                aria-invalid={!!errors?.phone}
                value={phone}
                onChange={onPhoneChange}
                disabled={isSubmitting}
                required
              />
              <PhoneOtpVerification
                otp={otp}
                idPrefix="register-phone"
                disabled={isSubmitting}
                hint="We'll send a code on WhatsApp to confirm it's yours."
              />
              <FieldError>{errors?.phone}</FieldError>
              <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
                <Checkbox
                  className="mt-0.5"
                  checked={waOptIn}
                  disabled={isSubmitting}
                  onCheckedChange={(checked) => onWaOptInChange(checked)}
                />
                <span>
                  Send me account updates from Restro on WhatsApp. You can turn this off any time in
                  Profile.
                </span>
              </label>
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
                disabled={isSubmitting || !phoneVerified}
              >
                {isSubmitting ? 'Creating account...' : 'Create account'}
              </Button>
              {!phoneVerified && (
                <FieldDescription className="text-center">
                  Verify your mobile number to create your account.
                </FieldDescription>
              )}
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
