'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { type DemoRequest, demoRequestSchema } from '@rms/api-contract';
import { AnimatePresence, useReducedMotion } from 'motion/react';
import * as motion from 'motion/react-client';
import Link from 'next/link';
import { type ReactElement, type ReactNode, useState } from 'react';
import { Controller, type FieldPath, useForm } from 'react-hook-form';

import BrandMark from '@/components/auth/BrandMark';
import { PhoneInput } from '@/components/ui/phone-input';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCreateDemoRequest } from '@/services/api/requests/demo-requests';

import KitchenTicket, { type TicketData, type TicketField } from './KitchenTicket';

const DISPLAY = "Fraunces, Georgia, 'Times New Roman', serif";
const MUTED = 'text-[#fffbf5]/70';
const INPUT =
  'h-12 w-full rounded-xl border border-white/16 bg-white/5 px-4 text-[15px] text-[#fffbf5] outline-none transition placeholder:text-[#fffbf5]/55 focus:border-[#f59e0b] focus:bg-white/8 focus:ring-4 focus:ring-[#f59e0b]/15 disabled:opacity-60 aria-[invalid=true]:border-red-400';

const COURSES = [
  { title: 'Starter', hint: 'You' },
  { title: 'Main', hint: 'Your restaurant' },
  { title: 'Dessert', hint: 'Anything else' },
] as const;

const STEP_FIELDS: FieldPath<DemoRequest>[][] = [
  ['name', 'email', 'phone'],
  ['restaurantName', 'city', 'outletCount'],
  ['message'],
];

const NEXT_STEPS = [
  ['01 · RECEIVED', 'Your ticket lands straight on our pass.'],
  ['02 · WE REACH OUT', 'Within one business day, we find a time that suits you.'],
  ['03 · YOUR WALKTHROUGH', 'Floor, kitchen, bar and billing, shown on your kind of restaurant.'],
] as const;

function Check({ className }: { className?: string }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 12l5 5 9-10" />
    </svg>
  );
}

