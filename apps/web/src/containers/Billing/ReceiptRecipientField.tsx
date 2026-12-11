'use client';

import { MessageCircle } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { type Control, Controller, type UseFormSetValue, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { PhoneInput } from '@/components/ui/phone-input';
import { useReceiptRecipient } from '@/services/api/requests/whatsapp';

import type { PaymentFormValues } from './mappers';

/** `+919876543210` → `+91 98••• ••210`: enough for the cashier to confirm with the guest. */
function maskPhone(phone: string): string {
  const match = /^\+91(\d{10})$/.exec(phone);
  if (!match?.[1]) return phone;
  const digits = match[1];
  return `+91 ${digits.slice(0, 2)}••• ••${digits.slice(7)}`;
}

/**
 * The WhatsApp receipt part of the payment form. The receipt goes out automatically when the
 * bill is paid: to the guest's number on file (with Change / Don't send), or, when none is known,
 * to the number typed here. Hidden when the restaurant has receipts switched off.
 */
export default function ReceiptRecipientField({
  billId,
  control,
  setValue,
  disabled,
  error,
}: {
  billId: string;
  control: Control<PaymentFormValues>;
  setValue: UseFormSetValue<PaymentFormValues>;
  disabled: boolean;
  error?: string;
}): ReactElement | null {
  const recipient = useReceiptRecipient(billId, true);
  const send = useWatch({ control, name: 'waSendReceipt' }) !== false;
  const [changing, setChanging] = useState(false);

  const data = recipient.data;
  if (!data?.receiptsEnabled || !data.sendingAvailable) return null;

  const known = data.phone;
  const showInput = send && (!known || changing);

  const phoneField = (
    <Controller
      name="waPhone"
      control={control}
      render={({ field }) => (
        <PhoneInput
          value={field.value ?? ''}
          onChange={field.onChange}
          onBlur={field.onBlur}
          disabled={disabled}
          aria-label="Guest's WhatsApp number for the receipt"
          aria-invalid={Boolean(error)}
          aria-describedby="bill-receipt-phone-error"
        />
      )}
    />
  );

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-start gap-2">
        <MessageCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 text-sm">
          {!send ? (
            <p className="text-muted-foreground">No WhatsApp receipt for this payment.</p>
          ) : known && !changing ? (
            <p>
              Receipt will go to WhatsApp{' '}
              <span className="font-medium tabular-nums">{maskPhone(known)}</span>
              {data.guestName && <span className="text-muted-foreground"> ({data.guestName})</span>}
            </p>
          ) : (
            <p>
              Guest&apos;s WhatsApp number for the receipt
              {!known && (
                <span className="block text-xs text-muted-foreground">
                  Optional. Leave blank to skip the receipt.
                </span>
              )}
            </p>
          )}
        </div>
      </div>

      {showInput && phoneField}
      <FieldError id="bill-receipt-phone-error">{error}</FieldError>

      <div className="flex flex-wrap gap-1">
        {send && known && !changing && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => setChanging(true)}
          >
            Change number
          </Button>
        )}
        {send && known && changing && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setChanging(false);
              setValue('waPhone', '', { shouldValidate: true });
            }}
          >
            Use {maskPhone(known)}
          </Button>
        )}
        {send && (known || changing) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setChanging(false);
              setValue('waPhone', '', { shouldValidate: true });
              setValue('waSendReceipt', false);
            }}
          >
            Don&apos;t send
          </Button>
        )}
        {!send && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => setValue('waSendReceipt', true)}
          >
            Send receipt
          </Button>
        )}
      </div>
    </div>
  );
}
