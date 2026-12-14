'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CreateStaffRequest,
  createStaffRequestSchema,
  type StaffAccount,
  type UpdateStaffRequest,
  updateStaffRequestSchema,
} from '@rms/api-contract';
import axios from 'axios';
import { type ReactElement, useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRoleLabel } from '@/lib/utils';
import { useProfile } from '@/services/api/requests/profile';
import { useCreateStaff, useStaffRoles, useUpdateStaff } from '@/services/api/requests/staff';
import { useHideSidePane } from '@/store/hooks/sidepane';

/** Props come from `useShowStaffFormSidePane()(account?)`, plus `onCancel`. */
export type StaffFormSidePaneProps = {
  /** The account to edit; omit to create a new one. */
  account?: StaffAccount;
  onCancel?: () => void;
};

const FORM_ID = 'staff-form';

/** Email is only part of the form when creating: it is fixed once the account exists. */
type StaffFormValues = UpdateStaffRequest & Partial<Pick<CreateStaffRequest, 'email'>>;

/** Create a pending invitation or edit an existing staff account. */
export default function StaffFormSidePane({
  account,
  onCancel,
}: StaffFormSidePaneProps): ReactElement {
  const isEdit = account !== undefined;
  const { data: profile } = useProfile();
  // The API rejects changing your own role, so the field is read-only for yourself.
  const isSelf = isEdit && profile?.email === account.email;

  const roles = useStaffRoles(true);
  const { mutateAsync: createStaff, isPending: isCreating } = useCreateStaff();
  const {
    mutateAsync: updateStaff,
    isPending: isUpdating,
    isSuccess: isUpdated,
  } = useUpdateStaff();
  const hideSidePane = useHideSidePane();

  const form = useForm<StaffFormValues>({
    // Editing never validates or sends an email: it is fixed at creation.
    resolver: zodResolver(isEdit ? updateStaffRequestSchema : createStaffRequestSchema),
    defaultValues: {
      name: account?.name ?? '',
      ...(!isEdit && { email: '' }),
      phone: account?.phone ?? '',
      roleId: account?.role.id ?? '',
    },
  });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (isUpdated) hideSidePane();
  }, [isUpdated, hideSidePane]);

  const roleOptions = [...(roles.data ?? [])];
  if (account && !roleOptions.some((role) => role.id === account.role.id)) {
    roleOptions.push(account.role);
  }

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      if (account) {
        // Email is fixed at creation; the API rejects it on edit.
        await updateStaff({
          id: account.id,
          input: { name: values.name, phone: values.phone, roleId: values.roleId },
        });
      } else if (values.email !== undefined) {
        // The create schema requires an email, so the resolver only gets here with one.
        const created = await createStaff({ ...values, email: values.email });
        if (created.emailSent) toast.success(created.message);
        else toast.warning(created.message);
        hideSidePane();
      }
    } catch (error) {
      // The mutation hook reports the error through useShowApiError; keep the form open. A 409 on
      // edit is the last-Account-Owner guard, which belongs next to the role it is about.
      if (isEdit && axios.isAxiosError(error) && error.response?.status === 409) {
        form.setError('roleId', {
          type: 'server',
          message: getApiErrorMessage(error, 'This change would leave no active Account Owner.'),
        });
      }
    }
  });

  const isSaving = isCreating || isUpdating;

  return (
    <>
      <SheetHeader>
        <SheetTitle>{isEdit ? 'Edit staff account' : 'Add staff account'}</SheetTitle>
        <SheetDescription>
          {isEdit
            ? 'Update the account details and role.'
            : 'The staff member will receive an email invitation to choose their password.'}
        </SheetDescription>
      </SheetHeader>

      <form id={FORM_ID} onSubmit={onSubmit} noValidate className="flex-1 overflow-y-auto px-4">
        <FieldGroup>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="staff-name">Name</FieldLabel>
            <Input
              id="staff-name"
              autoComplete="off"
              aria-invalid={Boolean(errors.name)}
              {...form.register('name')}
            />
            <FieldError>{errors.name?.message}</FieldError>
          </Field>

          <Field data-invalid={!isEdit && Boolean(errors.email)}>
            <FieldLabel htmlFor="staff-email">Email address</FieldLabel>
            {isEdit ? (
              <Input id="staff-email" type="email" value={account.email} disabled readOnly />
            ) : (
              <Input
                id="staff-email"
                type="email"
                autoComplete="off"
                aria-invalid={Boolean(errors.email)}
                {...form.register('email')}
              />
            )}
            <FieldDescription>
              {isEdit
                ? 'Email cannot be changed after the account is created.'
                : 'Used to log in; must be globally unique.'}
            </FieldDescription>
            {!isEdit && <FieldError>{errors.email?.message}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.phone)}>
            <FieldLabel htmlFor="staff-phone">Phone number</FieldLabel>
            <Controller
              name="phone"
              control={form.control}
              render={({ field }) => (
                <PhoneInput
                  id="staff-phone"
                  autoComplete="off"
                  aria-invalid={Boolean(errors.phone)}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
            <FieldDescription>Optional. Indian mobile number.</FieldDescription>
            <FieldError>{errors.phone?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.roleId)}>
            <FieldLabel
              htmlFor="staff-role"
              help={{
                topic: 'Role',
                text: 'The role determines which screens and actions this staff member can access.',
              }}
            >
              Role
            </FieldLabel>
            {isSelf ? (
              <>
                <Input
                  id="staff-role"
                  value={formatRoleLabel(account.role.name)}
                  readOnly
                  aria-readonly="true"
                />
                <FieldDescription>You can&apos;t change your own role.</FieldDescription>
              </>
            ) : (
              <>
                <TomSelect
                  id="staff-role"
                  className="w-full"
                  disabled={roles.isPending}
                  aria-invalid={Boolean(errors.roleId)}
                  {...form.register('roleId')}
                >
                  <TomSelectOption value="" disabled>
                    {roles.isPending ? 'Loading roles…' : 'Select a role'}
                  </TomSelectOption>
                  {roleOptions.map((role) => (
                    <TomSelectOption key={role.id} value={role.id}>
                      {formatRoleLabel(role.name)}
                    </TomSelectOption>
                  ))}
                </TomSelect>
                {roles.isError && (
                  <FieldDescription>Unable to load roles. Close and try again.</FieldDescription>
                )}
              </>
            )}
            <FieldError>{errors.roleId?.message}</FieldError>
          </Field>
        </FieldGroup>
      </form>

      <SheetFooter>
        <Button type="submit" form={FORM_ID} disabled={isSaving || (isEdit && !isDirty)}>
          {isSaving ? 'Saving…' : isEdit ? 'Save changes' : 'Create account'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </SheetFooter>
    </>
  );
}
