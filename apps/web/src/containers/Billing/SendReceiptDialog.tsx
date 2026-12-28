'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type BillReceiptRecipient,
  type SendBillReceiptRequest,
  sendBillReceiptRequestSchema,
} from '@rms/api-contract';
import type { ReactElement } from 'react';
import { Controller, type Resolver, useForm, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { SegmentedControl, segmentedPanelId } from '@/components/ui/segmented-control';
import { useSendBillReceipt } from '@/services/api/requests/bills';
import { useReceiptRecipient } from '@/services/api/requests/whatsapp';

type Channel = SendBillReceiptRequest['channel'];
type FormValues = { channel: Channel; email: string; saveToGuest: boolean; phone: string };

const validate = zodResolver(sendBillReceiptRequestSchema);
/** Validates only the active channel's fields: the request schema is strict per channel. */
const resolver: Resolver<FormValues, unknown, SendBillReceiptRequest> = (
  values,
  context,
  options,
) =>
  validate(
    values.channel === 'EMAIL'
      ? { channel: 'EMAIL', email: values.email, saveToGuest: values.saveToGuest }
      : { channel: 'WHATSAPP', phone: values.phone },
    context,
    options as never,
  ) as ReturnType<Resolver<FormValues, unknown, SendBillReceiptRequest>>;

const CHANNELS = [
  { value: 'EMAIL', label: 'Email' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
] as const;

/**
 * Emails or re-WhatsApps a paid bill's receipt PDF to a guest (REST-134). The email is pre-filled
 * from the linked guest's profile and can be saved back to it.
 */
export default function SendReceiptDialog({
  billId,
  billNumber,
  printCount,
  onClose,
}: {
  billId: string;
  billNumber: string;
  printCount: number;
  onClose: () => void;
}): ReactElement {
  const recipient = useReceiptRecipient(billId, true);
  const { mutateAsync: send, isPending } = useSendBillReceipt();

  return (
    <Dialog open onOpenChange={(open) => !open && !isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send receipt {billNumber}</DialogTitle>
          <DialogDescription>Email the receipt PDF or send it again on WhatsApp.</DialogDescription>
        </DialogHeader>
        {recipient.isPending && <p role="status">Loading guest details…</p>}
        {recipient.isError && (
          <Button variant="outline" onClick={() => void recipient.refetch()}>
            Retry loading guest details
          </Button>
        )}
        {recipient.data && (
          <SendReceiptForm
            recipient={recipient.data}
            duplicate={printCount >= 1}
            pending={isPending}
            onCancel={onClose}
            onSubmit={async (input) => {
              try {
                await send({ id: billId, input });
                onClose();
              } catch {
                /* The request hook shows the error; the dialog stays open to retry. */
              }
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SendReceiptForm({
  recipient,
  duplicate,
  pending,
  onCancel,
  onSubmit,
}: {
  recipient: BillReceiptRecipient;
  duplicate: boolean;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (input: SendBillReceiptRequest) => Promise<void>;
}): ReactElement {
  const whatsAppReady = recipient.receiptsEnabled && recipient.sendingAvailable;
  const {
    control,
    register,
    setValue,
    handleSubmit,
    formState: { errors: fieldErrors },
  } = useForm<FormValues, unknown, SendBillReceiptRequest>({
    resolver,
    defaultValues: {
      channel: 'EMAIL',
      email: recipient.email ?? '',
      saveToGuest: false,
      phone: recipient.phone ?? '',
    },
  });
  const channel = useWatch({ control, name: 'channel' });
  const idBase = 'send-receipt';

  return (
    <form className="space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
      <SegmentedControl
        idBase={idBase}
        aria-label="Send by"
        options={CHANNELS}
        value={channel}
        onChange={(next) => setValue('channel', next, { shouldValidate: false })}
      />
      <div role="tabpanel" id={segmentedPanelId(idBase, channel)} className="space-y-3">
        {channel === 'EMAIL' ? (
          <>
            <label className="block space-y-1 text-sm">
              <span className="block">Guest email</span>
              <Input
                type="email"
                autoComplete="email"
                disabled={pending}
                aria-invalid={Boolean(fieldErrors.email)}
                {...register('email')}
              />
            </label>
            {fieldErrors.email?.message && (
              <p role="alert" className="text-sm text-destructive">
                {fieldErrors.email.message}
              </p>
            )}
            {recipient.guestId && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" disabled={pending} {...register('saveToGuest')} />
                Save to guest profile
              </label>
            )}
          </>
        ) : whatsAppReady ? (
          <>
            <Controller
              name="phone"
              control={control}
              render={({ field }) => (
                <PhoneInput
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  disabled={pending}
                  aria-label="Guest's WhatsApp number"
                  aria-invalid={Boolean(fieldErrors.phone)}
                />
              )}
            />
            {fieldErrors.phone?.message && (
              <p role="alert" className="text-sm text-destructive">
                {fieldErrors.phone.message}
              </p>
            )}
          </>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {recipient.receiptsEnabled
              ? 'WhatsApp is not available right now.'
              : 'WhatsApp receipts are switched off in Settings → WhatsApp.'}
          </p>
        )}
      </div>
      {duplicate && (
        <p className="text-sm text-muted-foreground">The attached PDF is marked DUPLICATE.</p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || (channel === 'WHATSAPP' && !whatsAppReady)}>
          {pending ? 'Sending…' : 'Send receipt'}
        </Button>
      </DialogFooter>
    </form>
  );
}
