'use client';

import {
  GUEST_SECRET_HEADER,
  okResponseSchema,
  QR_FEEDBACK_COMMENT_MAX,
  type QrFeedbackFormResponse,
  qrFeedbackFormResponseSchema,
  type QrFeedbackRequest,
  type QrGuestIdentity,
  qrGuestIdentitySchema,
} from '@rms/api-contract';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, MessageSquare, Star } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useRef, useState } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

import { guestApi, guestErrorMessage, readGuest, readProfile, useGuestSecret } from './api';

const feedbackFieldStyles =
  'grid gap-3 [&_section]:rounded-xl [&_section]:border [&_section]:border-[var(--gl)] [&_section]:bg-[#fffdf9] [&_section]:p-3 [&_select]:w-full [&_select]:rounded-lg [&_select]:border [&_select]:border-[var(--gl)] [&_select]:bg-[#fffdf9] [&_select]:px-2.5 [&_select]:py-2 [&_textarea]:min-h-[66px] [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:border-[var(--gl)] [&_textarea]:bg-[#fffdf9] [&_textarea]:px-2.5 [&_textarea]:py-2 [&_small]:text-xs [&_small]:text-[var(--mg)]';

export const feedbackVisitLifetime = 4 * 60 * 60_000;

export function walkInFeedbackKey(token: string): string {
  return `qr-feedback:${token}:walk-in`;
}

export function FeedbackStars({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}): ReactElement {
  return (
    <div
      className="flex gap-2 text-[#a89c8d] [&_button]:grid [&_button]:min-h-9 [&_button]:min-w-[34px] [&_button]:place-items-center"
      role="group"
      aria-label={label}
    >
      {[1, 2, 3, 4, 5].map((score) => (
        <button
          key={score}
          type="button"
          aria-label={`${label}: ${score} of 5 stars`}
          aria-pressed={score === value}
          onClick={() => onChange(score)}
        >
          <Star
            aria-hidden
            size={24}
            className={score <= value ? 'fill-[#de9b26] stroke-[#de9b26]' : ''}
          />
        </button>
      ))}
    </div>
  );
}