function Labeled({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className={`text-[13px] ${MUTED}`}>
        {label}
      </label>
      {children}
      {error && (
        <p role="alert" className="text-[13px] text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function Course({
  n,
  title,
  hint,
  state,
}: {
  n: number;
  title: string;
  hint: string;
  state: 'done' | 'on' | 'off';
}): ReactElement {
  const dot =
    state === 'done'
      ? 'border-[#f59e0b] bg-[#f59e0b] text-[#1c1410]'
      : state === 'on'
        ? 'border-[#f59e0b] text-[#f59e0b]'
        : 'border-white/20 text-[#fffbf5]/55';
  return (
    <li
      className="flex flex-1 items-center gap-3"
      aria-current={state === 'on' ? 'step' : undefined}
    >
      <span
        className={`flex size-[30px] flex-none items-center justify-center rounded-full border-[1.5px] text-[13px] font-bold ${dot}`}
      >
        {state === 'done' ? <Check className="size-3.5" /> : n}
      </span>
      <span className="hidden leading-tight sm:block">
        <span
          className={`block text-sm font-semibold ${state === 'off' ? 'text-[#fffbf5]/60' : 'text-[#fffbf5]'}`}
        >
          {title}
        </span>
        <span className="block text-xs text-[#fffbf5]/55">{hint}</span>
      </span>
    </li>
  );
}

/**
 * "Book a demo" lead page (REST-129). The form is three short "courses" and a kitchen order ticket
 * on the pass fills in live as the visitor types. Same schema, endpoint and honeypot as the shared
 * `DemoRequestForm` used by the landing-page modal.
 */
export default function DemoStudio(): ReactElement {
  const reduce = useReducedMotion();
  const request = useCreateDemoRequest();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [active, setActive] = useState<TicketField | null>(null);

  const form = useForm<DemoRequest>({
    resolver: zodResolver(demoRequestSchema),
    defaultValues: {
      name: '',
      email: '',
      phone: '',
      restaurantName: '',
      city: '',
      outletCount: 1,
      message: '',
      website: '',
    },
  });
  const { errors } = form.formState;
  const values = form.watch();
  const sent = request.isSuccess;

  const ticket: TicketData = {
    name: values.name ?? '',
    restaurantName: values.restaurantName ?? '',
    city: values.city ?? '',
    outletCount: values.outletCount,
    phone: values.phone ?? '',
    email: values.email ?? '',
    message: values.message ?? '',
  };

  const bind = (name: TicketField, valueAsNumber = false) => ({
    ...form.register(name, {
      valueAsNumber,
      onBlur: () => setActive((a) => (a === name ? null : a)),
    }),
    onFocus: () => setActive(name),
    id: `demo-${name}`,
    disabled: request.isPending,
    'aria-invalid': Boolean(errors[name]),
  });

  const goNext = async (): Promise<void> => {
    if (await form.trigger(STEP_FIELDS[step])) {
      setDir(1);
      setStep((s) => Math.min(s + 1, 2));
    }
  };
  const goBack = (): void => {
    setDir(-1);
    setStep((s) => Math.max(s - 1, 0));
  };
  const setOutlets = (n: number): void =>
    form.setValue('outletCount', Math.max(1, n), { shouldValidate: true, shouldDirty: true });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (step < 2) {
      void goNext();
      return;
    }
    void form.handleSubmit((input) => request.mutate(input))(event);
  };

  const slide = reduce ? 0 : 28;

  return (
    <div
      className="min-h-svh text-[#fffbf5]"
      style={{
        background:
          'radial-gradient(900px 600px at 78% 8%, rgba(180,83,9,.38), transparent 60%), radial-gradient(circle at 1.5px 1.5px, rgba(255,251,245,.07) 1.1px, transparent 1.2px) 0 0 / 28px 28px, #140e0b',
      }}
    >
      <header className="flex items-center justify-between px-6 py-7 md:px-16">
        <Link href="/" className="flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <span className="text-xl font-semibold">Restro</span>
        </Link>
        <p className={`text-sm ${MUTED}`}>
          Already a customer?{' '}
          <Link
            href="/auth/login"
            className="font-medium text-[#fffbf5] underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </p>
      </header>

      <div className="mx-auto grid max-w-[1440px] items-start gap-12 px-6 pt-6 md:px-16 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)] lg:gap-16">
        <div className="flex flex-col gap-7">
          {sent ? (
            <div role="status" className="flex flex-col gap-8">
              <p className="inline-flex items-center gap-2.5 self-start rounded-full border border-green-400/40 bg-green-500/10 px-3.5 py-2 text-[13px] text-green-300">
                <span className="size-2 rounded-full bg-green-500" /> Order received
              </p>
              <h1
                className="m-0 text-[clamp(44px,6vw,76px)] leading-none font-semibold tracking-[-0.03em]"
                style={{ fontFamily: DISPLAY }}
              >
                You&apos;re <em className="text-[#f59e0b]">on the pass.</em>
              </h1>
              <p className={`max-w-[520px] text-lg leading-relaxed ${MUTED}`}>
                Thanks, we&apos;ve got your request. Someone from our team will reach out within one
                business day to set up your demo.
              </p>
              <ol className="flex flex-col gap-5 rounded-3xl border border-white/14 bg-white/[0.045] p-7">
                {[
                  ['Request received', 'Your ticket is on the rail', true],
                  ['We reach out', 'Within one business day, to find a time that suits you', false],
                  ['Your walkthrough', 'Floor, kitchen, bar, billing and Restro AI, live', false],
                ].map(([title, text, done]) => (
                  <li key={String(title)} className="flex items-start gap-4">
                    <span
                      className={`flex size-7 flex-none items-center justify-center rounded-full ${
                        done ? 'bg-green-600 text-[#fffbf5]' : 'border-[1.5px] border-white/25'
                      }`}
                    >
                      {done && <Check className="size-3.5" />}
                    </span>
                    <span className="leading-snug">
                      <span className="block text-base font-semibold">{String(title)}</span>
                      <span className={`block text-sm ${MUTED}`}>{String(text)}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <Link href="/" className="self-start text-[15px] font-medium hover:underline">
                ← Back to home
              </Link>
            </div>
          ) : (
            <>
              <p
                className={`inline-flex items-center gap-2.5 self-start rounded-full border border-white/14 bg-white/[0.04] px-3.5 py-2 text-[13px] ${MUTED}`}
              >
                <span className="size-2 rounded-full bg-[#f59e0b]" />
                Live walkthrough · we reply within one business day
              </p>
              <h1
                className="m-0 text-[clamp(44px,6vw,76px)] leading-none font-semibold tracking-[-0.03em]"
                style={{ fontFamily: DISPLAY }}
              >
                Let&apos;s fire your <em className="text-[#f59e0b]">first table.</em>
              </h1>
              <p className={`max-w-[520px] text-lg leading-relaxed ${MUTED}`}>
                Three quick courses and our team will walk you through floor, kitchen, bar and
                billing, with Restro AI watching every table beside you.
              </p>

              <ol className="flex items-center gap-3" aria-label="Form steps">
                {COURSES.map((c, i) => (
                  <Fragment3 key={c.title} last={i === COURSES.length - 1}>
                    <Course
                      n={i + 1}
                      title={c.title}
                      hint={c.hint}
                      state={i < step ? 'done' : i === step ? 'on' : 'off'}
                    />
                  </Fragment3>
                ))}
              </ol>

              <form
                onSubmit={onSubmit}
                noValidate
                className="relative flex flex-col gap-5 overflow-hidden rounded-3xl border border-white/14 bg-white/[0.045] p-7 shadow-[0_40px_80px_-40px_rgba(0,0,0,.8)]"
              >
                <AnimatePresence mode="wait" initial={false} custom={dir}>
                  <motion.div
                    key={step}
                    className="flex flex-col gap-5"
                    initial={{ opacity: 0, x: dir * slide }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -dir * slide }}
                    transition={{ duration: 0.22 }}
                  >
                    {step === 0 && (
                      <>
                        <Labeled id="demo-name" label="Your name" error={errors.name?.message}>
                          <input
                            type="text"
                            autoComplete="name"
                            className={INPUT}
                            {...bind('name')}
                          />
                        </Labeled>
                        <Labeled id="demo-email" label="Work email" error={errors.email?.message}>
                          <input
                            type="email"
                            autoComplete="email"
                            className={INPUT}
                            {...bind('email')}
                          />
                        </Labeled>
                        <Labeled id="demo-phone" label="Phone" error={errors.phone?.message}>
                          <Controller
                            name="phone"
                            control={form.control}
                            render={({ field }) => (
                              <PhoneInput
                                id="demo-phone"
                                autoComplete="tel-national"
                                inputClassName={INPUT}
                                countryClassName="h-12 rounded-xl border-white/16 bg-white/10 px-4 text-[15px] text-[#fffbf5]/80"
                                aria-invalid={Boolean(errors.phone)}
                                value={field.value ?? ''}
                                onChange={field.onChange}
                                onFocus={() => setActive('phone')}
                                onBlur={() => {
                                  field.onBlur();
                                  setActive((a) => (a === 'phone' ? null : a));
                                }}
                              />
                            )}
                          />
                        </Labeled>
                      </>
                    )}
                    {step === 1 && (
                      <>
                        <Labeled
                          id="demo-restaurantName"
                          label="Restaurant name"
                          error={errors.restaurantName?.message}
                        >
                          <input
                            type="text"
                            autoComplete="organization"
                            className={INPUT}
                            {...bind('restaurantName')}
                          />
                        </Labeled>
                        <Labeled id="demo-city" label="City" error={errors.city?.message}>
                          <input
                            type="text"
                            autoComplete="address-level2"
                            className={INPUT}
                            {...bind('city')}
                          />
                        </Labeled>
                        <Labeled
                          id="demo-outletCount"
                          label="Number of outlets"
                          error={errors.outletCount?.message}
                        >
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label="Fewer outlets"
                              onClick={() => setOutlets((Number(values.outletCount) || 1) - 1)}
                              className="size-12 flex-none rounded-xl border border-white/16 bg-white/5 text-xl hover:bg-white/10 focus-visible:ring-4 focus-visible:ring-[#f59e0b]/30 focus-visible:outline-none"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              className={`${INPUT} text-center`}
                              {...bind('outletCount', true)}
                            />
                            <button
                              type="button"
                              aria-label="More outlets"
                              onClick={() => setOutlets((Number(values.outletCount) || 0) + 1)}
                              className="size-12 flex-none rounded-xl border border-white/16 bg-white/5 text-xl hover:bg-white/10 focus-visible:ring-4 focus-visible:ring-[#f59e0b]/30 focus-visible:outline-none"
                            >
                              +
                            </button>
                          </div>
                        </Labeled>
                      </>
                    )}
                    {step === 2 && (
                      <Labeled
                        id="demo-message"
                        label="Anything we should know? (optional)"
                        error={errors.message?.message}
                      >
                        <textarea
                          rows={5}
                          className={`${INPUT} h-auto resize-none py-3 leading-relaxed`}
                          {...bind('message')}
                        />
                      </Labeled>
                    )}
                  </motion.div>
                </AnimatePresence>

                {/* Honeypot: off-screen (not display:none, which bots skip) and out of the tab order. */}
                <div
                  aria-hidden="true"
                  className="absolute -left-[9999px] h-px w-px overflow-hidden"
                >
                  <label htmlFor="demo-website">Website</label>
                  <input
                    id="demo-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    {...form.register('website')}
                  />
                </div>

                {request.isError && (
                  <p role="alert" className="text-sm text-red-300">
                    {getApiErrorMessage(
                      request.error,
                      "We couldn't send your request. Please try again.",
                    )}
                  </p>
                )}

                <div className="mt-1 flex items-center justify-between gap-4">
                  <span className="text-[13px] text-[#fffbf5]/55">
                    Step {step + 1} of 3 · about a minute
                  </span>
                  <div className="flex items-center gap-3">
                    {step > 0 && (
                      <button
                        type="button"
                        onClick={goBack}
                        disabled={request.isPending}
                        className="h-12 rounded-xl px-4 text-[15px] text-[#fffbf5]/80 hover:text-[#fffbf5] focus-visible:ring-4 focus-visible:ring-[#f59e0b]/30 focus-visible:outline-none"
                      >
                        Back
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={request.isPending}
                      className="h-12 rounded-xl bg-[#f59e0b] px-7 text-[15px] font-bold text-[#1c1410] transition hover:bg-[#fbbf24] focus-visible:ring-4 focus-visible:ring-[#f59e0b]/40 focus-visible:outline-none disabled:opacity-70"
                    >
                      {step < 2 ? 'Continue →' : request.isPending ? 'Sending…' : 'Book my demo'}
                    </button>
                  </div>
                </div>
              </form>
            </>
          )}
        </div>

        <div className="pt-2 pb-10 lg:pb-0">
          <KitchenTicket data={ticket} active={active} sent={sent} />
        </div>
      </div>

      <section
        aria-label="What happens next"
        className="mx-auto mt-16 grid max-w-[1312px] gap-8 border-t border-white/14 px-6 pt-8 pb-16 md:px-0 lg:mt-24 lg:grid-cols-3"
      >
        {NEXT_STEPS.map(([label, text]) => (
          <div key={label}>
            <p className="text-xs tracking-[0.2em] text-[#f59e0b]">{label}</p>
            <p className={`mt-2 text-[15px] leading-relaxed ${MUTED}`}>{text}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

/** A stepper item plus the connector line after it (none after the last). */
function Fragment3({ children, last }: { children: ReactNode; last: boolean }): ReactElement {
  return (
    <>
      {children}
      {!last && <li aria-hidden="true" className="h-px w-7 flex-none bg-white/20" />}
    </>
  );
}
