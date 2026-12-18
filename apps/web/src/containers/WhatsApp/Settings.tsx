'use client';

import { Permission } from '@rms/permissions';
import { AlertCircle, FileText, Loader2, MessageCircle, RefreshCw, X } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { PhoneInput } from '@/components/ui/phone-input';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useSendTestWhatsApp,
  useUpdateWhatsAppSettings,
  useWhatsAppSettings,
} from '@/services/api/requests/whatsapp';

// ---------------------------------------------------------------------------
// Switch
// ---------------------------------------------------------------------------
function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative h-[26px] w-11 shrink-0 rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
      style={{ background: checked ? 'var(--primary)' : 'var(--border)' }}
    >
      <span
        className="absolute top-[3px] size-5 rounded-full transition-all"
        style={{
          left: checked ? 21 : 3,
          background: checked ? 'var(--primary-foreground)' : '#fff',
        }}
      />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Test message
// ---------------------------------------------------------------------------
function TestMessage(): ReactElement {
  const [testPhone, setTestPhone] = useState('');
  const [open, setOpen] = useState(false);
  const sendTest = useSendTestWhatsApp();

  const handleTest = () => {
    if (!testPhone.match(/^\+91[6-9]\d{9}$/)) {
      toast.error('Enter a 10-digit mobile number starting with 6, 7, 8 or 9.');
      return;
    }
    sendTest.mutate(
      { toPhone: testPhone },
      {
        onSuccess: (result) =>
          result.pdfAttached
            ? toast.success('Test receipt with the PDF sent. Check WhatsApp on that phone.')
            : toast.success('Test receipt sent without the PDF', {
                description:
                  'The PDF receipt template (restro_bill_receipt) isn’t approved on WhatsApp yet, so the text receipt went instead.',
              }),
      },
    );
  };

  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <MessageCircle className="size-4" />
        Send test receipt
      </Button>
    );
  }
  return (
    <div className="flex gap-2 items-start">
      <div className="flex-1">
        <PhoneInput
          value={testPhone}
          onChange={setTestPhone}
          aria-label="Phone number for the test receipt"
        />
      </div>
      <Button size="sm" onClick={handleTest} disabled={sendTest.isPending}>
        {sendTest.isPending && <Loader2 className="size-3 animate-spin" />}
        Send
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        <X className="size-4" aria-label="Cancel" />
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main settings component
// ---------------------------------------------------------------------------
export default function WhatsAppSettings(): ReactElement {
  const { can } = usePermissions();
  const canEdit = can(Permission.RESTAURANT_WRITE);
  const settings = useWhatsAppSettings(true);
  const updateSettings = useUpdateWhatsAppSettings();

  const handleToggleReceipts = (enabled: boolean) => {
    updateSettings.mutate(
      { guestReceiptsEnabled: enabled },
      { onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update settings')) },
    );
  };

  const handleToggleDayClosing = (enabled: boolean) => {
    updateSettings.mutate(
      { dayClosingSummaryEnabled: enabled },
      { onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update settings')) },
    );
  };

  if (settings.isError) {
    return (
      <div className="space-y-6 max-w-2xl">
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-5 flex items-start gap-3">
          <AlertCircle className="size-5 text-destructive shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-sm">Couldn&apos;t load WhatsApp settings</p>
            <p className="text-sm text-muted-foreground">
              Receipts are not affected. Guests still get them if they were switched on.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => void settings.refetch()}
            >
              <RefreshCw className="size-3" /> Try again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (settings.isPending || !settings.data) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground py-8">
        <Loader2 className="size-4 animate-spin" />
        <span className="text-sm">Loading WhatsApp settings…</span>
      </div>
    );
  }

  const data = settings.data;

  return (
    <div className="space-y-6 max-w-2xl">
      {!canEdit && (
        <div className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          You can view WhatsApp settings. Ask an owner or manager to change them.
        </div>
      )}

      {!data.sendingAvailable && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-4 flex items-start gap-3"
        >
          <AlertCircle className="size-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-sm text-amber-900 dark:text-amber-200">
              WhatsApp isn&apos;t set up on this server yet
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
              Receipts won&apos;t be sent until Restro&apos;s WhatsApp number is configured. Contact
              Restro support.
            </p>
          </div>
        </div>
      )}

      {/* Master toggle */}
      <div className="rounded-lg border bg-card p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-medium text-sm">Guest receipts on WhatsApp</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              When a bill is paid, the guest gets the itemized receipt as a PDF on WhatsApp,
              automatically at the number from their reservation, walk-in or QR order. If no number
              is known, the payment screen asks for one. Turn off to stop all guest WhatsApp
              messages.
            </p>
          </div>
          <Switch
            checked={data.guestReceiptsEnabled}
            onChange={handleToggleReceipts}
            label="Guest receipts on WhatsApp"
            disabled={!canEdit || updateSettings.isPending}
          />
        </div>
      </div>

      {/* Day closing summary */}
      <div className="rounded-lg border bg-card p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-medium text-sm">Send the Day Closing summary on WhatsApp</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Goes to owners and managers who verified and opted in on WhatsApp.
            </p>
          </div>
          <Switch
            checked={data.dayClosingSummaryEnabled}
            onChange={handleToggleDayClosing}
            label="Day Closing summary on WhatsApp"
            disabled={!canEdit || updateSettings.isPending}
          />
        </div>
      </div>

      {/* Who sends it */}
      <div className="rounded-lg border bg-card p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="size-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            <MessageCircle className="size-4 text-primary" />
          </div>
          <div>
            <p className="font-medium text-sm">Sent from Restro&apos;s WhatsApp number</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              No setup needed. Your restaurant&apos;s name is at the top of every receipt, so guests
              know who it&apos;s from.
            </p>
          </div>
        </div>

        <div className="rounded-md border bg-muted/40 p-4 text-sm space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Example receipt</p>
          <div className="flex items-center gap-2 rounded border bg-background px-3 py-2">
            <FileText className="size-4 text-destructive" aria-hidden />
            <span className="text-xs font-medium">Receipt-INV-2026-001042.pdf</span>
          </div>
          <p>
            Hi Asha, thank you for dining at Your restaurant. Your receipt for bill INV-2026-001042
            is attached. Total: INR 1,890.00, paid by UPI on 4 Dec 2026, 10:42 pm.
          </p>
          <p className="text-xs text-muted-foreground">
            Sent by Restro on behalf of the restaurant
          </p>
        </div>

        {canEdit && data.sendingAvailable && <TestMessage />}
      </div>
    </div>
  );
}
