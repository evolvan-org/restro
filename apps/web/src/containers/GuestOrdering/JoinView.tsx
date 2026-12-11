'use client';

import { API_ERROR_CODES, OTP_CODE_LENGTH, qrJoinRequestSchema } from '@rms/api-contract';
import { maskPhone } from '@rms/shared';
import axios from 'axios';
import { type FormEvent, type ReactElement, useEffect, useMemo, useState } from 'react';

import { PhoneInput } from '@/components/ui/phone-input';
import usePhoneOtp from '@/hooks/usePhoneOtp';

import { guestErrorMessage, joinPhoneOtpApi, readProfile, useJoin } from './api';
import GuestFeedback from './GuestFeedback';
import { type Brand, BrandHeader } from './parts';

const detailsSchema = qrJoinRequestSchema.omit({ verificationToken: true });

const errorText = { color: 'var(--qs-rj-f)', fontWeight: 500, fontSize: 13 } as const;

function errorCode(error: unknown): string | undefined {
  return axios.isAxiosError(error)
    ? (error.response?.data as { code?: string } | undefined)?.code
    : undefined;
}

/**
 * Before ordering, each phone gives a name and phone number (both required) and confirms the
 * number with a WhatsApp code — on every join, even when the details are remembered (REST-116). The
 * server keeps the phone on the restaurant's guest record; on the table the name labels what this
 * phone added.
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
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});
  const otpApi = useMemo(() => joinPhoneOtpApi(token), [token]);
  const otp = usePhoneOtp(phone, otpApi);
  const awaitingCode = otp.step === 'sent' && otp.phone !== null;

  useEffect(() => {
    const profile = readProfile();
    if (profile) {
      setName(profile.name);
      setPhone(profile.phone);
    }
  }, []);

  function validDetails(): { name: string; phone: string } | null {
    const parsed = detailsSchema.safeParse({ name, phone });
    if (!parsed.success) {
      const issues = parsed.error.flatten().fieldErrors;
      setErrors({ name: issues.name?.[0], phone: issues.phone?.[0] });
      return null;
    }
    setErrors({});
    return parsed.data;
  }

  async function sendCode(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (validDetails()) await otp.sendCode();
  }

  async function verifyAndJoin(event: FormEvent): Promise<void> {
    event.preventDefault();
    const details = validDetails();
    if (!details) return;
    const verificationToken = otp.token ?? (await otp.verifyCode(code));
    if (!verificationToken) return;
    try {
      await join.mutateAsync({ ...details, verificationToken });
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
      {awaitingCode || otp.step === 'verified' ? (
        <form
          className="col"
          style={{ padding: '18px 20px 24px', gap: 16 }}
          onSubmit={(event) => void verifyAndJoin(event)}
          noValidate
        >
          <div className="col" style={{ gap: 6 }}>
            <h2 className="fr" style={{ fontSize: 26, lineHeight: 1.15 }}>
              Enter your code
            </h2>
            <p className="gm" style={{ fontSize: 15 }}>
              We sent a {OTP_CODE_LENGTH}-digit code to{' '}
              <b style={{ color: '#2B1A12' }}>{otp.phone ? maskPhone(otp.phone) : ''}</b>.{' '}
              <button
                type="button"
                className="glink"
                disabled={busy}
                onClick={() => {
                  otp.reset();
                  setCode('');
                }}
              >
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
      ) : (
        <form
          className="col"
          style={{ padding: '18px 20px 24px', gap: 16 }}
          onSubmit={(event) => void sendCode(event)}
          noValidate
        >
          <div className="col" style={{ gap: 6 }}>
            <h2 className="fr" style={{ fontSize: 26, lineHeight: 1.15 }}>
              Welcome! Who’s ordering?
            </h2>
            <p className="gm" style={{ fontSize: 15 }}>
              {captainName ?? 'Your server'} uses this to find you at the table.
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
              <span id="join-name-error" style={errorText}>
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
              aria-invalid={Boolean(errors.phone ?? otp.error)}
              aria-describedby={errors.phone || otp.error ? 'join-phone-error' : undefined}
              required
            />
            {(errors.phone ?? otp.error) && (
              <span id="join-phone-error" style={errorText}>
                {errors.phone ?? otp.error}
              </span>
            )}
          </div>
          {errors.form && (
            <p role="alert" style={{ color: 'var(--qs-rj-f)', fontWeight: 600 }}>
              {errors.form}
            </p>
          )}
          <button type="submit" className="gb" disabled={busy}>
            {otp.sending ? 'Sending code…' : 'Continue'}
          </button>
          <p className="gm" style={{ fontSize: 13, textAlign: 'center' }}>
            We’ll send a code on WhatsApp to confirm your number. No app, no login: everyone at the
            table can order from their own phone.
          </p>
        </form>
      )}
      <div className="px-5 pb-6">
        <GuestFeedback token={token} />
      </div>
    </div>
  );
}
