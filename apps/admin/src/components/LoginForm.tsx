'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AdminLoginRequest,
  adminLoginRequestSchema,
  errorResponseSchema,
} from '@rms/api-contract';
import { Button } from '@rms/ui/button';
import { Field, FieldError, FieldLabel } from '@rms/ui/field';
import { Input } from '@rms/ui/input';
import { PasswordInput } from '@rms/ui/password-input';
import { isAxiosError } from 'axios';
import { CircleAlert } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';

import { useAdminSession } from '@/lib/auth';

function signInErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    if (error.response?.status === 401) {
      return "That email and password don't match. Check them and try again.";
    }
    const envelope = errorResponseSchema.safeParse(error.response?.data);
    if (envelope.success) return [envelope.data.message].flat().join(' ');
    if (!error.response) return "Couldn't reach the server. Check your connection and try again.";
  }
  return "Couldn't sign you in. Try again.";
}

export function LoginForm(): ReactElement {
  const { signIn } = useAdminSession();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AdminLoginRequest>({
    resolver: zodResolver(adminLoginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = handleSubmit(async (credentials) => {
    setFailure(null);
    try {
      await signIn(credentials);
    } catch (error) {
      setFailure(signInErrorMessage(error));
    }
  });

  return (
    <form
      noValidate
      method="post"
      onSubmit={onSubmit}
      className="flex flex-col gap-4 rounded-xl border bg-card p-7 shadow-xs"
    >
      <div>
        <h1 className="mb-1 text-[22px] font-bold">Sign in</h1>
        <p className="text-sm text-muted-foreground">
          For the Restro team only. Restaurant owners sign in at app.restro.in.
        </p>
      </div>
      {failure && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg bg-red-100 px-3 py-2.5 text-[13.5px] leading-snug text-red-800"
        >
          <CircleAlert aria-hidden="true" className="mt-px size-4.5 shrink-0" />
          <span>{failure}</span>
        </div>
      )}
      <Field data-invalid={Boolean(errors.email)} className="gap-1.5">
        <FieldLabel htmlFor="email">Work email</FieldLabel>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          placeholder="you@restro.in"
          aria-invalid={Boolean(errors.email || failure)}
          {...register('email')}
        />
        <FieldError errors={[errors.email]} />
      </Field>
      <Field data-invalid={Boolean(errors.password)} className="gap-1.5">
        <FieldLabel htmlFor="password">Password</FieldLabel>
        <PasswordInput
          id="password"
          autoComplete="current-password"
          placeholder="••••••••"
          aria-invalid={Boolean(errors.password || failure)}
          {...register('password')}
        />
        <FieldError errors={[errors.password]} />
      </Field>
      <Button type="submit" size="lg" className="mt-1" disabled={isSubmitting}>
        {isSubmitting ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-xs text-muted-foreground">
        Every sign-in and change is recorded in the platform audit log.
      </p>
    </form>
  );
}
