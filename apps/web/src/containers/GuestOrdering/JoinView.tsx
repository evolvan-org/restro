'use client';

import { type QrJoinRequest, qrJoinRequestSchema } from '@rms/api-contract';
import { Utensils } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useState } from 'react';

import { guestErrorMessage, readGuest, readProfile, useJoin } from './api';
import GuestFeedback, { feedbackVisitLifetime, walkInFeedbackKey } from './GuestFeedback';
import { type Brand, BrandHeader } from './parts';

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
  const [identity, setIdentity] = useState<QrJoinRequest>();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});

  const identityKey = `qr-feedback-identity:${token}`;
  useEffect(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(identityKey) ?? 'null');
      const parsed = qrJoinRequestSchema.safeParse(stored?.identity);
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
    const parsed = qrJoinRequestSchema.safeParse({ name, phone });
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
    try {
      sessionStorage.removeItem(identityKey);
      sessionStorage.removeItem(walkInFeedbackKey(token));
    } catch {
      // The inputs still work when storage is unavailable.
    }
  }

  async function startOrder(profile: QrJoinRequest): Promise<void> {
    setErrors({});
    try {
      await join.mutateAsync(profile);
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
      setErrors({ form: guestErrorMessage(error) });
    }
  }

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
      {identity ? (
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
            disabled={join.isPending}
            onClick={() => void startOrder(identity)}
          >
            <Utensils size={23} aria-hidden />
            <span>
              <strong>Order Food</strong>
              <small>
                {join.isPending ? 'Opening the menu…' : 'Browse the menu and order from your table'}
              </small>
            </span>
          </button>
          <GuestFeedback token={token} identity={identity} variant="intent" />
          {errors.form && (
            <p role="alert" className="text-[#a13e20]">
              {errors.form}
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
          <label className="col" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
            Phone number
            <input
              className="gfield"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              maxLength={20}
              onChange={(event) => setPhone(event.target.value)}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? 'join-phone-error' : undefined}
              required
            />
            {errors.phone && (
              <span
                id="join-phone-error"
                style={{ color: 'var(--qs-rj-f)', fontWeight: 500, fontSize: 13 }}
              >
                {errors.phone}
              </span>
            )}
          </label>
          {errors.form && (
            <p role="alert" style={{ color: 'var(--qs-rj-f)', fontWeight: 600 }}>
              {errors.form}
            </p>
          )}
          <button type="submit" className="gb" disabled={join.isPending}>
            Continue
          </button>
          <p className="gm" style={{ fontSize: 13, textAlign: 'center' }}>
            No app to install. Your details are only used for this visit.
          </p>
        </form>
      )}
    </div>
  );
}
