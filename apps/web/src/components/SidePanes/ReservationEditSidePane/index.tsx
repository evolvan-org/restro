'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  API_ERROR_CODES,
  MAX_PARTY_SIZE,
  type PhoneOverride,
  type Reservation,
  type UpdateReservationRequest,
  updateReservationRequestSchema,
} from '@rms/api-contract';
import { formatPhone } from '@rms/shared';
import { type ReactElement, useEffect, useMemo } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';

import PhoneOtpVerification from '@/components/PhoneOtpVerification';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useManagerApprovalRetry } from '@/hooks/billing/useManagerApprovalRetry';
import usePhoneOtp from '@/hooks/usePhoneOtp';
import { getApiErrorCode } from '@/lib/api-error';
import { GUEST_PHONE_OTP_PATH, phoneOtpApi } from '@/services/api/requests/phone-otp';
import { useUpdateReservation } from '@/services/api/requests/reservations';
import { useHideSidePane } from '@/store/hooks/sidepane';

import {
  getReservationEditFormSchema,
  getReservationEditFormSettings,
  isGuestPhoneChange,
  type ReservationEditFormValues,
  toReservationEditFormDefaults,
  toReservationEditRequest,
} from './mapper';

export type ReservationEditSidePaneProps = {
  reservation: Reservation;
  onCancel?: () => void;
};

const FORM_ID = 'reservation-edit-form';

