'use client';

import {
  type LossCaseCause,
  type LossCaseDetail,
  type LossCaseStep,
  VOID_RESTRICTION_DAYS,
} from '@rms/api-contract';
import { cn } from 'cn';
import { Check, ExternalLink, Plus, RotateCcw, X } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';
import {
  useAssignLossCase,
  useLossCaseAction,
  useUpdateLossCaseStatus,
} from '@/services/api/requests/loss';

import { shortDate } from './loss-ui';

export const CAUSE_LABELS: Record<LossCaseCause, string> = {
  STAFF_MISUSE: 'Staff misuse',
  WASTE_NOT_LOGGED: 'Waste not logged',
  COUNT_ERROR: 'Count or unit error',
  SUPPLIER_SHORT: 'Supplier short',
  RECIPE_WRONG: 'Recipe quantity wrong',
  UNEXPLAINED: 'Couldn’t explain',
};

type Props = {
  detail: LossCaseDetail;
  canManage: boolean;
  viewerId: string | null;
  staff: { id: string; name: string }[];
};

/** The case file's right rail: who owns it, what to do next, how to close it, where to fix it. */
export default function CaseActionRail({
  detail,
  canManage,
  viewerId,
  staff,
}: Props): ReactElement {
  const closed = detail.status === 'RESOLVED' || detail.status === 'DISMISSED';
  return (
    <div className="flex flex-col gap-4">
      <AssigneeCard detail={detail} canManage={canManage} viewerId={viewerId} staff={staff} />
      <NextSteps detail={detail} canManage={canManage && !closed} />
      {closed ? (
        <ClosedCard detail={detail} canManage={canManage} />
      ) : (
        canManage && <CloseCard detail={detail} />
      )}
      <FixItLinks detail={detail} />
    </div>
  );
}

const card = 'rounded-lg border bg-card p-4';

function AssigneeCard({ detail, canManage, viewerId, staff }: Props): ReactElement {
  const assign = useAssignLossCase();
  const options = new Map(staff.map((s) => [s.id, s.name]));
  if (detail.assignee) options.set(detail.assignee.id, detail.assignee.name);
  const mine = detail.assignee && detail.assignee.id === viewerId;

  return (
    <section className={card} aria-label="Who is looking into this">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Who’s looking into this</p>
          <p className="truncate font-semibold">
            {mine ? 'You' : (detail.assignee?.name ?? 'Nobody yet')}
          </p>
        </div>
        {canManage && viewerId && !mine && (
          <Button
            type="button"
            size="sm"
            disabled={assign.isPending}
            onClick={() => assign.mutate({ id: detail.id, input: { assigneeId: viewerId } })}
          >
            Assign to me
          </Button>
        )}
      </div>
      {canManage && options.size > 0 && (
        <TomSelect
          aria-label="Assign to someone else"
          value={detail.assignee?.id ?? ''}
          disabled={assign.isPending}
          onChange={(e) =>
            assign.mutate({ id: detail.id, input: { assigneeId: e.target.value || null } })
          }
          className="mt-3 h-9 text-sm"
        >
          <TomSelectOption value="">Nobody</TomSelectOption>
          {[...options.entries()].map(([id, name]) => (
            <TomSelectOption key={id} value={id}>
              {name}
            </TomSelectOption>
          ))}
        </TomSelect>
      )}
    </section>
  );
}

