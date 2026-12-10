'use client';

import type {
  ConnectWhatsAppRequest,
  SharedWhatsAppNumber,
  WhatsAppSettings,
} from '@rms/api-contract';
import { AlertCircle, ChevronRight, Loader2, Phone, Smartphone, X } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogPortal,
  DialogTitle,
} from '@/components/ui/dialog';
import { useEmbeddedSignup } from '@/hooks/useEmbeddedSignup';
import { getApiErrorMessage } from '@/lib/api-error';
import { useChooseWhatsAppNumber, useConnectWhatsApp } from '@/services/api/requests/whatsapp';

type NumberType = ConnectWhatsAppRequest['numberType'];
type Problem = { kind: 'cancelled' | 'error'; message: string } | null;
type Choice = { pendingToken: string; numbers: SharedWhatsAppNumber[] } | null;

/** Readable names for the step Meta reports when the owner closes the popup early. */
const CANCEL_STEPS: Record<string, string> = {
  BUSINESS_ACCOUNT_SELECTION: 'choosing a business',
  WABA_SELECTION: 'choosing a WhatsApp account',
  PHONE_NUMBER_SETUP: 'adding the phone number',
  PHONE_NUMBER_VERIFICATION: 'verifying the phone number',
  PERMISSIONS: 'granting permissions',
};

