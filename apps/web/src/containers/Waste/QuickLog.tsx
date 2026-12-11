'use client';

import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { Camera, ChevronLeft, ChevronRight, Lock, Search, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import useMediaQuery from '@/hooks/useMediaQuery';
import { useItemVoid } from '@/services/api/requests/voids';

import DesktopLog from './DesktopLog';
import PhotoSourceMenu, { useCanTakePicture } from './PhotoSourceMenu';
import useWasteLogForm, { type WasteLogForm } from './useWasteLogForm';
import {
  EstimateNotice,
  PortionField,
  QuantityField,
  ReasonField,
  ResultSummary,
  SubmitButton,
} from './waste-log-parts';
import { rupees } from './waste-ui';

function Progress({ step }: { step: number }): ReactElement {
  return (
    <div className="flex gap-1.5 px-4 pt-3" aria-hidden>
      {[1, 2, 3, 4].map((index) => (
        <div
          key={index}
          className={cn(
            'h-1 flex-1 rounded-full',
            index <= step ? 'bg-neutral-900' : 'bg-neutral-200',
          )}
        />
      ))}
    </div>
  );
}

function StepHeader({ title, onBack }: { title: string; onBack: () => void }): ReactElement {
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 border-b px-1.5">
      <Button variant="ghost" size="icon-lg" aria-label="Back" onClick={onBack}>
        <ChevronLeft className="size-5" aria-hidden />
      </Button>
      <h1 className="text-base font-semibold">{title}</h1>
    </div>
  );
}

/** Log waste: one page on PC, camera-first steps on phones and tablets. */
export default function QuickLog(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.WASTE_LOG]);
  const desktop = useMediaQuery('(min-width: 1024px)');
  // REST-115: "Log as waste" from a void resolution arrives with ?void=<id>.
  const voidId = useSearchParams().get('void');
  const fromVoid = useItemVoid(allowed ? voidId : null);
  const form = useWasteLogForm({
    enabled: allowed,
    estimating: (step) => desktop || step === 'details',
    fromVoid: fromVoid.data?.resolutionStatus === 'PENDING_RESOLUTION' ? fromVoid.data : null,
  });
  if (!allowed) return null;
  return desktop ? <DesktopLog form={form} /> : <PhoneLog form={form} />;
}

const shell =
  'mx-auto flex h-[calc(100dvh-3.5rem)] w-full max-w-md flex-col bg-background md:my-4 md:h-[calc(100dvh-4rem)] md:rounded-xl md:border';

