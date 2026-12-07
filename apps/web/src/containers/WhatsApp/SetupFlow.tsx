'use client';

import { ChevronRight, ExternalLink, Smartphone, X } from 'lucide-react';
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

type Step = 'choose' | 'details';
type SetupOption = 'existing' | 'create' | 'coexistence';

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
  onClose,
}: {
  onClose: () => void;
  onConnected: () => void;
}): ReactElement {
  const [step, setStep] = useState<Step>('choose');
  const [option, setOption] = useState<SetupOption>('coexistence');

  const stepTitle: Record<Step, string> = {
    choose: 'Set up your WhatsApp number',
    details:
      option === 'create'
        ? 'Create a WhatsApp Business Account'
        : 'Connect your WhatsApp Business Account',
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPortal>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{stepTitle[step]}</DialogTitle>
            <DialogClose
              className="absolute right-4 top-4 size-8 inline-flex items-center justify-center rounded-md hover:bg-muted"
              aria-label="Close"
            >
              <X className="size-4" />
            </DialogClose>
          </DialogHeader>

          {/* ── Step: choose ── */}
          {step === 'choose' && (
            <div className="space-y-3 p-4">
              <p className="text-sm text-muted-foreground">
                How do you want to use WhatsApp for guest receipts?
              </p>
              <div className="space-y-2">
                <OptionCard
                  selected={option === 'coexistence'}
                  onClick={() => setOption('coexistence')}
                  icon={<Smartphone className="size-4 text-green-600" />}
                  title="Keep using WhatsApp Business app"
                  description="Your team keeps the app. The same number also sends receipts through Restro. Recommended for most restaurants."
                  badge="Recommended"
                />
                <OptionCard
                  selected={option === 'existing'}
                  onClick={() => setOption('existing')}
                  icon={<Smartphone className="size-4 text-green-600" />}
                  title="I already have a WhatsApp Business Account"
                  description="Connect an existing WABA you manage in Meta Business Suite."
                />
                <OptionCard
                  selected={option === 'create'}
                  onClick={() => setOption('create')}
                  icon={<Smartphone className="size-4 text-green-600" />}
                  title="Create a new WhatsApp Business Account"
                  description="Set up a brand-new WABA. You'll need a phone number that isn't already on WhatsApp."
                />
              </div>

              {option === 'coexistence' && (
                <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-3">
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    <strong>How it works:</strong> Your WhatsApp Business app keeps working as usual
                    — you can still message guests manually. When a cashier records a payment,
                    Restro also sends the receipt through the same number via Meta&apos;s Cloud API
                    (WhatsApp Coexistence).
                  </p>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <Button onClick={() => setStep('details')}>Continue</Button>
              </div>
            </div>
          )}

          {/* ── Step: details ── */}
          {step === 'details' && (
            <div className="space-y-4 p-4">
              {option === 'create' && (
                <div className="rounded-md border bg-muted/40 p-4 space-y-2 text-sm">
                  <p className="font-medium">Before you continue:</p>
                  <ol className="list-decimal pl-4 space-y-1 text-muted-foreground">
                    <li>
                      Open{' '}
                      <a
                        href="https://business.facebook.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary underline-offset-2 hover:underline inline-flex items-center gap-1"
                      >
                        Meta Business Suite <ExternalLink className="size-3" />
                      </a>{' '}
                      and create a WhatsApp Business Account.
                    </li>
                    <li>Add your restaurant phone number and verify it via SMS or call.</li>
                    <li>Submit your display name for review (usually approved in minutes).</li>
                    <li>Come back here and paste your WABA ID below.</li>
                  </ol>
                </div>
              )}

              {(option === 'existing' || option === 'coexistence') && (
                <div className="rounded-md border bg-muted/40 p-4 text-sm space-y-1">
                  <p className="font-medium">Where to find your WABA ID:</p>
                  <p className="text-muted-foreground">
                    Meta Business Suite → WhatsApp Manager → Account info →{' '}
                    <em>WhatsApp Business Account ID</em>.
                  </p>
                </div>
              )}

              {option === 'coexistence' && (
                <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-3">
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    You may need to approve the connection in your WhatsApp Business app. Meta will
                    prompt you once Restro requests access.
                  </p>
                </div>
              )}

              <div className="rounded-md border bg-muted/40 p-4 text-sm text-muted-foreground">
                <p className="font-medium text-foreground mb-1">Coming soon</p>
                <p>
                  The Meta Embedded Signup flow will launch here, letting you authorise Restro in a
                  single click. Until then, ask your Restro account manager to connect your WABA.
                </p>
              </div>

              <div className="flex justify-between pt-2">
                <Button variant="ghost" onClick={() => setStep('choose')}>
                  Back
                </Button>
                <Button variant="outline" onClick={onClose}>
                  Close
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </DialogPortal>
    </Dialog>
  );
}
