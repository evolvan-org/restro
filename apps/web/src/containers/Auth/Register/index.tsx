'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { API_ERROR_CODES, registerRequestSchema } from '@rms/api-contract';
import { useRouter } from 'next/navigation';
import { type ReactElement, useEffect, useMemo } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';

import { RegisterForm, type RegisterFormValues } from '@/components/register-form';
import usePhoneOtp from '@/hooks/usePhoneOtp';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { useRegister } from '@/services/api/requests/auth';
import { phoneOtpApi, SIGNUP_PHONE_OTP_PATH } from '@/services/api/requests/phone-otp';

// FE-only: confirm-password is validated in the browser and never sent to the API. The phone
// proof comes from the inline WhatsApp code check, not from a field.
const registerFormSchema = registerRequestSchema
  .omit({ phoneVerificationToken: true })
  .extend({ confirmPassword: z.string().min(1) })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type RegisterProps = {
  /** Sign-up access key from the page URL (`?key=`); sent with the request. */
  accessKey?: string;
};

export default function Register({ accessKey }: RegisterProps): ReactElement {
  const router = useRouter();
  const registerUser = useRegister(accessKey);
  const form = useForm<RegisterFormValues>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      name: '',
      restaurantName: '',
      email: '',
      phone: '',
      password: '',
      confirmPassword: '',
    },
  });
  const phone = useWatch({ control: form.control, name: 'phone' });
  const otpApi = useMemo(
    () =>
      phoneOtpApi(SIGNUP_PHONE_OTP_PATH, {
        headers: accessKey ? { 'x-registration-key': accessKey } : undefined,
      }),
    [accessKey],
  );
  const otp = usePhoneOtp(phone, otpApi);
  const { clearErrors } = form;
  useEffect(() => {
    if (otp.token) clearErrors('phone');
  }, [otp.token, clearErrors]);

  const onSubmit = form.handleSubmit(({ confirmPassword: _confirmPassword, ...payload }) => {
    if (!otp.token || otp.phone !== payload.phone) {
      form.setError('phone', {
        message: 'Verify your phone number with the code we send you on WhatsApp.',
      });
      return;
    }
    registerUser.mutate(
      { ...payload, phoneVerificationToken: otp.token },
      {
        // Straight into guided setup. Verification stays non-blocking: the email is already on its
        // way, and the dashboard banner offers a resend.
        onSuccess: () => {
          router.push('/onboarding');
        },
        // The proof expired or was used: ask for a fresh code rather than a dead end.
        onError: (error) => {
          if (getApiErrorCode(error) === API_ERROR_CODES.PHONE_VERIFICATION_REQUIRED) otp.reset();
        },
      },
    );
  });

  return (
    <RegisterForm
      errors={{
        name: form.formState.errors.name?.message,
        restaurantName: form.formState.errors.restaurantName?.message,
        email: form.formState.errors.email?.message,
        phone: form.formState.errors.phone?.message,
        password: form.formState.errors.password?.message,
        confirmPassword: form.formState.errors.confirmPassword?.message,
      }}
      isSubmitting={form.formState.isSubmitting || registerUser.isPending}
      onSubmit={onSubmit}
      register={form.register}
      phone={phone}
      onPhoneChange={(value) => form.setValue('phone', value, { shouldDirty: true })}
      otp={otp}
      submitError={
        registerUser.isError
          ? getApiErrorMessage(registerUser.error, 'Unable to create account.')
          : undefined
      }
    />
  );
}
