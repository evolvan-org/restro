'use client';

import {
  PHONE_VERIFICATION_BYPASS_TOKEN,
  type SendPhoneOtpResponse,
  type VerifyPhoneOtpRequest,
  type VerifyPhoneOtpResponse,
} from '@rms/api-contract';
import { normalizePhone } from '@rms/shared';
import { useCallback, useMemo, useState } from 'react';

import useNow from '@/hooks/useNow';
import { usePhoneVerificationRequired } from '@/services/api/requests/phone-otp';

type OtpProgress =
  | { step: 'idle' }
  | { step: 'sent'; phone: string; challengeId: string; resendAt: number }
  | { step: 'verified'; phone: string; token: string; expiresAt: number };

export type PhoneOtpStep = OtpProgress['step'];

export type PhoneOtpApi = {
  send: (phone: string) => Promise<SendPhoneOtpResponse>;
  verify: (input: VerifyPhoneOtpRequest) => Promise<VerifyPhoneOtpResponse>;
  /** Turns a failed request into the message shown under the field. */
  errorMessage: (error: unknown, fallback: string) => string;
};

export type PhoneOtp = {
  /** The typed phone in E.164, or null while it isn't a valid number. */
  phone: string | null;
  step: PhoneOtpStep;
  /** Proof for the current phone, ready to submit; null until verified (or once it expired). */
  token: string | null;
  sending: boolean;
  verifying: boolean;
  error: string | null;
  /** True when the server has phone verification switched off: any valid number counts as verified. */
  bypassed: boolean;
  /** Seconds until "Resend" is allowed; 0 when it is. */
  resendIn: number;
  sendCode: () => Promise<void>;
  /** Resolves to the proof when the code was right, otherwise null (see `error`). */
  verifyCode: (code: string) => Promise<string | null>;
  reset: () => void;
};

/**
 * WhatsApp code verification for one phone field (REST-116). Progress belongs to the number it was
 * started for: editing the phone drops back to "send a code", and a proof that expired is
 * forgotten, so a form can only ever submit a token for the number it shows. When the server runs
 * with PHONE_VERIFICATION_DISABLED=true, any valid number is "verified" straight away.
 */
export default function usePhoneOtp(rawPhone: string, api: PhoneOtpApi): PhoneOtp {
  const [progress, setProgress] = useState<OtpProgress>({ step: 'idle' });
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<{ phone: string | null; message: string } | null>(null);
  const now = useNow(1000);
  const phone = normalizePhone(rawPhone);
  const bypassed = usePhoneVerificationRequired() === false;

  const current = useMemo<OtpProgress>(
    () =>
      progress.step === 'idle' ||
      progress.phone !== phone ||
      (progress.step === 'verified' && progress.expiresAt <= now)
        ? { step: 'idle' }
        : progress,
    [progress, phone, now],
  );

  const { send, verify, errorMessage } = api;
  const sendCode = useCallback(async (): Promise<void> => {
    if (!phone) {
      setError({ phone, message: 'Enter a valid phone number' });
      return;
    }
    setSending(true);
    setError(null);
    try {
      const sent = await send(phone);
      setProgress({
        step: 'sent',
        phone,
        challengeId: sent.challengeId,
        resendAt: new Date(sent.resendAvailableAt).getTime(),
      });
    } catch (failure) {
      setError({ phone, message: errorMessage(failure, 'Could not send the code. Try again.') });
    } finally {
      setSending(false);
    }
  }, [phone, send, errorMessage]);

  const verifyCode = useCallback(
    async (code: string): Promise<string | null> => {
      if (current.step !== 'sent') return null;
      setVerifying(true);
      setError(null);
      try {
        const proof = await verify({ challengeId: current.challengeId, code: code.trim() });
        setProgress({
          step: 'verified',
          phone: current.phone,
          token: proof.verificationToken,
          expiresAt: new Date(proof.expiresAt).getTime(),
        });
        return proof.verificationToken;
      } catch (failure) {
        setError({ phone, message: errorMessage(failure, 'Could not check the code. Try again.') });
        return null;
      } finally {
        setVerifying(false);
      }
    },
    [current, phone, verify, errorMessage],
  );

  const reset = useCallback(() => {
    setProgress({ step: 'idle' });
    setError(null);
  }, []);

  if (bypassed) {
    return {
      phone,
      step: phone ? 'verified' : 'idle',
      token: phone ? PHONE_VERIFICATION_BYPASS_TOKEN : null,
      sending: false,
      verifying: false,
      error: null,
      bypassed: true,
      resendIn: 0,
      sendCode,
      verifyCode,
      reset,
    };
  }

  return {
    phone,
    step: current.step,
    token: current.step === 'verified' ? current.token : null,
    sending,
    verifying,
    // An error belongs to the number it happened for, like the progress.
    error: error && error.phone === phone ? error.message : null,
    bypassed: false,
    resendIn: current.step === 'sent' ? Math.max(0, Math.ceil((current.resendAt - now) / 1000)) : 0,
    sendCode,
    verifyCode,
    reset,
  };
}
