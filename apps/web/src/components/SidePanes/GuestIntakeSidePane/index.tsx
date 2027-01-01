'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  API_ERROR_CODES,
  type CreateWalkInRequest,
  errorResponseSchema,
  MAX_PARTY_SIZE,
  openQrVisitErrorSchema,
  type PhoneOverride,
  type Reservation,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { formatPhone, MAX_PAGE_SIZE, normalizePhone } from '@rms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Info, Link2, QrCode, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';

import PhoneOtpVerification from '@/components/PhoneOtpVerification';
import TablePicker from '@/components/TablePicker';
import {
  type PickerTable,
  seatSummary,
  selectedTableIds,
  selectionLabel,
  slotAvailability,
  slotWindow,
  type TableSelection,
  walkInAvailability,
} from '@/components/TablePicker/mapper';
import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import usePermissions from '@/hooks/auth/usePermissions';
import { useManagerApprovalRetry } from '@/hooks/billing/useManagerApprovalRetry';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import usePhoneOtp from '@/hooks/usePhoneOtp';
import { getApiErrorBody, getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { tableOrderHref } from '@/lib/table-order';
import { showUndoToast } from '@/lib/undo-toast';
import { isApprovalError } from '@/services/api/requests/bills';
import { GUEST_PHONE_OTP_PATH, phoneOtpApi } from '@/services/api/requests/phone-otp';
import {
  cancelReservationRequest,
  refreshReservationQueries,
  useCreateReservation,
  useCreateWalkIn,
  useGuestLookup,
  useReservations,
} from '@/services/api/requests/reservations';
import { useAssignableTables } from '@/services/api/requests/tables';
import { useHideSidePane } from '@/store/hooks/sidepane';

import {
  guestIntakeDefaults,
  guestIntakeFormSchema,
  type GuestIntakeValues,
  type IntakeMode,
  intakeModeSettings,
  type IntakeTable,
  localDateTimeNow,
  reservationDate,
  toGuestIntakeRequest,
} from './mapper';

const FORM_ID = 'guest-intake-form';
const NO_TABLES: PickerTable[] = [];
export type GuestIntakeSidePaneProps = {
  initialMode: IntakeMode;
  /** Preselects one table (e.g. "Create walk-in" on a floor tile). */
  table?: IntakeTable;
  /** Preselects a merged group, primary first (floor board "Merge & seat"). */
  tables?: IntakeTable[];
  onCancel?: () => void;
  /** Renders inline (the Reservations page's side panel) instead of inside the app's Sheet. */
  embedded?: boolean;
  /** Starts the form with a known guest, e.g. "Rebook this guest". */
  prefill?: Pick<GuestIntakeValues, 'guestName' | 'phoneNumber' | 'partySize'>;
  /** Embedded only: called with the new reservation instead of closing the Sheet. */
  onCreated?: (reservation: Reservation) => void;
};

export default function GuestIntakeSidePane({
  initialMode,
  table,
  tables: presetTables,
  onCancel,
  embedded = false,
  prefill,
  onCreated,
}: GuestIntakeSidePaneProps): ReactElement {
  const router = useRouter();
  const { can } = usePermissions();
  const canPickTables = can(Permission.FLOOR_READ);
  const preset = useMemo(() => presetTables ?? (table ? [table] : []), [presetTables, table]);
  const [combine, setCombine] = useState(preset.length > 1);
  const {
    mutateAsync: createWalkIn,
    isPending: seating,
    isSuccess: seated,
    data: walkIn,
  } = useCreateWalkIn();
  const {
    mutateAsync: createReservation,
    isPending: booking,
    isSuccess: booked,
    data: reservation,
  } = useCreateReservation();
  const hideSidePane = useHideSidePane();
  const queryClient = useQueryClient();
  const existingGuestRef = useRef<{ guestName: string } | null>(null);
  const visitPromptRef = useRef<HTMLDivElement>(null);
  const tablePickerRef = useRef<HTMLDivElement>(null);
  // Set when guests at the chosen table are already ordering by QR and no party is recorded yet.
  const [openVisitWalkIn, setOpenVisitWalkIn] = useState<{
    input: (CreateWalkInRequest & Required<Pick<CreateWalkInRequest, 'attachToOpenOrder'>>) | null;
    message: string;
  } | null>(null);
  const form = useForm<GuestIntakeValues>({
    resolver: (values, context, options) =>
      zodResolver(guestIntakeFormSchema)(
        { ...values, guestName: existingGuestRef.current?.guestName ?? values.guestName },
        context,
        options,
      ),
    defaultValues: { ...guestIntakeDefaults(initialMode, preset), ...prefill },
  });
  const mode = useWatch({ control: form.control, name: 'mode' });
  const phone = useWatch({ control: form.control, name: 'phoneNumber' });
  const partySize = useWatch({ control: form.control, name: 'partySize' });
  const typedName = useWatch({ control: form.control, name: 'guestName' });
  const debouncedPhone = useDebouncedValue(phone.trim(), 700);
  // Guests are stored in E.164: look up only complete, valid numbers.
  const lookup = useGuestLookup(normalizePhone(debouncedPhone) ?? '');
  const existingGuest = phone.trim() === debouncedPhone ? (lookup.data ?? null) : null;
  const otpApi = useMemo(() => phoneOtpApi(GUEST_PHONE_OTP_PATH), []);
  const otp = usePhoneOtp(phone, otpApi);
  const { run: runWithApproval, dialog: approvalDialog } = useManagerApprovalRetry();
  // REST-179: every guest confirms their number with an SMS code, even one verified before.
  const settled = phone.trim() === debouncedPhone && !lookup.isFetching;
  const needsOtp = otp.phone !== null && settled;
  const offerNoCode = !otp.token && (otp.step === 'sent' || otp.error !== null);
  const tableId = useWatch({ control: form.control, name: 'tableId' });
  const secondaryTableIds = useWatch({ control: form.control, name: 'secondaryTableIds' });
  const reservationAt = useWatch({ control: form.control, name: 'reservationAt' });
  const tables = useAssignableTables(canPickTables);
  const tableRows = tables.data ?? NO_TABLES;
  const tableSummaries = tables.data ?? preset;
  const slot = mode === 'RESERVATION' ? reservationDate(reservationAt) : null;
  const slotRange = slot ? slotWindow(slot) : null;
  // Bookings around the chosen slot, so overlapping tables are greyed out with who and when.
  const slotBookings = useReservations(
    { page: 1, pageSize: MAX_PAGE_SIZE, sortDirection: 'asc', ...slotRange },
    canPickTables && can(Permission.RESERVATION_READ) && slotRange !== null,
  );
  const selection: TableSelection = { tableId, secondaryTableIds };
  const selectedIds = selectedTableIds(selection);
  const party = Number(partySize) || 1;
  const seats = seatSummary(selectedIds, tableSummaries, party);
  const coversParty = selectedIds.length === 0 || seats.fits;
  const combined = selectedIds.length > 1;
  const busy = seating || booking;
  const settings = intakeModeSettings(mode);
  const availabilityOf = (candidate: PickerTable): { selectable: boolean; note: string } =>
    mode === 'WALK_IN'
      ? walkInAvailability(candidate)
      : slot
        ? slotAvailability(candidate, slotBookings.data?.data ?? [], slot)
        : { selectable: true, note: 'Available' };
  const fittingTables = tableRows.filter(
    (candidate) => candidate.capacity >= party && availabilityOf(candidate).selectable,
  ).length;
  const slotText = slot
    ? ` at ${slot.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`
    : '';
  const fitHint =
    fittingTables > 0
      ? `${fittingTables} ${fittingTables === 1 ? 'table fits' : 'tables fit'} a party of ${party}${slotText}.${mode === 'RESERVATION' ? ' You can assign one later.' : ''}`
      : `No single table fits a party of ${party}${slotText}. Combine tables to seat them.`;
  const { errors } = form.formState;
  const { clearErrors } = form;
  useEffect(() => {
    existingGuestRef.current = existingGuest;
  }, [existingGuest]);
  useEffect(() => {
    clearErrors(['tableId', 'reservationAt']);
  }, [mode, clearErrors]);
  // Submit sets a manual "verify the phone" error; drop it once the phone is verified.
  useEffect(() => {
    if (otp.token) clearErrors('phoneNumber');
  }, [otp.token, clearErrors]);
  const setSelection = (next: TableSelection): void => {
    setOpenVisitWalkIn(null);
    form.setValue('tableId', next.tableId, { shouldDirty: true });
    form.setValue('secondaryTableIds', next.secondaryTableIds, { shouldDirty: true });
    clearErrors('tableId');
  };
  useEffect(() => {
    if (openVisitWalkIn) visitPromptRef.current?.focus();
  }, [openVisitWalkIn]);
  useEffect(() => {
    const created = seated ? walkIn : booked ? reservation : undefined;
    if (!created) return;
    // Undo cancels what was just created, which also frees any table it took.
    showUndoToast(
      seated
        ? `${created.guest.guestName} is seated.`
        : `Reservation booked for ${created.guest.guestName}.`,
      {
        undo: async () => {
          await cancelReservationRequest(created.id, { reason: 'Created by mistake' });
          await refreshReservationQueries(queryClient);
        },
        undoneMessage: seated ? 'Walk-in removed.' : 'Reservation removed.',
        undoFailedMessage: 'Unable to undo. Cancel it from the reservation instead.',
      },
    );
    if (embedded) onCreated?.(created);
    else hideSidePane();
    if (seated && preset.length > 0 && created.tableId) {
      router.push(tableOrderHref(created.tableId, { reservationId: created.id, start: true }));
    }
    // Fire once per created reservation; the callbacks are not part of that identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seated, walkIn, booked, reservation]);

  const partySizeField = form.register('partySize', {
    setValueAs: (value: string) => (value === '' ? value : Number(value)),
  });
  function showOpenVisit(input: CreateWalkInRequest, error: unknown): void {
    const body = getApiErrorBody(error, errorResponseSchema);
    if (body?.code !== API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT) {
      setOpenVisitWalkIn(null);
      return;
    }
    const conflict = getApiErrorBody(error, openQrVisitErrorSchema);
    setOpenVisitWalkIn({
      input: conflict ? { ...input, attachToOpenOrder: conflict.openVisit } : null,
      message: Array.isArray(body.message) ? body.message.join(' ') : body.message,
    });
  }
  const submit = form.handleSubmit(async (values) => {
    if (openVisitWalkIn || !coversParty) return;
    if (!otp.token) {
      form.setError('phoneNumber', {
        message: settled
          ? "Verify the guest's phone with the code we text them."
          : 'Checking for an existing guest… try again in a moment.',
      });
      return;
    }
    let request: ReturnType<typeof toGuestIntakeRequest> | undefined;
    try {
      request = toGuestIntakeRequest(values, {
        phoneVerificationToken: otp.token,
      });
      if (request.mode === 'WALK_IN') await createWalkIn(request.input);
      else await createReservation(request.input);
    } catch (error) {
      if (request?.mode === 'WALK_IN') showOpenVisit(request.input, error);
      /* Request hooks report other API failures; keep the form and its draft open. */
    }
  });
  /** The guest can't get a code: the user's own permission, or a manager's PIN, lets them in. */
  const continueWithoutCode = form.handleSubmit(async (values) => {
    if (openVisitWalkIn || !coversParty) return;
    await runWithApproval({
      title: 'Continue without a code',
      summary: `${values.guestName} · ${formatPhone(values.phoneNumber)} will be saved as not verified`,
      send: async (approval) => {
        const phoneOverride: PhoneOverride = approval ? { approval } : {};
        const request = toGuestIntakeRequest(values, { phoneOverride });
        if (request.mode === 'RESERVATION') {
          await createReservation(request.input);
          return;
        }
        try {
          await createWalkIn(request.input);
        } catch (error) {
          // Not a failure: ask "same party?" next. The input keeps the approval for the attach.
          if (getApiErrorCode(error) !== API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT) throw error;
          showOpenVisit(request.input, error);
        }
      },
      onDone: () => undefined,
    });
  });
  const attachToOpenVisit = async (): Promise<void> => {
    const input = openVisitWalkIn?.input;
    if (!input) return;
    try {
      await createWalkIn(input);
      setOpenVisitWalkIn(null);
    } catch (error) {
      // No approval dialog is open here, and the request hook leaves approval errors to it.
      if (isApprovalError(error)) toast.error(getApiErrorMessage(error, 'Unable to approve this.'));
      showOpenVisit(input, error);
    }
  };

  return (
    <>
      {embedded ? (
        <div className="flex items-start justify-between gap-3 p-4">
          <div className="flex flex-col gap-1.5">
            <h2 className="text-lg font-semibold">{settings.title}</h2>
            <p className="text-sm text-muted-foreground">{settings.description}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close form"
            disabled={busy}
            onClick={onCancel}
          >
            <X aria-hidden />
          </Button>
        </div>
      ) : (
        <SheetHeader>
          <SheetTitle>Walk-in / Reservation</SheetTitle>
          <SheetDescription>{settings.description}</SheetDescription>
        </SheetHeader>
      )}
      <form
        id={FORM_ID}
        noValidate
        onChange={() => {
          if (openVisitWalkIn) setOpenVisitWalkIn(null);
        }}
        onSubmit={submit}
        className="flex-1 overflow-y-auto px-4 pb-4"
      >
        <FieldGroup className="gap-5">
          <fieldset className={embedded ? 'hidden' : 'min-w-0'} disabled={busy}>
            <legend className="mb-2 text-sm font-medium">
              Visit type{' '}
              <ContextualHelp topic="Visit type" besideLabel>
                Choose whether this guest is walking in now or booking a table for later.
              </ContextualHelp>
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: 'WALK_IN', label: 'Walk-in' },
                  { value: 'RESERVATION', label: 'Reservation' },
                ] as const
              ).map((option) => (
                <label
                  key={option.value}
                  className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-muted"
                >
                  <input type="radio" value={option.value} {...form.register('mode')} />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
          {canPickTables ? (
            <Field ref={tablePickerRef} tabIndex={-1} data-invalid={Boolean(errors.tableId)}>
              <FieldLabel>Table{mode === 'RESERVATION' && ' (optional)'}</FieldLabel>
              {tables.isPending ? (
                <p className="text-sm text-muted-foreground">Loading tables…</p>
              ) : (
                <>
                  <p className="flex gap-2 rounded-md bg-accent px-3 py-2 text-sm text-accent-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {mode === 'RESERVATION' && !slot
                      ? 'Choose a date and time to see which tables fit.'
                      : fitHint}
                  </p>
                  <TablePicker
                    tables={tableRows}
                    value={selection}
                    onChange={setSelection}
                    combine={combine}
                    onCombineChange={setCombine}
                    partySize={party}
                    disabled={busy}
                    availability={availabilityOf}
                    placeholder={
                      mode === 'RESERVATION' && !slot
                        ? 'Choose a date and time to see which tables are free.'
                        : undefined
                    }
                    error={errors.tableId?.message}
                  />
                </>
              )}
            </Field>
          ) : (
            preset.length > 0 && (
              <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                Table {preset.map((t) => t.tableNumber).join(' + ')} ·{' '}
                {preset.reduce((sum, t) => sum + t.capacity, 0)} seats
              </div>
            )
          )}
          <Field data-invalid={Boolean(errors.phoneNumber)}>
            <FieldLabel htmlFor="guest-intake-phone">Phone number</FieldLabel>
            <PhoneInput
              id="guest-intake-phone"
              inputClassName="min-h-11 text-base"
              countryClassName="min-h-11"
              autoComplete="tel"
              disabled={busy}
              value={phone}
              onChange={(value) => {
                form.setValue('phoneNumber', value, { shouldDirty: true });
                form.clearErrors('phoneNumber');
              }}
              aria-invalid={Boolean(errors.phoneNumber)}
            />
            <FieldDescription>
              {existingGuest
                ? `Existing guest found: ${existingGuest.guestName}. Their saved name will be used.`
                : lookup.isFetching
                  ? 'Checking for an existing guest…'
                  : 'Existing guests are matched by phone number.'}
            </FieldDescription>
            {needsOtp && (
              <PhoneOtpVerification
                otp={otp}
                idPrefix="guest-intake-phone"
                disabled={busy}
                size="touch"
                sendLabel="Send SMS code"
                hint="Ask the guest to read the code out to you."
              />
            )}
            {needsOtp && offerNoCode && (
              <Button
                type="button"
                variant="link"
                className="h-auto min-h-11 justify-start p-0 text-sm"
                disabled={busy || !coversParty || openVisitWalkIn !== null}
                onClick={() => void continueWithoutCode()}
              >
                Guest can&apos;t get the code?
              </Button>
            )}
            <FieldError>{errors.phoneNumber?.message}</FieldError>
          </Field>
          <Field data-invalid={Boolean(errors.guestName)}>
            <FieldLabel htmlFor="guest-intake-name">Guest name</FieldLabel>
            {existingGuest ? (
              <Input
                key="existing-guest-name"
                id="guest-intake-name"
                className="min-h-11 text-base"
                value={existingGuest.guestName}
                readOnly
                aria-readonly
              />
            ) : (
              <Input
                key="typed-guest-name"
                id="guest-intake-name"
                className="min-h-11 text-base"
                autoComplete="name"
                disabled={busy}
                {...form.register('guestName')}
                aria-invalid={Boolean(errors.guestName)}
              />
            )}
            {existingGuest &&
              Boolean(typedName.trim()) &&
              typedName.trim() !== existingGuest.guestName && (
                <FieldDescription>
                  Your typed name is retained. Change the phone number to use it for a different
                  guest.
                </FieldDescription>
              )}
            <FieldError>{errors.guestName?.message}</FieldError>
          </Field>
          <Field data-invalid={Boolean(errors.partySize)}>
            <FieldLabel htmlFor="guest-intake-party">Party size</FieldLabel>
            <Input
              id="guest-intake-party"
              className="min-h-11 text-base"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={String(MAX_PARTY_SIZE).length}
              disabled={busy}
              {...partySizeField}
              aria-invalid={Boolean(errors.partySize)}
              onChange={(event) => {
                event.target.value = event.target.value.replace(/\D/g, '');
                void partySizeField.onChange(event);
              }}
            />
            <FieldError>{errors.partySize?.message}</FieldError>
          </Field>
          {mode === 'RESERVATION' && (
            <Field data-invalid={Boolean(errors.reservationAt)}>
              <FieldLabel htmlFor="guest-intake-at">Date and time</FieldLabel>
              <Input
                id="guest-intake-at"
                className="min-h-11 text-base"
                type="datetime-local"
                min={localDateTimeNow()}
                disabled={busy}
                {...form.register('reservationAt')}
                aria-invalid={Boolean(errors.reservationAt)}
              />
              <FieldError>{errors.reservationAt?.message}</FieldError>
            </Field>
          )}
          <Field data-invalid={Boolean(errors.notes)}>
            <FieldLabel htmlFor="guest-intake-notes">Notes</FieldLabel>
            <Textarea
              id="guest-intake-notes"
              rows={2}
              maxLength={255}
              disabled={busy}
              {...form.register('notes')}
              aria-invalid={Boolean(errors.notes)}
            />
            <FieldDescription>Optional, up to 255 characters.</FieldDescription>
            <FieldError>{errors.notes?.message}</FieldError>
          </Field>
        </FieldGroup>
      </form>
      <SheetFooter className={openVisitWalkIn ? 'border-t' : undefined}>
        {openVisitWalkIn ? (
          <>
            <div
              ref={visitPromptRef}
              role="group"
              tabIndex={-1}
              aria-labelledby="walk-in-visit-title"
              aria-describedby="walk-in-visit-description"
              className="mb-1 flex items-start gap-3 rounded-lg bg-muted/60 p-3"
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
                <QrCode className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                <p id="walk-in-visit-title" className="font-semibold">
                  {openVisitWalkIn.input ? 'Is this the same party?' : 'QR visit in progress'}
                </p>
                <p id="walk-in-visit-description" className="text-sm text-muted-foreground">
                  {openVisitWalkIn.message}
                </p>
              </div>
            </div>
            {openVisitWalkIn.input && (
              <Button
                type="button"
                className="min-h-11 w-full whitespace-normal"
                disabled={busy}
                onClick={() => void attachToOpenVisit()}
              >
                {seating ? 'Attaching…' : 'Yes, attach to QR visit'}
              </Button>
            )}
            <Button
              type="button"
              className="min-h-11 w-full whitespace-normal"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setOpenVisitWalkIn(null);
                if (openVisitWalkIn.input) {
                  toast.info('Choose another table for this party.');
                  tablePickerRef.current?.focus();
                }
              }}
            >
              {openVisitWalkIn.input ? 'No, different party' : 'Back to form'}
            </Button>
          </>
        ) : (
          <>
            {!coversParty && (
              <p className="text-center text-xs text-muted-foreground">
                Seat button unlocks once selected seats cover the party.
              </p>
            )}
            <Button
              type="submit"
              className="min-h-11 gap-1.5"
              form={FORM_ID}
              disabled={busy || !coversParty}
            >
              {combined && <Link2 className="size-4" aria-hidden />}
              {busy
                ? settings.pending
                : combined && mode === 'WALK_IN'
                  ? 'Merge & seat guests'
                  : combined
                    ? `Book ${selectionLabel(selectedIds, tableSummaries)}`
                    : settings.submit}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              variant="outline"
              disabled={busy}
              onClick={onCancel}
            >
              Cancel
            </Button>
          </>
        )}
      </SheetFooter>
      {approvalDialog}
    </>
  );
}
