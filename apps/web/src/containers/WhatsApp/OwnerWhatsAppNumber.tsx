'use client';

import { indianMobileSchema, type OwnerWhatsApp } from '@rms/api-contract';
import { CircleCheck, MessageCircle, TriangleAlert } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useOwnerWhatsApp,
  useRemoveOwnerWhatsApp,
  useSendOwnerWhatsAppCode,
  useUpdateOwnerWhatsApp,
  useVerifyOwnerWhatsAppCode,
} from '@/services/api/requests/whatsapp';

type Variant = 'onboarding' | 'profile';
type Pending = NonNullable<OwnerWhatsApp['pending']>;

function pretty(phone: string): string {
  const digits = phone.replace(/^\+91/, '');
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

/** Seconds until `iso`, re-rendered every second while positive. */
function useSecondsUntil(iso: string | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  const target = iso ? new Date(iso).getTime() : 0;
  const seconds = Math.max(0, Math.ceil((target - now) / 1000));
  useEffect(() => {
    if (seconds <= 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [seconds]);
  return seconds;
}

/**
 * The user's WhatsApp number, confirmed with a one-time code sent over WhatsApp. A delivered code
 * also proves the number is on WhatsApp; Meta reports a number that isn't as an undeliverable send.
 */
export default function OwnerWhatsAppNumber({
  variant,
}: {
  variant: Variant;
}): ReactElement | null {
  const state = useOwnerWhatsApp();
  const [editing, setEditing] = useState(false);

  if (state.isPending) return null;
  if (state.isError || !state.data) {
    return (
      <p className="text-sm text-muted-foreground">
        Couldn&apos;t load your WhatsApp number.{' '}
        <button
          type="button"
          className="font-medium text-primary underline"
          onClick={() => void state.refetch()}
        >
          Try again
        </button>
      </p>
    );
  }

  const data = state.data;
  const { pending } = data;

  let body: ReactElement;
  if (editing || (!pending && !data.phone)) {
    body = (
      <EnterNumber
        initialPhone={editing ? undefined : pending?.phone}
        onSent={() => setEditing(false)}
        onCancel={data.phone || pending ? () => setEditing(false) : undefined}
      />
    );
  } else if (pending && pending.delivery === 'FAILED') {
    body = <Undeliverable pending={pending} onChange={() => setEditing(true)} />;
  } else if (pending && pending.expired) {
    body = <Expired pending={pending} />;
  } else if (pending) {
    body = <EnterCode pending={pending} onChange={() => setEditing(true)} />;
  } else {
    body = <Verified data={data} variant={variant} onChange={() => setEditing(true)} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 flex-none items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300">
          <MessageCircle className="size-4" aria-hidden />
        </span>
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold text-foreground">
            Your WhatsApp number{' '}
            {variant === 'onboarding' && (
              <span className="font-normal text-muted-foreground">(optional)</span>
            )}
          </span>
          <span className="text-sm text-muted-foreground">
            We&apos;ll send your welcome message and important account alerts here. Guests never see
            this number.
          </span>
        </div>
      </div>
      <div className="sm:pl-12">{body}</div>
    </div>
  );
}

function EnterNumber({
  initialPhone,
  onSent,
  onCancel,
}: {
  initialPhone?: string;
  onSent: () => void;
  onCancel?: () => void;
}): ReactElement {
  const send = useSendOwnerWhatsAppCode();
  const [digits, setDigits] = useState(initialPhone?.replace(/^\+91/, '') ?? '');
  const [optIn, setOptIn] = useState(true);
  const [touched, setTouched] = useState(false);
  const phone = `+91${digits}`;
  const valid = indianMobileSchema.safeParse(phone).success;
  const showInvalid = touched && digits.length === 10 && !valid;

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (!valid || !optIn) return;
    send.mutate({ phone, optIn: true }, { onSuccess: onSent });
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      <label htmlFor="wa-phone" className="text-sm font-medium text-foreground">
        Mobile number on WhatsApp
      </label>
      <div className="flex flex-wrap gap-2">
        <div
          className={`flex h-11 w-full max-w-xs overflow-hidden rounded-md border bg-background ${showInvalid ? 'border-destructive' : 'border-input'}`}
        >
          <span className="flex items-center border-r border-input bg-muted px-3 text-sm font-medium">
            +91
          </span>
          <Input
            id="wa-phone"
            inputMode="numeric"
            autoComplete="tel-national"
            maxLength={10}
            placeholder="98765 43210"
            className="h-full flex-1 rounded-none border-0 shadow-none focus-visible:ring-0"
            value={digits}
            aria-invalid={showInvalid}
            aria-describedby="wa-phone-help"
            disabled={send.isPending}
            onChange={(e) => {
              setTouched(true);
              setDigits(e.target.value.replace(/\D/g, '').slice(0, 10));
            }}
          />
        </div>
        <Button type="submit" className="h-11 px-5" disabled={!valid || !optIn || send.isPending}>
          {send.isPending ? 'Sending…' : 'Send code'}
        </Button>
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            className="h-11"
            onClick={onCancel}
            disabled={send.isPending}
          >
            Cancel
          </Button>
        )}
      </div>
      {showInvalid && (
        <p role="alert" className="text-sm text-destructive">
          Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.
        </p>
      )}
      {send.isError && (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(send.error, "We couldn't send a code. Try again.")}
        </p>
      )}
      <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
        <Checkbox
          className="mt-0.5"
          checked={optIn}
          onCheckedChange={(checked) => setOptIn(checked)}
        />
        <span>
          Send me account updates from Restro on WhatsApp. You can turn this off any time in
          Profile.
        </span>
      </label>
      <p id="wa-phone-help" className="text-xs text-muted-foreground">
        We&apos;ll send a 6-digit code on WhatsApp to confirm the number is yours.
      </p>
    </form>
  );
}

