'use client';

import {
  API_ERROR_CODES,
  OTP_CODE_LENGTH,
  type QrGuestIdentity,
  qrGuestIdentitySchema,
  sendPhoneOtpRequestSchema,
} from '@rms/api-contract';
import { maskPhone } from '@rms/shared';
import axios from 'axios';
import { Utensils } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useMemo, useState } from 'react';

import { PhoneInput } from '@/components/ui/phone-input';
import usePhoneOtp from '@/hooks/usePhoneOtp';

import { guestErrorMessage, joinPhoneOtpApi, readGuest, readProfile, useJoin } from './api';
import GuestFeedback, { feedbackVisitLifetime, walkInFeedbackKey } from './GuestFeedback';
import { type Brand, BrandHeader } from './parts';

const errorText = { color: 'var(--qs-rj-f)', fontWeight: 500, fontSize: 13 } as const;

function errorCode(error: unknown): string | undefined {
  return axios.isAxiosError(error)
    ? (error.response?.data as { code?: string } | undefined)?.code
    : undefined;
}

/**
 * Before ordering, each phone gives a name and phone number (both required). The server keeps the
 * phone on the restaurant's guest record; on the table the name labels what this phone added.
 */
export default function JoinView({
  token,
  brand,
  tableNumber,
  captainName,
}: {
  token: string;
  brand: Brand;
  tableNumber: string;
  captainName: string | null;
}): ReactElement {
  const join = useJoin(token);
  const [identity, setIdentity] = useState<QrGuestIdentity>();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});

  const otpApi = useMemo(() => joinPhoneOtpApi(token), [token]);
  const otp = usePhoneOtp(phone, otpApi);
  const awaitingCode = otp.step === 'sent' && otp.phone !== null;

  const identityKey = `qr-feedback-identity:${token}`;
  useEffect(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(identityKey) ?? 'null');
      const parsed = qrGuestIdentitySchema.safeParse(stored?.identity);
      if (parsed.success && Date.now() - Number(stored?.recordedAt) < feedbackVisitLifetime) {
        setIdentity(parsed.data);
        setName(parsed.data.name);
        setPhone(parsed.data.phone);
        return;
      }
    } catch {
      // An unavailable session store does not prevent entry.
    }
    const profile = readProfile();
    if (profile) {
      setName(profile.name);
      setPhone(profile.phone);
    }
  }, [identityKey]);

  function submit(event: FormEvent): void {
    event.preventDefault();
    const parsed = qrGuestIdentitySchema.safeParse({ name, phone });
    if (!parsed.success) {
      const issues = parsed.error.flatten().fieldErrors;
      setErrors({ name: issues.name?.[0], phone: issues.phone?.[0] });
      return;
    }
    setErrors({});
    setIdentity(parsed.data);
    try {
      sessionStorage.setItem(
        identityKey,
        JSON.stringify({ identity: parsed.data, recordedAt: Date.now() }),
      );
    } catch {
      // Keep the identity in memory when storage is unavailable.
    }
  }

  function changeIdentity(): void {
    setIdentity(undefined);
    otp.reset();
    setCode('');
    try {
      sessionStorage.removeItem(identityKey);
      sessionStorage.removeItem(walkInFeedbackKey(token));
    } catch {
      // The inputs still work when storage is unavailable.
    }
  }

  /** Order Food: confirm the number with an SMS code first (REST-116), on every join. */
  async function startVerification(): Promise<void> {
    setErrors({});
    if (!otp.bypassed && !sendPhoneOtpRequestSchema.safeParse({ phone }).success) {
      setErrors({
        form: 'We can only text codes to Indian mobile numbers. Please ask our staff to take your order.',
      });
      return;
    }
    await otp.sendCode();
  }

  async function verifyAndJoin(event: FormEvent, profile: QrGuestIdentity): Promise<void> {
    event.preventDefault();
    setErrors({});
    const verificationToken = otp.token ?? (await otp.verifyCode(code));
    if (!verificationToken) return;
    try {
      await join.mutateAsync({ ...profile, verificationToken });
      const visit = readGuest(token)?.sessionId;
      try {
        const submittedAt = sessionStorage.getItem(walkInFeedbackKey(token));
        if (visit && submittedAt && Date.now() - Number(submittedAt) < feedbackVisitLifetime) {
          sessionStorage.setItem(`qr-feedback:${token}:${visit}`, submittedAt);
        }
      } catch {
        // The order has already started.
      }
      changeIdentity();
    } catch (error) {
      // An expired or spent proof: start over with a fresh code.
      if (errorCode(error) === API_ERROR_CODES.PHONE_VERIFICATION_REQUIRED) {
        otp.reset();
        setCode('');
      }
      setErrors({ form: guestErrorMessage(error) });
    }
  }

  const busy = otp.sending || otp.verifying || join.isPending;

  return (
    <div>
      <BrandHeader
        brand={brand}
        sub={
          <>
            Table {tableNumber}
            {captainName && (
              <>
                {' '}
                · Your server: <b style={{ color: '#2B1A12' }}>{captainName}</b>
              </>
            )}
          </>
        }
      />
      {identity && (awaitingCode || otp.step === 'verified') ? (
        <form
          className="col"
          style={{ padding: '18px 20px 24px', gap: 16 }}
          onSubmit={(event) => void verifyAndJoin(event, identity)}
          noValidate
        >
          <div className="col" style={{ gap: 6 }}>
            <h2 className="fr" style={{ fontSize: 26, lineHeight: 1.15 }}>
              Enter your code
            </h2>
            <p className="gm" style={{ fontSize: 15 }}>
              We sent a {OTP_CODE_LENGTH}-digit code to{' '}
              <b style={{ color: '#2B1A12' }}>{otp.phone ? maskPhone(otp.phone) : ''}</b>.{' '}
              <button type="button" className="glink" disabled={busy} onClick={changeIdentity}>
                Change number
              </button>
            </p>
          </div>
          {otp.step !== 'verified' && (
            <label className="col" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
              Verification code
              <input
                className="gfield gotp"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={OTP_CODE_LENGTH}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                aria-invalid={Boolean(otp.error)}
                aria-describedby={otp.error ? 'join-code-error' : undefined}
                autoFocus
                required
              />
              {otp.error && (
                <span id="join-code-error" style={errorText}>
                  {otp.error}
                </span>
              )}
            </label>
          )}
          {errors.form && (
            <p role="alert" style={{ color: 'var(--qs-rj-f)', fontWeight: 600 }}>
              {errors.form}
            </p>
          )}
          <button
            type="submit"
            className="gb"
            disabled={busy || (otp.step !== 'verified' && code.length !== OTP_CODE_LENGTH)}
          >
            {busy ? 'One moment…' : 'Verify and start ordering'}
          </button>
          {otp.step !== 'verified' && (
            <p className="gm" style={{ fontSize: 14, textAlign: 'center' }}>
              Didn’t get it?{' '}
              <button
                type="button"
                className="glink"
                disabled={busy || otp.resendIn > 0}
                onClick={() => void otp.sendCode()}
              >
                {otp.resendIn > 0 ? `Resend in ${otp.resendIn}s` : 'Resend code'}
              </button>
            </p>
          )}
        </form>
      ) : identity ? (
        <div className="grid gap-3 p-5 [&_h2]:text-[27px] [&_h2]:leading-tight">
          <span className="w-fit rounded-full bg-[var(--bs)] px-2.5 py-1 text-xs font-bold text-[var(--brand)]">
            Table {tableNumber}
          </span>
          <h2 className="fr">What would you like to do?</h2>
          <p className="gm">
            Hi {identity.name}, you’re at Table {tableNumber}.
          </p>
          <button
            type="button"
            className="flex items-center gap-3 rounded-xl !bg-[var(--brand)] !p-[15px] text-left !text-white [&_span]:grid [&_small]:text-xs"
            disabled={busy}
            onClick={() => void startVerification()}
          >
            <Utensils size={23} aria-hidden />
            <span>
              <strong>Order Food</strong>
              <small>
                {otp.sending
                  ? 'Sending a code by SMS…'
                  : 'Browse the menu and order from your table'}
              </small>
            </span>
          </button>
          <GuestFeedback token={token} identity={identity} variant="intent" />
          {(errors.form ?? otp.error) && (
            <p role="alert" className="text-[#a13e20]">
              {errors.form ?? otp.error}
            </p>
          )}
          <button
            type="button"
            className="!p-2 !text-xs !text-[var(--mg)]"
            onClick={changeIdentity}
          >
            Not {identity.name}? Change details
          </button>
        </div>
      ) : (
        <form
          className="col"
          style={{ padding: '18px 20px 24px', gap: 16 }}
          onSubmit={submit}
          noValidate
        >
          <div className="col" style={{ gap: 6 }}>
            <span className="w-fit rounded-full bg-[var(--bs)] px-2.5 py-1 text-xs font-bold text-[var(--brand)]">
              Scan to start
            </span>
            <h2 className="fr" style={{ fontSize: 26, lineHeight: 1.15 }}>
              Welcome to Table {tableNumber}
            </h2>
            <p className="gm" style={{ fontSize: 15 }}>
              Tell us a little about you. You can then order or leave feedback.
            </p>
          </div>
          <label className="col" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
            Your name
            <input
              className="gfield"
              name="name"
              autoComplete="given-name"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'join-name-error' : undefined}
              required
            />
            {errors.name && (
              <span
                id="join-name-error"
                style={{ color: 'var(--qs-rj-f)', fontWeight: 500, fontSize: 13 }}
              >
                {errors.name}
              </span>
            )}
          </label>
          <div className="col" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
            <label htmlFor="join-phone">Phone number</label>
            <PhoneInput
              id="join-phone"
              name="phone"
              value={phone}
              maxLength={20}
              onChange={setPhone}
              inputClassName="gfield"
              countryClassName="gfield gphone-cc"
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? 'join-phone-error' : undefined}
              required
            />
            {errors.phone && (
              <span id="join-phone-error" style={errorText}>
                {errors.phone}
              </span>
            )}
          </div>
          {errors.form && (
            <p role="alert" style={{ color: 'var(--qs-rj-f)', fontWeight: 600 }}>
              {errors.form}
            </p>
          )}
          <button type="submit" className="gb">
            Continue
          </button>
          <p className="gm" style={{ fontSize: 13, textAlign: 'center' }}>
            No app to install. We’ll text you a code to confirm your number before you order.
          </p>
        </form>
      )}
    </div>
  );
}