export default function ReservationEditSidePane({
  reservation,
  onCancel,
}: ReservationEditSidePaneProps): ReactElement {
  const { mutateAsync: updateReservation, isPending, isSuccess, data } = useUpdateReservation();
  const hideSidePane = useHideSidePane();
  const form = useForm<ReservationEditFormValues>({
    resolver: zodResolver(getReservationEditFormSchema()),
    defaultValues: toReservationEditFormDefaults(reservation),
  });
  const { reset, clearErrors } = form;
  const { errors } = form.formState;
  const phone = useWatch({ control: form.control, name: 'guest.phoneNumber' });
  const otpApi = useMemo(() => phoneOtpApi(GUEST_PHONE_OTP_PATH), []);
  const otp = usePhoneOtp(phone, otpApi);
  // REST-116: a different number must be confirmed by the guest; an unchanged one never asks.
  const phoneChanged = isGuestPhoneChange(reservation.guest.phoneNumber, phone);
  const offerNoCode = !otp.token && (otp.step === 'sent' || otp.error !== null);
  const { run: runWithApproval, dialog: approvalDialog } = useManagerApprovalRetry();
  const settings = getReservationEditFormSettings();
  const partySizeField = form.register('partySize', {
    setValueAs: (value: string) => (value === '' ? value : Number(value)),
  });

  useEffect(() => {
    reset(toReservationEditFormDefaults(reservation));
  }, [reservation, reset]);

  // Submit sets a manual "verify the new phone" error; drop it once the phone is verified.
  useEffect(() => {
    if (otp.token) clearErrors('guest.phoneNumber');
  }, [otp.token, clearErrors]);

  useEffect(() => {
    if (isSuccess && data) {
      toast.success(`Reservation updated for ${data.guest.guestName}.`);
      hideSidePane();
    }
  }, [isSuccess, data, hideSidePane]);

  /** The request for these values, or null after showing what is wrong on the fields. */
  function buildInput(
    values: ReservationEditFormValues,
    phoneProof: { phoneVerificationToken?: string; phoneOverride?: PhoneOverride },
  ): UpdateReservationRequest | null {
    const parsed = updateReservationRequestSchema.safeParse(
      toReservationEditRequest(values, reservation, phoneProof),
    );
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      const [field, guestField] = issue.path;
      if (field === 'reservationAt' || field === 'partySize' || field === 'notes') {
        form.setError(field, { message: issue.message });
      } else if (
        field === 'guest' &&
        (guestField === 'guestName' || guestField === 'phoneNumber')
      ) {
        form.setError(`guest.${guestField}`, { message: issue.message });
      }
    }
    return null;
  }

  const onSubmit = form.handleSubmit(async (values) => {
    if (phoneChanged && !otp.token) {
      form.setError('guest.phoneNumber', {
        message: "Verify the guest's new phone with the code we text them.",
      });
      return;
    }
    const input = buildInput(values, otp.token ? { phoneVerificationToken: otp.token } : {});
    if (!input) return;
    try {
      await updateReservation({ id: reservation.id, input });
    } catch (error) {
      // The mutation hook reports the error through useShowApiError; retain the form for retry.
      if (getApiErrorCode(error) === API_ERROR_CODES.PHONE_VERIFICATION_REQUIRED) otp.reset();
    }
  });

  /** The guest can't get a code: the user's own permission, or a manager's PIN, saves the change. */
  const saveWithoutCode = form.handleSubmit(async (values) => {
    const input = buildInput(values, { phoneOverride: {} });
    if (!input) return;
    await runWithApproval({
      title: 'Continue without a code',
      summary: `${values.guest.guestName} · ${formatPhone(values.guest.phoneNumber)} will be saved as not verified`,
      send: (approval) =>
        updateReservation({
          id: reservation.id,
          input: approval ? { ...input, phoneOverride: { approval } } : input,
        }),
      onDone: () => undefined,
    });
  });

  return (
    <>
      <SheetHeader>
        <SheetTitle>{settings.title}</SheetTitle>
        <SheetDescription>{settings.description}</SheetDescription>
      </SheetHeader>

      <form id={FORM_ID} onSubmit={onSubmit} noValidate className="flex-1 overflow-y-auto px-4">
        <FieldGroup>
          <Field data-invalid={Boolean(errors.guest?.guestName)}>
            <FieldLabel htmlFor="reservation-edit-name">{settings.labels.guestName}</FieldLabel>
            <Input
              id="reservation-edit-name"
              autoComplete="name"
              maxLength={255}
              disabled={isPending}
              aria-invalid={Boolean(errors.guest?.guestName)}
              {...form.register('guest.guestName')}
            />
            <FieldDescription>{settings.hints.guest}</FieldDescription>
            <FieldError>{errors.guest?.guestName?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.guest?.phoneNumber)}>
            <FieldLabel htmlFor="reservation-edit-phone">{settings.labels.phoneNumber}</FieldLabel>
            <PhoneInput
              id="reservation-edit-phone"
              autoComplete="tel"
              maxLength={30}
              disabled={isPending}
              aria-invalid={Boolean(errors.guest?.phoneNumber)}
              value={phone}
              onChange={(value) => {
                form.setValue('guest.phoneNumber', value, { shouldDirty: true });
                form.clearErrors('guest.phoneNumber');
              }}
            />
            {phoneChanged && (
              <PhoneOtpVerification
                otp={otp}
                idPrefix="reservation-edit-phone"
                disabled={isPending}
                sendLabel="Send SMS code"
                hint="Ask the guest to read the code out to you."
              />
            )}
            {phoneChanged && offerNoCode && (
              <Button
                type="button"
                variant="link"
                className="h-auto justify-start p-0 text-sm"
                disabled={isPending}
                onClick={() => void saveWithoutCode()}
              >
                Guest can&apos;t get the code?
              </Button>
            )}
            <FieldError>{errors.guest?.phoneNumber?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.partySize)}>
            <FieldLabel htmlFor="reservation-edit-party-size">
              {settings.labels.partySize}
            </FieldLabel>
            <Input
              id="reservation-edit-party-size"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={String(MAX_PARTY_SIZE).length}
              disabled={isPending}
              aria-invalid={Boolean(errors.partySize)}
              {...partySizeField}
              onChange={(event) => {
                event.target.value = event.target.value.replace(/\D/g, '');
                void partySizeField.onChange(event);
              }}
            />
            <FieldError>{errors.partySize?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.reservationAt)}>
            <FieldLabel
              htmlFor="reservation-edit-at"
              help={{
                topic: 'Reservation time',
                text: 'The booked time is used to track when guests are expected and when the grace period ends.',
              }}
            >
              {settings.labels.reservationAt}
            </FieldLabel>
            <Input
              id="reservation-edit-at"
              type="datetime-local"
              disabled={isPending || reservation.status === 'SEATED'}
              aria-invalid={Boolean(errors.reservationAt)}
              {...form.register('reservationAt')}
            />
            <FieldDescription>
              {reservation.status === 'SEATED'
                ? 'Reservation time is locked after the guest is seated.'
                : settings.hints.reservationAt}
            </FieldDescription>
            <FieldError>{errors.reservationAt?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.notes)}>
            <FieldLabel htmlFor="reservation-edit-notes">{settings.labels.notes}</FieldLabel>
            <Textarea
              id="reservation-edit-notes"
              rows={3}
              maxLength={255}
              disabled={isPending}
              aria-invalid={Boolean(errors.notes)}
              {...form.register('notes')}
            />
            <FieldDescription>{settings.hints.notes}</FieldDescription>
            <FieldError>{errors.notes?.message}</FieldError>
          </Field>
        </FieldGroup>
      </form>

      <SheetFooter>
        <Button type="submit" form={FORM_ID} disabled={isPending}>
          {isPending ? settings.labels.pending : settings.labels.submit}
        </Button>
        <Button type="button" variant="outline" disabled={isPending} onClick={onCancel}>
          {settings.labels.cancel}
        </Button>
      </SheetFooter>
      {approvalDialog}
    </>
  );
}