function OptionCard({
  selected,
  onClick,
  icon,
  title,
  description,
  badge,
}: {
  selected: boolean;
  onClick: () => void;
  icon: ReactElement;
  title: string;
  description: string;
  badge?: string;
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-lg border p-4 text-left transition-colors ${
        selected ? 'border-primary bg-primary/5' : 'hover:border-muted-foreground/40'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="size-9 rounded-full bg-green-500/10 flex items-center justify-center shrink-0 mt-0.5">
          {icon}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-sm">{title}</span>
            {badge && (
              <span className="rounded-full bg-primary/10 text-primary text-xs px-2 py-0.5 font-medium">
                {badge}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
        </div>
        <ChevronRight
          className={`size-4 shrink-0 mt-0.5 ${selected ? 'text-primary' : 'text-muted-foreground'}`}
        />
      </div>
    </button>
  );
}

export default function SetupFlow({
  signup,
  onClose,
  onConnected,
}: {
  signup: WhatsAppSettings['signup'];
  onClose: () => void;
  onConnected: () => void;
}): ReactElement {
  const [numberType, setNumberType] = useState<NumberType>('APP_COEXISTENCE');
  const [problem, setProblem] = useState<Problem>(null);
  const [choice, setChoice] = useState<Choice>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const embedded = useEmbeddedSignup(signup);
  const connect = useConnectWhatsApp();
  const choose = useChooseWhatsAppNumber();
  const busy = embedded.isOpen || connect.isPending || choose.isPending;

  const handleChoose = async () => {
    const number = choice?.numbers.find((n) => n.phoneNumberId === picked);
    if (!choice || !number) return;
    setProblem(null);
    try {
      await choose.mutateAsync({
        pendingToken: choice.pendingToken,
        wabaId: number.wabaId,
        phoneNumberId: number.phoneNumberId,
      });
      onConnected();
    } catch (error) {
      setChoice(null);
      setProblem({
        kind: 'error',
        message: getApiErrorMessage(error, "Couldn't finish connecting. Try again."),
      });
    }
  };

  const handleConnect = async () => {
    setProblem(null);
    setChoice(null);
    setPicked(null);
    const result = await embedded.start(numberType);
    if (result.status === 'cancelled') {
      const step = result.step ? CANCEL_STEPS[result.step] : undefined;
      setProblem({
        kind: 'cancelled',
        message: step
          ? `Setup was closed while ${step}. Nothing was connected.`
          : 'Setup was closed before it finished. Nothing was connected.',
      });
      return;
    }
    if (result.status === 'error') {
      setProblem({ kind: 'error', message: result.message });
      return;
    }
    try {
      const outcome = await connect.mutateAsync(result.request);
      if (outcome.status === 'choose_number') {
        setChoice({ pendingToken: outcome.pendingToken, numbers: outcome.numbers });
        return;
      }
      onConnected();
    } catch (error) {
      setProblem({
        kind: 'error',
        message: getApiErrorMessage(error, "Couldn't finish connecting. Try again."),
      });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPortal>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Connect your WhatsApp number</DialogTitle>
            <DialogClose
              className="absolute right-4 top-4 size-8 inline-flex items-center justify-center rounded-md hover:bg-muted"
              aria-label="Close"
              disabled={busy}
            >
              <X className="size-4" />
            </DialogClose>
          </DialogHeader>

          {choice ? (
            <div className="space-y-4 p-4">
              <p className="text-sm text-muted-foreground">
                You shared more than one WhatsApp number with Restro. Which one should send guest
                receipts?
              </p>
              <div className="space-y-2" role="radiogroup" aria-label="WhatsApp number">
                {choice.numbers.map((n) => (
                  <OptionCard
                    key={n.phoneNumberId}
                    selected={picked === n.phoneNumberId}
                    onClick={() => setPicked(n.phoneNumberId)}
                    icon={<Phone className="size-4 text-green-600" />}
                    title={n.displayPhoneNumber || n.phoneNumberId}
                    description={n.verifiedName || 'Name not set yet'}
                  />
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
                <Button onClick={() => void handleChoose()} disabled={busy || !picked}>
                  {choose.isPending && <Loader2 className="size-4 animate-spin" />}
                  {choose.isPending ? 'Connecting…' : 'Use this number'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 p-4">
              <p className="text-sm text-muted-foreground">
                Guests will get receipts from your restaurant&apos;s own number. Which number do you
                want to use?
              </p>
              <div className="space-y-2">
                <OptionCard
                  selected={numberType === 'APP_COEXISTENCE'}
                  onClick={() => setNumberType('APP_COEXISTENCE')}
                  icon={<Smartphone className="size-4 text-green-600" />}
                  title="The number on our WhatsApp Business app"
                  description="Your team keeps using the app as usual. You'll scan a QR code in the app to link it."
                  badge="Recommended"
                />
                <OptionCard
                  selected={numberType === 'API_ONLY'}
                  onClick={() => setNumberType('API_ONLY')}
                  icon={<Phone className="size-4 text-green-600" />}
                  title="A number that isn't on WhatsApp"
                  description="A spare number used only for receipts. You'll verify it with an SMS or call."
                />
              </div>

              <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground">What happens next</p>
                <ol className="list-decimal pl-4 space-y-0.5">
                  <li>A Facebook window opens. Log in and pick or create your business.</li>
                  <li>
                    {numberType === 'APP_COEXISTENCE'
                      ? 'Choose your WhatsApp Business app number and scan the QR code with the app.'
                      : 'Add the number and enter the code Meta sends to it.'}
                  </li>
                  <li>Allow Restro to send messages for you.</li>
                </ol>
                <p className="pt-1">
                  Receipts keep going from Restro&apos;s number until Meta approves your receipt
                  message, usually within minutes.
                </p>
              </div>

              {problem && (
                <div
                  role="alert"
                  className={`flex items-start gap-2 rounded-md border p-3 text-sm ${
                    problem.kind === 'error'
                      ? 'border-destructive/40 bg-destructive/5 text-destructive'
                      : 'border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-900/20 dark:text-amber-200'
                  }`}
                >
                  <AlertCircle className="size-4 shrink-0 mt-0.5" />
                  <p>{problem.message}</p>
                </div>
              )}

              {!embedded.isAvailable && (
                <div className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
                  WhatsApp sign-up isn&apos;t switched on for this server yet. Contact Restro
                  support to connect your number.
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  onClick={() => void handleConnect()}
                  disabled={busy || !embedded.isAvailable}
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  {embedded.isOpen
                    ? 'Finish in the Facebook window…'
                    : connect.isPending
                      ? 'Connecting…'
                      : problem
                        ? 'Try again'
                        : 'Connect with Facebook'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </DialogPortal>
    </Dialog>
  );
}
