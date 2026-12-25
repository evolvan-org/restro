'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type ChangePasswordRequest,
  changePasswordRequestSchema,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  type UpdateProfileRequest,
  updateProfileRequestSchema,
} from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import { ShieldCheck } from 'lucide-react';
import { type ReactElement, useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import useShowApiError from '@/hooks/api/useShowApiError';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { formatRoleLabel } from '@/lib/utils';
import { useChangePassword, useProfile, useUpdateProfile } from '@/services/api/requests/profile';

import OwnerWhatsAppNumber from '../WhatsApp/OwnerWhatsAppNumber';
import ApprovalPin from './ApprovalPin';
import Authenticator from './Authenticator';

export default function Profile({ security = false }: { security?: boolean }): ReactElement {
  const profile = useProfile();
  const { canAny } = usePermissions();
  const { has } = useFeatures();
  const {
    mutateAsync: updateProfile,
    isPending: isUpdatingProfile,
    isSuccess: isProfileUpdated,
  } = useUpdateProfile();
  const {
    mutateAsync: changePassword,
    data: passwordResponse,
    isPending: isChangingPassword,
    isSuccess: isPasswordChanged,
  } = useChangePassword();
  const showApiError = useShowApiError('Unable to load your profile.');

  const profileForm = useForm<UpdateProfileRequest>({
    resolver: zodResolver(updateProfileRequestSchema),
    defaultValues: {
      name: '',
      phone: '',
    },
  });

  const passwordForm = useForm<ChangePasswordRequest>({
    resolver: zodResolver(changePasswordRequestSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
    },
  });

  const { isDirty: isProfileDirty } = profileForm.formState;
  const { isDirty: isPasswordDirty } = passwordForm.formState;

  useEffect(() => {
    if (profile.data) {
      profileForm.reset({
        name: profile.data.name,
        phone: profile.data.phone ?? '',
      });
    }
  }, [profile.data, profileForm]);

  useEffect(() => {
    if (profile.error) showApiError(profile.error);
  }, [profile.error, profile.errorUpdatedAt, showApiError]);

  useEffect(() => {
    if (isPasswordChanged) passwordForm.reset();
  }, [isPasswordChanged, passwordForm]);

  const submitProfile = profileForm.handleSubmit(async (values) => {
    try {
      await updateProfile({
        name: values.name,
        phone: values.phone || null,
      });
      profileForm.reset(values);
    } catch {
      // The mutation hook reports the error through useShowApiError; preserve the form values.
    }
  });

  const submitPassword = passwordForm.handleSubmit(async (values) => {
    try {
      await changePassword(values);
    } catch {
      // The mutation hook reports the error through useShowApiError; preserve the form values.
    }
  });

  if (profile.isPending) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-sm text-muted-foreground">Loading your profile…</p>
      </div>
    );
  }

  if (profile.isError || !profile.data) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="space-y-4 text-center">
          <p role="alert" className="text-sm text-destructive">
            Unable to load your profile.
          </p>
          <Button type="button" variant="outline" onClick={() => profile.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <section className="max-w-2xl space-y-5">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">
          {security ? 'Security' : 'Profile'}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {security
            ? 'Manage your password and authenticator.'
            : 'Manage your personal information.'}
        </p>
      </div>

      {!security && (
        <Card>
          <CardHeader>
            <CardTitle>Personal information</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitProfile} noValidate>
              <FieldGroup>
                <div className="flex items-center gap-3">
                  <span
                    className="flex size-12 items-center justify-center rounded-full bg-muted text-lg font-semibold"
                    aria-hidden
                  >
                    {Array.from(profile.data.name.trim())[0]?.toUpperCase()}
                  </span>
                </div>
                <Field data-invalid={Boolean(profileForm.formState.errors.name)}>
                  <FieldLabel htmlFor="profile-name">Name</FieldLabel>
                  <Input
                    id="profile-name"
                    autoComplete="name"
                    aria-invalid={Boolean(profileForm.formState.errors.name)}
                    {...profileForm.register('name')}
                  />
                  <FieldError>{profileForm.formState.errors.name?.message}</FieldError>
                </Field>

                <Field data-invalid={Boolean(profileForm.formState.errors.phone)}>
                  <FieldLabel htmlFor="profile-phone">Phone number</FieldLabel>
                  <Controller
                    name="phone"
                    control={profileForm.control}
                    render={({ field }) => (
                      <PhoneInput
                        id="profile-phone"
                        aria-invalid={Boolean(profileForm.formState.errors.phone)}
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                      />
                    )}
                  />
                  <FieldError>{profileForm.formState.errors.phone?.message}</FieldError>
                </Field>

                <Field>
                  <FieldLabel htmlFor="profile-email">Email address</FieldLabel>
                  <Input
                    id="profile-email"
                    type="email"
                    value={profile.data.email}
                    disabled
                    readOnly
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="profile-role">Assigned role</FieldLabel>
                  <div className="relative">
                    <ShieldCheck
                      className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden
                    />
                    <Input
                      id="profile-role"
                      className="pl-8"
                      value={formatRoleLabel(profile.data.role)}
                      disabled
                      readOnly
                    />
                  </div>
                  <FieldDescription>
                    Your role can only be changed by an administrator.
                  </FieldDescription>
                </Field>

                {isProfileUpdated && (
                  <p
                    role="status"
                    className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
                  >
                    Profile updated successfully.
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!isProfileDirty || isUpdatingProfile}
                    onClick={() => profileForm.reset()}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={!isProfileDirty || isUpdatingProfile}>
                    {isUpdatingProfile ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      )}

      {!security &&
        canAny([
          Permission.BILL_APPROVE_DISCOUNT,
          Permission.BILL_REPRINT,
          Permission.RESERVATION_APPROVE_UNVERIFIED,
        ]) && <ApprovalPin hasPin={profile.data.hasApprovalPin} />}

      {/* The owner's WhatsApp number is part of the WhatsApp module (REST-166 gates its API). */}
      {!security && has(Feature.WHATSAPP) && (
        <Card>
          <CardHeader>
            <CardTitle>WhatsApp</CardTitle>
          </CardHeader>
          <CardContent>
            <OwnerWhatsAppNumber />
          </CardContent>
        </Card>
      )}

      {security && (
        <Card>
          <CardHeader>
            <CardTitle>Change password</CardTitle>
            <CardDescription>
              Confirm your current password before setting a new one.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitPassword} noValidate>
              <FieldGroup>
                <Field data-invalid={Boolean(passwordForm.formState.errors.currentPassword)}>
                  <FieldLabel htmlFor="current-password">Current password</FieldLabel>
                  <Input
                    id="current-password"
                    type="password"
                    autoComplete="current-password"
                    aria-invalid={Boolean(passwordForm.formState.errors.currentPassword)}
                    {...passwordForm.register('currentPassword')}
                  />
                  <FieldError>{passwordForm.formState.errors.currentPassword?.message}</FieldError>
                </Field>

                <Field data-invalid={Boolean(passwordForm.formState.errors.newPassword)}>
                  <FieldLabel htmlFor="new-password">New password</FieldLabel>
                  <Input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    aria-invalid={Boolean(passwordForm.formState.errors.newPassword)}
                    {...passwordForm.register('newPassword')}
                  />
                  <FieldDescription>
                    Use {PASSWORD_MIN_LENGTH} or more characters, up to {PASSWORD_MAX_BYTES} UTF-8
                    bytes.
                  </FieldDescription>
                  <FieldError>{passwordForm.formState.errors.newPassword?.message}</FieldError>
                </Field>

                {isPasswordChanged && passwordResponse && (
                  <p
                    role="status"
                    className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
                  >
                    {passwordResponse.message}.
                  </p>
                )}

                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={!isPasswordDirty || isChangingPassword}>
                    {isChangingPassword ? 'Updating…' : 'Update password'}
                  </Button>
                </div>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      )}
      {security && <Authenticator />}
    </section>
  );
}