function PhoneLog({ form }: { form: WasteLogForm }): ReactElement | null {
  const router = useRouter();
  const canTakePicture = useCanTakePicture();
  const { step, photo, picked } = form;

  // ---- 1. Camera ------------------------------------------------------------
  if (step === 'camera') {
    return (
      <div
        className={cn(
          shell,
          'relative overflow-hidden bg-gradient-to-b from-neutral-800 to-neutral-950 text-white md:border-neutral-800',
        )}
      >
        <div className="flex items-center justify-between p-2">
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="Close"
            className="text-white hover:bg-white/10 hover:text-white"
            onClick={() =>
              router.push(form.fromVoid ? `/waste/voids/${form.fromVoid.id}` : '/waste')
            }
          >
            <X className="size-5" aria-hidden />
          </Button>
        </div>
        {form.fromVoid && (
          <div className="flex justify-center px-4">
            <span className="flex items-center gap-2 rounded-full bg-black/60 px-3.5 py-2 text-[13px] font-medium">
              <Lock className="size-3.5" aria-hidden />
              {form.fromVoid.itemName} · {form.fromVoid.quantity} × · {form.fromVoid.kotNumber} ·{' '}
              {form.fromVoid.tableNumber}
            </span>
          </div>
        )}
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-8">
          <div className="flex aspect-[4/5] w-full max-w-xs items-center justify-center rounded-2xl border-2 border-white/70 p-8 text-center text-[15px] font-medium">
            {form.preparing
              ? 'Preparing photo…'
              : form.fromVoid
                ? 'Frame the wasted dish so it is clearly visible'
                : canTakePicture
                  ? 'Frame the waste so it is clearly visible'
                  : 'Upload a clear photo of the waste'}
          </div>
          {form.photoError && (
            <p role="alert" className="rounded-md bg-red-500/20 px-3 py-2 text-sm text-red-100">
              {form.photoError}
            </p>
          )}
        </div>
        <div className="flex flex-col items-center gap-2.5 bg-black/60 pt-5 pb-8">
          <div className="flex size-[76px] items-center justify-center rounded-full border-4 border-white">
            <PhotoSourceMenu
              side="top"
              align="center"
              onFile={(file) => void form.onPhoto(file)}
              trigger={
                <button
                  type="button"
                  aria-label={canTakePicture ? 'Take or upload a photo' : 'Upload a photo'}
                  disabled={form.preparing}
                  className="size-[58px] rounded-full bg-white outline-none focus-visible:ring-4 focus-visible:ring-white/50 disabled:opacity-60"
                />
              }
            />
          </div>
          <p className="text-xs text-neutral-200">A photo is required for every waste log</p>
        </div>
      </div>
    );
  }

  // ---- 4. Result ------------------------------------------------------------
  if (step === 'result' && form.result) {
    return (
      <div className={shell}>
        <div className="flex h-14 shrink-0 items-center border-b px-4">
          <h1 className="text-base font-semibold">Logged</h1>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          <ResultSummary result={form.result} />
        </div>
        <div className="flex shrink-0 flex-col gap-2 border-t p-4">
          <PhotoSourceMenu
            side="top"
            align="center"
            onFile={(file) => {
              form.reset();
              void form.onPhoto(file, 'item');
            }}
            trigger={
              <Button size="lg" className="h-12 w-full">
                <Camera aria-hidden /> Log another
              </Button>
            }
          />
          <Button
            size="lg"
            variant="outline"
            className="h-12 w-full"
            onClick={() => router.push(form.fromVoid ? '/waste/voids' : '/waste')}
          >
            Done
          </Button>
        </div>
      </div>
    );
  }

  // ---- 2. What was wasted? ----------------------------------------------------
  if (step === 'item') {
    const query = form.search.trim().toLowerCase();
    const shown = query
      ? form.catalog.filter((entry) => entry.name.toLowerCase().includes(query)).slice(0, 40)
      : (() => {
          const frequent = form.catalog
            .filter((entry) => entry.recent > 0)
            .sort((a, b) => b.recent - a.recent);
          return (frequent.length ? frequent : form.catalog).slice(0, 12);
        })();
    return (
      <div className={shell}>
        <StepHeader title="What was wasted?" onBack={() => form.setStep('camera')} />
        <Progress step={2} />
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
          <div className="flex items-center gap-3">
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element -- local preview
              <img src={photo.url} alt="Waste photo" className="size-14 rounded-md object-cover" />
            )}
            <div>
              <div className="text-sm font-medium">Photo added</div>
              <PhotoSourceMenu
                align="start"
                onFile={(file) => void form.onPhoto(file)}
                trigger={
                  <button type="button" className="text-sm text-muted-foreground underline">
                    Retake
                  </button>
                }
              />
            </div>
          </div>
          <label className="relative block">
            <span className="sr-only">Search dishes and ingredients</span>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={form.search}
              onChange={(event) => form.setSearch(event.target.value)}
              placeholder="Search dishes and ingredients"
              className="h-11 pl-9 text-base"
            />
          </label>
          <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {query
              ? 'Results'
              : form.catalog.some((entry) => entry.recent > 0)
                ? 'Frequent'
                : 'Dishes and ingredients'}
          </h2>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {form.options.isLoading && (
              <li className="py-4 text-sm text-muted-foreground">Loading…</li>
            )}
            {!form.options.isLoading && shown.length === 0 && (
              <li className="py-4 text-sm text-muted-foreground">
                Nothing matches “{form.search}”.
              </li>
            )}
            {shown.map((entry) => (
              <li key={entry.key} className="border-b">
                <button
                  type="button"
                  disabled={Boolean(entry.disabled)}
                  onClick={() => form.pick(entry.pick)}
                  className="flex min-h-[60px] w-full items-center gap-3 py-2 text-left outline-none focus-visible:bg-muted disabled:opacity-60"
                >
                  <div
                    className="size-10 shrink-0 rounded-md bg-gradient-to-br from-neutral-200 to-neutral-100"
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{entry.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {entry.disabled ?? entry.detail}
                    </div>
                  </div>
                  {!entry.disabled && (
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  // ---- 3. How much and why? ---------------------------------------------------
  if (!picked) return null;
  const isDish = picked.kind === 'DISH';
  if (form.fromVoid) return <VoidDetails form={form} />;
  return (
    <div className={shell}>
      <StepHeader title="How much and why?" onBack={() => form.setStep('item')} />
      <ContextualHelp topic="Waste quantity and reason">
        {
          'Enter the quantity actually wasted and choose the reason so it appears in the right reporting category.'
        }
      </ContextualHelp>
      <Progress step={3} />
      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        <div className="flex items-center gap-3">
          {photo && (
            // eslint-disable-next-line @next/next/no-img-element -- local preview
            <img src={photo.url} alt="Waste photo" className="size-12 rounded-md object-cover" />
          )}
          <div className="min-w-0">
            <div className="truncate text-base font-semibold">
              {isDish ? picked.dish.name : picked.ingredient.name}
            </div>
            <div className="text-xs text-muted-foreground">
              {isDish
                ? `Dish${picked.dish.portionCost ? ` · ${rupees(picked.dish.portionCost)} a portion` : ''}`
                : `Ingredient · ${Number(picked.ingredient.currentStock) < 0 ? 'stock below zero' : 'in stock'}`}
            </div>
          </div>
        </div>
        <PortionField form={form} />
        <QuantityField form={form} />
        <ReasonField form={form} />
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t p-4">
        <EstimateNotice form={form} />
        {form.submitError && (
          <p role="alert" className="text-sm text-destructive">
            {form.submitError}
          </p>
        )}
        <SubmitButton form={form} />
        {!photo && (
          <PhotoSourceMenu
            side="top"
            align="center"
            onFile={(file) => void form.onPhoto(file)}
            trigger={
              <Button variant="outline">
                <Camera aria-hidden /> Add the photo
              </Button>
            }
          />
        )}
      </div>
    </div>
  );
}

/** Details of a voided dish being logged: dish and quantity are fixed by the void (REST-115). */
function VoidDetails({ form }: { form: WasteLogForm }): ReactElement | null {
  const router = useRouter();
  const entry = form.fromVoid;
  if (!entry) return null;
  const at = new Date(entry.voidedAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const rows: [string, string, string?][] = [
    ['Dish', entry.itemName, 'From voided item'],
    ['Quantity', `${entry.quantity} portion${entry.quantity === 1 ? '' : 's'}`],
    [
      'Source',
      `${entry.kotNumber} · Table ${entry.tableNumber}`,
      `Voided ${at} by ${entry.voidedBy.name}`,
    ],
  ];
  return (
    <div className={shell}>
      <StepHeader title="Log waste" onBack={() => router.push(`/waste/voids/${entry.id}`)} />
      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        <div className="flex items-center gap-3">
          {form.photo && (
            // eslint-disable-next-line @next/next/no-img-element -- local preview
            <img
              src={form.photo.url}
              alt="Waste photo"
              className="size-14 rounded-md object-cover"
            />
          )}
          <div>
            <div className="text-sm font-medium">Photo added</div>
            <PhotoSourceMenu
              align="start"
              onFile={(file) => void form.onPhoto(file, 'details')}
              trigger={
                <button type="button" className="text-sm text-muted-foreground underline">
                  Retake
                </button>
              }
            />
          </div>
        </div>
        <dl className="divide-y rounded-[10px] border">
          {rows.map(([label, value, hint]) => (
            <div key={label} className="flex items-start justify-between gap-3 px-3.5 py-3">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-right">
                <div className="text-sm font-medium">{value}</div>
                {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
              </dd>
            </div>
          ))}
        </dl>
        <ReasonField form={form} />
        <p className="rounded-[10px] border border-blue-200 bg-blue-50 px-3.5 py-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          Stock was already deducted when this was sent. Logging waste will not deduct it again.
        </p>
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t p-4">
        {form.submitError && (
          <p role="alert" className="text-sm text-destructive">
            {form.submitError}
          </p>
        )}
        <SubmitButton form={form} />
      </div>
    </div>
  );
}