export function FeedbackFields({
  config,
  onSend,
  pending = false,
  preview = false,
  initialRating = 0,
}: {
  config: QrFeedbackFormResponse;
  onSend?: (fields: Omit<QrFeedbackRequest, 'submissionId' | 'identity'>) => void;
  pending?: boolean;
  preview?: boolean;
  initialRating?: number;
}): ReactElement {
  const { form, captains } = config;
  const [rating, setRating] = useState(preview ? 4 : initialRating);
  const [criteria, setCriteria] = useState<Record<string, number>>({});
  const [selectedCaptain, setSelectedCaptain] = useState<string>();
  const [captainRating, setCaptainRating] = useState(0);
  const [captainNote, setCaptainNote] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const captain = selectedCaptain ?? config.defaultCaptainId ?? '';

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!rating) return setError('Choose an overall rating to continue.');
    if (captainRating && !captain) return setError('Choose the captain you rated.');
    setError('');
    onSend?.({
      rating,
      criteria: form.criteria.flatMap(({ id, enabled }) => {
        const score = criteria[id];
        return enabled && score ? [{ id, rating: score }] : [];
      }),
      captainUserId: form.captainEnabled && captain && captainRating ? captain : undefined,
      captainRating: form.captainEnabled && captain && captainRating ? captainRating : undefined,
      captainNote:
        form.captainEnabled && form.captainNoteEnabled && captainRating ? captainNote : undefined,
      comment: form.commentEnabled ? comment : undefined,
    });
  }

  return (
    <form className={feedbackFieldStyles} onSubmit={submit}>
      <section>
        <strong>
          {form.overallLabel} <span className="text-[#a13e20]">*</span>
        </strong>
        <div className="mt-1 [&_[role=group]]:justify-between">
          <FeedbackStars label={form.overallLabel} value={rating} onChange={setRating} />
        </div>
        <div className="flex items-center justify-between gap-1.5 text-xs text-[var(--mg)]">
          <span>Poor</span>
          <span>Excellent</span>
        </div>
      </section>
      {form.captainEnabled && (
        <section>
          <label className="grid gap-2">
            Rate your captain
            <select
              value={captain}
              onChange={(event) => {
                setSelectedCaptain(event.target.value);
                setCaptainRating(0);
              }}
            >
              <option value="">Select a captain</option>
              {captains.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <FeedbackStars label="Captain rating" value={captainRating} onChange={setCaptainRating} />
          {form.captainNoteEnabled && (
            <textarea
              aria-label="Captain note"
              placeholder="Add a note about your captain"
              value={captainNote}
              maxLength={QR_FEEDBACK_COMMENT_MAX}
              onChange={(event) => setCaptainNote(event.target.value)}
            />
          )}
        </section>
      )}
      {form.criteria.some(({ enabled }) => enabled) && (
        <section>
          <strong>Rate the details</strong>
          {form.criteria
            .filter(({ enabled }) => enabled)
            .map(({ id, label }) => (
              <div
                className="mt-1.5 flex items-center justify-between gap-1.5 border-t border-[var(--gl)] [&_[role=group]]:gap-0.5 [&_button]:!min-w-7 [&_svg]:w-[17px]"
                key={id}
              >
                <span>{label}</span>
                <FeedbackStars
                  label={label}
                  value={criteria[id] ?? 0}
                  onChange={(value) => setCriteria({ ...criteria, [id]: value })}
                />
              </div>
            ))}
        </section>
      )}
      {form.commentEnabled && (
        <label className="grid gap-2">
          {form.commentLabel} <small>Optional</small>
          <textarea
            placeholder="What could we do better?"
            value={comment}
            maxLength={QR_FEEDBACK_COMMENT_MAX}
            onChange={(event) => setComment(event.target.value)}
          />
          <small className="self-end">
            {comment.length}/{QR_FEEDBACK_COMMENT_MAX}
          </small>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="gb" type="submit" disabled={pending || preview}>
        {pending ? 'Sending…' : 'Send feedback'}
      </button>
    </form>
  );
}

export default function GuestFeedback({
  token,
  identity,
  variant = 'button',
}: {
  token: string;
  identity?: QrGuestIdentity;
  variant?: 'button' | 'intent' | 'inline';
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [guest, setGuest] = useState<QrGuestIdentity>();
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [initialRating, setInitialRating] = useState(0);
  const secret = useGuestSecret(token);
  const submissionId = useRef<string | null>(null);
  const visit = secret ? readGuest(token)?.sessionId : undefined;
  const visitKey = visit ? `qr-feedback:${token}:${visit}` : walkInFeedbackKey(token);
  useEffect(() => {
    try {
      const submittedAt = Number(sessionStorage.getItem(visitKey));
      setSent(
        submittedAt > 0 && (Boolean(visit) || Date.now() - submittedAt < feedbackVisitLifetime),
      );
    } catch {
      /* Storage can be disabled. */
    }
  }, [visit, visitKey]);
  const form = useQuery({
    queryKey: ['qr-feedback-form', token],
    queryFn: async () =>
      qrFeedbackFormResponseSchema.parse((await guestApi.get(`/qr/${token}/feedback/form`)).data),
    enabled: open && Boolean(secret || identity || guest),
  });
  const submission = useMutation({
    mutationFn: async (fields: Omit<QrFeedbackRequest, 'submissionId' | 'identity'>) => {
      submissionId.current ??= crypto.randomUUID();
      return okResponseSchema.parse(
        (
          await guestApi.post(
            `/qr/${token}/feedback`,
            {
              ...fields,
              submissionId: submissionId.current,
              identity: secret ? undefined : (identity ?? guest),
            },
            { headers: secret ? { [GUEST_SECRET_HEADER]: secret } : undefined },
          )
        ).data,
      );
    },
    onSuccess: () => {
      setSent(true);
      setOpen(false);
      try {
        sessionStorage.setItem(visitKey, String(Date.now()));
      } catch {
        /* Storage can be disabled. */
      }
    },
    onError: (cause) => {
      setError(guestErrorMessage(cause));
    },
  });

  function begin(score = 0): void {
    setInitialRating(score);
    const profile = readProfile();
    setName(profile?.name ?? '');
    setPhone(profile?.phone ?? '');
    setError('');
    setOpen(true);
  }

  function identify(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const parsed = qrGuestIdentitySchema.safeParse({ name, phone });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check your details.');
    setError('');
    setGuest(parsed.data);
  }

  return (
    <>
      {sent ? (
        <div
          className="flex items-center gap-2 rounded-[10px] bg-[#e4f5eb] px-3 py-2.5 text-[#065b40]"
          role="status"
        >
          <Check size={18} /> Feedback submitted
        </div>
      ) : variant === 'inline' ? (
        <section className="grid gap-1 rounded-xl border border-[var(--gl)] bg-[#fffdf9] p-3 [&_h2]:text-[23px] [&_p]:text-[var(--mg)]">
          <h2 className="fr">How was your experience?</h2>
          <p>Share your thoughts with the restaurant.</p>
          <FeedbackStars label="Leave feedback" value={0} onChange={begin} />
          <div className="flex justify-between text-xs text-[var(--mg)]">
            <span>Poor</span>
            <span>Excellent</span>
          </div>
        </section>
      ) : (
        <button
          type="button"
          className={
            variant === 'intent'
              ? 'flex items-center gap-3 rounded-xl !border !border-[var(--gl)] !bg-[#fffdf9] !p-[15px] text-left [&_span]:grid [&_small]:text-xs'
              : 'gb o'
          }
          onClick={() => begin()}
        >
          <MessageSquare size={20} aria-hidden />{' '}
          {variant === 'intent' ? (
            <span>
              <strong>Leave Feedback</strong>
              <small>Tell us about your visit</small>
            </span>
          ) : (
            'Leave feedback'
          )}
        </button>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!submission.isPending) setOpen(next);
        }}
      >
        <DialogContent
          className="qrg !fixed !top-auto bottom-0 !m-0 !min-h-0 max-h-[94dvh] !max-w-[440px] !translate-y-0 gap-3 overflow-y-auto !rounded-t-[20px] !rounded-b-none border-[var(--gl)] !p-5 [--font-guest-body:DM_Sans] [--font-guest-display:Fraunces]"
          showCloseButton={!submission.isPending}
        >
          <DialogTitle className="fr pr-8 text-[26px]">
            {secret || identity || guest ? 'Rate your visit' : 'Tell us who you are'}
          </DialogTitle>
          <DialogDescription>
            {secret || identity || guest
              ? 'Help us make your next visit even better.'
              : 'Enter your name and phone number to leave feedback.'}
          </DialogDescription>
          {!secret && !identity && !guest ? (
            <form className={feedbackFieldStyles} onSubmit={identify} noValidate>
              <label className="grid gap-2">
                Your name
                <input
                  className="gfield"
                  autoComplete="given-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="grid gap-2">
                Phone number
                <input
                  className="gfield"
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
              </label>
              <button className="gb" type="submit">
                Continue
              </button>
            </form>
          ) : form.data ? (
            <FeedbackFields
              config={form.data}
              initialRating={initialRating}
              onSend={(fields) => {
                setError('');
                submission.mutate(fields);
              }}
              pending={submission.isPending}
            />
          ) : form.isError ? (
            <button type="button" className="gb o" onClick={() => void form.refetch()}>
              Couldn’t load the form. Retry
            </button>
          ) : (
            <p role="status">Loading feedback form…</p>
          )}
          {error && (
            <p role="alert" className="text-[#a13e20]">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