function EnterCode({
  pending,
  onChange,
}: {
  pending: Pending;
  onChange: () => void;
}): ReactElement {
  const verify = useVerifyOwnerWhatsAppCode();
  const send = useSendOwnerWhatsAppCode();
  const [code, setCode] = useState('');
  const wait = useSecondsUntil(pending.resendAvailableAt);

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (code.length !== 6) return;
    verify.mutate({ code }, { onError: () => setCode('') });
  }

  const error = verify.isError
    ? getApiErrorMessage(verify.error, "That code didn't work. Try again.")
    : send.isError
      ? getApiErrorMessage(send.error, "We couldn't send a new code. Try again.")
      : null;

  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      <p className="text-sm text-foreground">
        Enter the 6-digit code we sent to <b>{pretty(pending.phone)}</b> on WhatsApp.{' '}
        <button type="button" className="font-semibold text-primary underline" onClick={onChange}>
          Change number
        </button>
      </p>
      <label htmlFor="wa-code" className="text-sm font-medium text-foreground">
        Verification code
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="wa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="••••••"
          className="h-11 w-44 text-lg tracking-[0.35em]"
          value={code}
          aria-invalid={verify.isError}
          disabled={verify.isPending}
          onChange={(e) => {
            verify.reset();
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
          }}
        />
        <Button
          type="submit"
          className="h-11 px-5"
          disabled={code.length !== 6 || verify.isPending}
        >
          {verify.isPending ? 'Checking…' : 'Verify'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span>Didn&apos;t get it?</span>
        {wait > 0 ? (
          <span>Resend in 0:{String(wait).padStart(2, '0')}</span>
        ) : (
          <button
            type="button"
            className="font-semibold text-primary"
            disabled={send.isPending}
            onClick={() => {
              verify.reset();
              send.mutate({ phone: pending.phone, optIn: true });
            }}
          >
            {send.isPending ? 'Sending…' : 'Resend code'}
          </button>
        )}
        <span>· Make sure WhatsApp is installed on this number.</span>
      </p>
    </form>
  );
}

function Expired({ pending }: { pending: Pending }): ReactElement {
  const send = useSendOwnerWhatsAppCode();
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-foreground">
        This code has expired or was entered wrong too many times. Codes last 10 minutes.
      </p>
      <Button
        type="button"
        className="h-10"
        disabled={send.isPending}
        onClick={() => send.mutate({ phone: pending.phone, optIn: true })}
      >
        {send.isPending ? 'Sending…' : 'Send a new code'}
      </Button>
      {send.isError && (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(send.error, "We couldn't send a new code. Try again.")}
        </p>
      )}
    </div>
  );
}

function Undeliverable({
  pending,
  onChange,
}: {
  pending: Pending;
  onChange: () => void;
}): ReactElement {
  const send = useSendOwnerWhatsAppCode();
  const wait = useSecondsUntil(pending.resendAvailableAt);
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
      role="status"
    >
      <p className="flex items-start gap-2 text-sm">
        <TriangleAlert className="mt-0.5 size-4 flex-none" aria-hidden />
        <span>
          We couldn&apos;t deliver a code to <b>{pretty(pending.phone)}</b>. Check that WhatsApp is
          installed and active on this number, or use another number.
        </span>
      </p>
      <div className="flex gap-4 pl-6 text-sm font-semibold">
        <button type="button" className="text-primary" onClick={onChange}>
          Change number
        </button>
        <button
          type="button"
          className="text-primary disabled:opacity-50"
          disabled={wait > 0 || send.isPending}
          onClick={() => send.mutate({ phone: pending.phone, optIn: true })}
        >
          {wait > 0 ? `Try again in ${wait}s` : 'Try again'}
        </button>
      </div>
      {send.isError && (
        <p role="alert" className="pl-6 text-sm text-destructive">
          {getApiErrorMessage(send.error, "We couldn't send a new code. Try again.")}
        </p>
      )}
    </div>
  );
}

function Verified({
  data,
  variant,
  onChange,
}: {
  data: OwnerWhatsApp;
  variant: Variant;
  onChange: () => void;
}): ReactElement {
  const update = useUpdateOwnerWhatsApp();
  const remove = useRemoveOwnerWhatsApp();
  const phone = data.phone ?? '';
  const error = update.isError
    ? getApiErrorMessage(update.error, "Couldn't save. Try again.")
    : remove.isError
      ? getApiErrorMessage(remove.error, "Couldn't remove the number. Try again.")
      : null;

  return (
    <div className="flex flex-col gap-3">
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-100"
      >
        <span className="flex items-center gap-2 text-sm">
          <CircleCheck
            className="size-4 flex-none text-emerald-700 dark:text-emerald-300"
            aria-hidden
          />
          <span>
            <b>{pretty(phone)}</b> is verified.
            {variant === 'onboarding' &&
              ' Your welcome message will arrive here when setup finishes.'}
          </span>
        </span>
        <button type="button" className="text-sm font-semibold text-primary" onClick={onChange}>
          Change
        </button>
      </div>
      {variant === 'profile' && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
            <Checkbox
              checked={data.optIn}
              disabled={update.isPending}
              onCheckedChange={(checked) => update.mutate({ optIn: checked })}
            />
            Account updates from Restro on WhatsApp
          </label>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove number
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