function NextSteps({
  detail,
  canManage,
}: {
  detail: LossCaseDetail;
  canManage: boolean;
}): ReactElement {
  const steps = detail.briefing?.steps ?? basicSteps(detail);
  const custom = detail.actions.custom ?? [];
  const total = steps.length + custom.length;
  const done = steps.filter((s) => s.done).length + custom.filter((s) => s.done).length;

  return (
    <section className={card} aria-labelledby="next-steps-title">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="next-steps-title" className="text-[15px] font-semibold">
          What to do next
        </h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {done} of {total} done
        </span>
      </div>
      <div
        className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label="Steps done"
      >
        <div
          className="h-full bg-primary transition-[width]"
          style={{ width: `${total ? (done / total) * 100 : 0}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        In this order: rule out a counting mistake first, then follow the lead.
      </p>
      <ol className="mt-1">
        {steps.map((step) => (
          <StepRow key={step.key} step={step} detail={detail} canManage={canManage} />
        ))}
        {custom.map((step) => (
          <CustomStepRow key={step.id} step={step} caseId={detail.id} canManage={canManage} />
        ))}
      </ol>
      {canManage && <AddStep caseId={detail.id} />}
    </section>
  );
}

/** Without the explanation (still being written, or failed) only the count checks apply. */
function basicSteps(detail: LossCaseDetail): LossCaseStep[] {
  const name = detail.stockItem.name.toLowerCase();
  return [
    {
      key: 'recount',
      kind: 'RECOUNT',
      title: 'Rule out a counting mistake',
      why: `Recount ${name}. If the shelf matches the system, close the case as a count error.`,
      done: Boolean(detail.actions.recount),
      people: [],
    },
    {
      key: 'spot-count',
      kind: 'SPOT_COUNT',
      title: `Count ${name} daily for a week`,
      why: 'It shows on every count sheet as “Due today”, so a repeat shows up in days, not weeks.',
      done: Boolean(detail.actions.spotCount),
      people: [],
    },
  ];
}

function Tick({
  done,
  label,
  onToggle,
  disabled,
}: {
  done: boolean;
  label: string;
  onToggle?: () => void;
  disabled?: boolean;
}): ReactElement {
  const cls = cn(
    'mt-0.5 grid size-6 shrink-0 place-items-center rounded-md border-[1.5px]',
    done ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-foreground/30 bg-background',
  );
  if (!onToggle) {
    return (
      <span className={cls} aria-hidden>
        {done && <Check className="size-3.5" strokeWidth={3} />}
      </span>
    );
  }
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={cn(cls, 'disabled:opacity-60')}
    >
      {done && <Check className="size-3.5" strokeWidth={3} />}
    </button>
  );
}

function StepText({ step }: { step: { title: string; why: string; done: boolean } }): ReactElement {
  return (
    <>
      <p className={cn('font-semibold', step.done && 'text-muted-foreground line-through')}>
        {step.title}
      </p>
      <p className="mt-0.5 text-[13px] text-muted-foreground">{step.why}</p>
    </>
  );
}

function StepRow({
  step,
  detail,
  canManage,
}: {
  step: LossCaseStep;
  detail: LossCaseDetail;
  canManage: boolean;
}): ReactElement {
  const act = useLossCaseAction();
  const busy = act.isPending;
  const run = (input: Parameters<typeof act.mutate>[0]['input']) =>
    act.mutate({ id: detail.id, input });
  const { recount, spotCount } = detail.actions;

  return (
    <li className="flex gap-3 border-t py-3.5 first:border-t-0">
      <Tick
        done={step.done}
        label={`${step.done ? 'Mark not done' : 'Mark done'}: ${step.title}`}
        disabled={!canManage || busy}
        onToggle={
          step.kind === 'CHECK' && canManage
            ? () => run({ action: 'checklist', item: step.key, done: !step.done })
            : undefined
        }
      />
      <div className="min-w-0 flex-1">
        <StepText step={step} />

        {step.kind === 'RECOUNT' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {recount && (
              <Link
                href={`/inventory/stock-count/${recount.countId}`}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline"
              >
                Open recount sheet
                <ExternalLink className="size-3" aria-hidden />
              </Link>
            )}
            {canManage && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => run({ action: 'recount' })}
              >
                {recount ? 'Recount again' : 'Request recount'}
              </Button>
            )}
          </div>
        )}

        {step.kind === 'SPOT_COUNT' &&
          (spotCount ? (
            <p className="mt-1.5 text-[13px] font-medium">
              Due on every count sheet until {shortDate(`${spotCount.until}T00:00:00Z`)}
            </p>
          ) : (
            canManage && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                disabled={busy}
                onClick={() => run({ action: 'spot-count', days: 7 })}
              >
                Start daily count
              </Button>
            )
          ))}

        {step.kind === 'TALK' && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {step.people.map((person) => (
              <button
                key={person.id}
                type="button"
                role="checkbox"
                aria-checked={person.done}
                disabled={!canManage || busy}
                onClick={() =>
                  run({ action: 'checklist', item: 'talk', key: person.id, done: !person.done })
                }
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] disabled:cursor-default',
                  person.done
                    ? 'border-emerald-700/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                    : 'bg-background hover:bg-muted',
                )}
              >
                {person.done && <Check className="size-3.5" aria-hidden />}
                {person.done ? `Spoke to ${person.name}` : person.name}
              </button>
            ))}
          </div>
        )}

        {step.kind === 'RESTRICT' && (
          <RestrictControls step={step} detail={detail} canManage={canManage} />
        )}
      </div>
    </li>
  );
}

function RestrictControls({
  step,
  detail,
  canManage,
}: {
  step: LossCaseStep;
  detail: LossCaseDetail;
  canManage: boolean;
}): ReactElement {
  const act = useLossCaseAction();
  const [days, setDays] = useState<(typeof VOID_RESTRICTION_DAYS)[number]>(14);
  const [personId, setPersonId] = useState(step.people.find((p) => !p.done)?.id ?? '');
  const active = detail.voidRestrictions.filter((r) => r.active);
  const free = step.people.filter((p) => !active.some((r) => r.user.id === p.id));

  return (
    <div className="mt-2 space-y-2">
      {active.map((r) => (
        <div
          key={r.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-2.5 py-1.5 text-[13px]"
        >
          <span>
            <b>{r.user.name}</b>: tightened until {shortDate(r.until)}
          </span>
          {canManage && (
            <button
              type="button"
              disabled={act.isPending}
              onClick={() =>
                act.mutate({
                  id: detail.id,
                  input: { action: 'lift-restriction', restrictionId: r.id },
                })
              }
              className="text-[13px] text-muted-foreground underline hover:text-foreground"
            >
              Lift
            </button>
          )}
        </div>
      ))}
      {canManage && free.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {free.length > 1 && (
            <TomSelect
              aria-label="Whose voids to tighten"
              value={free.some((p) => p.id === personId) ? personId : free[0]!.id}
              onChange={(e) => setPersonId(e.target.value)}
              className="h-8 w-40 text-[13px] whitespace-nowrap"
            >
              {free.map((p) => (
                <TomSelectOption key={p.id} value={p.id}>
                  {p.name}
                </TomSelectOption>
              ))}
            </TomSelect>
          )}
          <div
            role="radiogroup"
            aria-label="For how long"
            className="inline-flex rounded-md border"
          >
            {VOID_RESTRICTION_DAYS.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={days === d}
                onClick={() => setDays(d)}
                className={cn(
                  'h-8 px-2.5 text-[13px] tabular-nums first:rounded-l-md last:rounded-r-md',
                  days === d ? 'bg-foreground text-background' : 'hover:bg-muted',
                )}
              >
                {d}d
              </button>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => {
              const target = free.some((p) => p.id === personId) ? personId : free[0]!.id;
              act.mutate({
                id: detail.id,
                input: { action: 'restrict-voids', userId: target, days },
              });
            }}
          >
            Tighten for {days} days
          </Button>
        </div>
      )}
    </div>
  );
}

function CustomStepRow({
  step,
  caseId,
  canManage,
}: {
  step: { id: string; text: string; done: boolean };
  caseId: string;
  canManage: boolean;
}): ReactElement {
  const act = useLossCaseAction();
  return (
    <li className="flex gap-3 border-t py-3.5">
      <Tick
        done={step.done}
        label={`${step.done ? 'Mark not done' : 'Mark done'}: ${step.text}`}
        disabled={!canManage || act.isPending}
        onToggle={
          canManage
            ? () =>
                act.mutate({
                  id: caseId,
                  input: { action: 'toggle-step', id: step.id, done: !step.done },
                })
            : undefined
        }
      />
      <p
        className={cn(
          'min-w-0 flex-1 pt-0.5 font-medium',
          step.done && 'text-muted-foreground line-through',
        )}
      >
        {step.text}
      </p>
      {canManage && (
        <button
          type="button"
          aria-label={`Remove step: ${step.text}`}
          disabled={act.isPending}
          onClick={() => act.mutate({ id: caseId, input: { action: 'remove-step', id: step.id } })}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </li>
  );
}

function AddStep({ caseId }: { caseId: string }): ReactElement {
  const act = useLossCaseAction();
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    act.mutate(
      { id: caseId, input: { action: 'add-step', text: trimmed } },
      { onSuccess: () => setText('') },
    );
  };
  return (
    <form onSubmit={submit} className="mt-1 flex gap-2 border-t pt-3">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={200}
        placeholder="Add your own step…"
        aria-label="Add your own step"
        className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <Button type="submit" size="sm" variant="outline" disabled={act.isPending || !text.trim()}>
        <Plus className="size-3.5" aria-hidden />
        Add
      </Button>
    </form>
  );
}

function CloseCard({ detail }: { detail: LossCaseDetail }): ReactElement {
  const update = useUpdateLossCaseStatus();
  const [cause, setCause] = useState<LossCaseCause | null>(null);
  const [note, setNote] = useState('');
  const [dismissing, setDismissing] = useState(false);
  const trimmed = note.trim();
  const close = (status: 'RESOLVED' | 'DISMISSED') =>
    update.mutate({
      id: detail.id,
      input: { status, note: trimmed, ...(status === 'RESOLVED' && cause && { cause }) },
    });

  return (
    <section className={card} aria-labelledby="close-title">
      <h2 id="close-title" className="text-[15px] font-semibold">
        {dismissing ? 'Not a real loss?' : 'Close the case'}
      </h2>
      <p className="mt-1 text-[13px] text-muted-foreground">
        {dismissing
          ? 'Dismiss it if the numbers were wrong, for example a bad count you’ve already fixed.'
          : 'What did it turn out to be? This teaches future cases what to look for.'}
      </p>
      {!dismissing && (
        <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cause">
          {(Object.keys(CAUSE_LABELS) as LossCaseCause[]).map((key) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={cause === key}
              onClick={() => setCause(key)}
              className={cn(
                'h-8 rounded-md border px-2.5 text-[13px]',
                cause === key
                  ? 'border-foreground bg-foreground font-semibold text-background'
                  : 'bg-background hover:bg-muted',
              )}
            >
              {CAUSE_LABELS[key]}
            </button>
          ))}
        </div>
      )}
      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        maxLength={2000}
        placeholder={
          dismissing
            ? 'Why it isn’t a real loss (required)'
            : 'What you found, in a sentence or two (required)'
        }
        aria-label={dismissing ? 'Why it isn’t a real loss' : 'What you found'}
        className="mt-3 text-[13px]"
      />
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {dismissing ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={update.isPending || !trimmed}
              onClick={() => close('DISMISSED')}
            >
              Dismiss case
            </Button>
            <button
              type="button"
              onClick={() => setDismissing(false)}
              className="text-[13px] text-muted-foreground underline hover:text-foreground"
            >
              Back
            </button>
          </>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              disabled={update.isPending || !trimmed || !cause}
              onClick={() => close('RESOLVED')}
            >
              Close case
            </Button>
            <button
              type="button"
              onClick={() => setDismissing(true)}
              className="text-[13px] text-muted-foreground underline hover:text-foreground"
            >
              Not a real loss? Dismiss
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function ClosedCard({
  detail,
  canManage,
}: {
  detail: LossCaseDetail;
  canManage: boolean;
}): ReactElement {
  const update = useUpdateLossCaseStatus();
  const closing = [...detail.events]
    .reverse()
    .find((e) => e.kind === 'STATUS_CHANGED' && e.data.to === detail.status);
  return (
    <section className={card} aria-label="Case closed">
      <p className="text-xs text-muted-foreground">
        {detail.status === 'RESOLVED' ? 'Closed' : 'Dismissed'}
        {closing?.actor ? ` by ${closing.actor.name}` : ''}
        {closing ? ` on ${shortDate(closing.createdAt)}` : ''}
      </p>
      <p className="mt-0.5 font-semibold">
        {detail.cause ? CAUSE_LABELS[detail.cause] : 'Not a real loss'}
      </p>
      {closing?.note && <p className="mt-1.5 text-[13px] text-muted-foreground">{closing.note}</p>}
      {canManage && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-3"
          disabled={update.isPending}
          onClick={() => update.mutate({ id: detail.id, input: { status: 'UNDER_REVIEW' } })}
        >
          <RotateCcw className="size-3.5" aria-hidden />
          Reopen
        </Button>
      )}
    </section>
  );
}

function FixItLinks({ detail }: { detail: LossCaseDetail }): ReactElement {
  const keys = new Set(detail.briefing?.steps.map((s) => s.key) ?? []);
  const links = [
    keys.has('restrict') && {
      href: '/restaurant/settings/roles',
      label: 'Who can void after cooking (Roles)',
    },
    (keys.has('restrict') || keys.has('cctv')) && {
      href: '/restaurant/settings/void-reasons',
      label: 'Void reasons and “Guest still pays”',
    },
    keys.has('recipe') && { href: '/menu/items', label: 'Dish recipes' },
    keys.has('waste-log') && { href: '/waste/log', label: 'Waste log' },
    {
      href: `/inventory/loss/ingredients/${detail.stockItem.id}?analysis=${detail.analysisId}`,
      label: `${detail.stockItem.name}: deliveries and counts`,
    },
  ].filter((link): link is { href: string; label: string } => Boolean(link));

  return (
    <section className="rounded-lg border border-dashed p-4" aria-labelledby="fix-title">
      <h2 id="fix-title" className="text-[13px] font-semibold text-muted-foreground">
        Fix it at the source
      </h2>
      <ul className="mt-2 space-y-1.5 text-[13px]">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="font-medium text-primary hover:underline">
              {link.label} →
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
