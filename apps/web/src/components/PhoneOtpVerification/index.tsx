'use client';

import { OTP_CODE_LENGTH } from '@rms/api-contract';
import { maskPhone } from '@rms/shared';
import { cn } from 'cn';
import { CheckCircle2Icon } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { FieldDescription, FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { PhoneOtp } from '@/hooks/usePhoneOtp';

export type PhoneOtpVerificationProps = {
  otp: PhoneOtp;
  /** Prefix for element ids, so two blocks on a page don't collide. */
  idPrefix: string;
  disabled?: boolean;
  /** Shown before a code is sent, e.g. who receives it. */
  hint?: string;
  sendLabel?: string;
  className?: string;
  /** Larger touch targets (side panes used on tablets). */
  size?: 'default' | 'touch';
};

/**
 * Inline "send code → enter code → verified" block under a phone field (REST-116). The parent
 * submits `otp.token` with its form; this block never submits the form itself.
 */
export default function PhoneOtpVerification({
  otp,
  idPrefix,
  disabled,
  hint,
  sendLabel = 'Send code',
  className,
  size = 'default',
}: PhoneOtpVerificationProps): ReactElement {
  const [code, setCode] = useState('');
  const touch = size === 'touch' ? 'min-h-11' : undefined;
  const codeId = `${idPrefix}-otp-code`;

  async function verify(): Promise<void> {
    if (await otp.verifyCode(code)) setCode('');
  }

  if (otp.step === 'verified' && otp.phone) {
    return (
      <p
        className={cn(
          'flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400',
          className,
        )}
        role="status"
      >
        <CheckCircle2Icon className="size-4" aria-hidden="true" />
        {otp.bypassed ? 'Phone verification is off on this server' : 'Phone verified'}
      </p>
    );
  }

  if (otp.step === 'sent' && otp.phone) {
    return (
      <div className={cn('flex flex-col gap-2', className)}>
        <label htmlFor={codeId} className="text-sm">
          Enter the {OTP_CODE_LENGTH}-digit code sent to{' '}
          <span className="font-medium tabular-nums">{maskPhone(otp.phone)}</span>
        </label>
        <div className="flex gap-2">
          <Input
            id={codeId}
            className={cn('max-w-40 tracking-[0.3em] tabular-nums', touch)}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={OTP_CODE_LENGTH}
            value={code}
            disabled={disabled || otp.verifying}
            aria-invalid={Boolean(otp.error)}
            aria-describedby={otp.error ? `${codeId}-error` : undefined}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            onKeyDown={(event) => {
              // Enter checks the code instead of submitting the surrounding form.
              if (event.key === 'Enter') {
                event.preventDefault();
                if (code.length === OTP_CODE_LENGTH) void verify();
              }
            }}
          />
          <Button
            type="button"
            className={touch}
            disabled={disabled || otp.verifying || code.length !== OTP_CODE_LENGTH}
            onClick={() => void verify()}
          >
            {otp.verifying ? 'Checking…' : 'Verify'}
          </Button>
        </div>
        {otp.error && <FieldError id={`${codeId}-error`}>{otp.error}</FieldError>}
        <Button
          type="button"
          variant="link"
          className="h-auto self-start p-0 text-sm"
          disabled={disabled || otp.sending || otp.resendIn > 0}
          onClick={() => void otp.sendCode()}
        >
          {otp.sending
            ? 'Sending…'
            : otp.resendIn > 0
              ? `Resend code in ${otp.resendIn}s`
              : 'Resend code'}
        </Button>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className={touch}
          disabled={disabled || otp.sending || !otp.phone}
          onClick={() => void otp.sendCode()}
        >
          {otp.sending ? 'Sending…' : sendLabel}
        </Button>
        {hint && <FieldDescription>{hint}</FieldDescription>}
      </div>
      {otp.error && <FieldError>{otp.error}</FieldError>}
    </div>
  );
}
