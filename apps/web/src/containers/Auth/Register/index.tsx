'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerRequestSchema } from '@rms/api-contract';
import { useRouter } from 'next/navigation';
import type { ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { RegisterForm, type RegisterFormValues } from '@/components/register-form';
import { getApiErrorMessage } from '@/lib/api-error';
import { useRegister } from '@/services/api/requests/auth';

// FE-only: confirm-password is validated in the browser and never sent to the API.
const registerFormSchema = registerRequestSchema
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
      password: '',
      confirmPassword: '',
    },
  });

  const onSubmit = form.handleSubmit(({ confirmPassword: _confirmPassword, ...payload }) => {
    registerUser.mutate(payload, {
      // Straight into guided setup. Verification stays non-blocking: the email is already on its
      // way, and the dashboard banner offers a resend.
      onSuccess: () => {
        router.push('/onboarding');
      },
    });
  });

  return (
    <RegisterForm
      errors={{
        name: form.formState.errors.name?.message,
        restaurantName: form.formState.errors.restaurantName?.message,
        email: form.formState.errors.email?.message,
        password: form.formState.errors.password?.message,
        confirmPassword: form.formState.errors.confirmPassword?.message,
      }}
      isSubmitting={form.formState.isSubmitting || registerUser.isPending}
      onSubmit={onSubmit}
      register={form.register}
      submitError={
        registerUser.isError
          ? getApiErrorMessage(registerUser.error, 'Unable to create account.')
          : undefined
      }
    />
  );
}
