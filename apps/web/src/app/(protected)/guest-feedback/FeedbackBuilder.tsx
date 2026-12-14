'use client';

import { Switch as SwitchPrimitive } from '@base-ui/react/switch';
import { type QrFeedbackForm, qrFeedbackFormSchema } from '@rms/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FeedbackFields } from '@/containers/GuestOrdering/GuestFeedback';
import { api } from '@/lib/api';

const formKey = ['qr-feedback-staff-form'];
const exampleCaptain = { id: 'preview-captain', name: 'Your assigned captain' };
const card = 'rounded-xl border bg-card p-4';

export default function FeedbackBuilder({ onBack }: { onBack: () => void }): ReactElement {
  const result = useQuery({
    queryKey: formKey,
    queryFn: async () =>
      qrFeedbackFormSchema.parse(
        (await api.get('/qr-orders/feedback/form', { errorDisplay: 'inline' })).data,
      ),
  });
  if (result.data) return <Editor saved={result.data} onBack={onBack} />;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 px-4 py-8 sm:px-6">
      <Button variant="ghost" className="self-start" onClick={onBack}>
        <ArrowLeft /> Guest feedback
      </Button>
      {result.isError ? (
        <p role="alert">
          Unable to load the form.{' '}
          <button className="underline" onClick={() => void result.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <p role="status">Loading form…</p>
      )}
    </div>
  );
}

function Editor({ saved, onBack }: { saved: QrFeedbackForm; onBack: () => void }): ReactElement {
  const [draft, setDraft] = useState(saved);
  const client = useQueryClient();
  const parsed = qrFeedbackFormSchema.safeParse(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const mutation = useMutation({
    mutationFn: async (form: QrFeedbackForm) =>
      qrFeedbackFormSchema.parse(
        (await api.put('/qr-orders/feedback/form', form, { errorDisplay: 'inline' })).data,
      ),
    onSuccess: (form) => {
      client.setQueryData(formKey, form);
      setDraft(form);
    },
  });

  function updateCriterion(id: string, change: Partial<QrFeedbackForm['criteria'][number]>): void {
    setDraft((form) => ({
      ...form,
      criteria: form.criteria.map((criterion) =>
        criterion.id === id ? { ...criterion, ...change } : criterion,
      ),
    }));
  }

  function moveCriterion(index: number, offset: number): void {
    setDraft((form) => {
      const criteria = [...form.criteria];
      const current = criteria[index];
      const target = criteria[index + offset];
      if (!current || !target) return form;
      criteria[index] = target;
      criteria[index + offset] = current;
      return { ...form, criteria };
    });
  }

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <Button variant="ghost" className="self-start" onClick={onBack}>
        <ArrowLeft aria-hidden /> Guest feedback
      </Button>
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Customize feedback form</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Choose what guests are asked when they leave feedback after scanning a table QR code.
        </p>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(285px,360px)]">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (parsed.success) mutation.mutate(parsed.data);
          }}
        >
          <section className={card}>
            <h2 className="font-semibold">Overall experience</h2>
            <p className="mb-3 text-sm text-muted-foreground">
              The required 1–5 star question shown first.
            </p>
            <label className="grid gap-1 text-sm">
              Question label
              <Input
                value={draft.overallLabel}
                maxLength={80}
                onChange={(event) => setDraft({ ...draft, overallLabel: event.target.value })}
              />
            </label>
          </section>
          <section className={card}>
            <h2 className="font-semibold">Rating criteria</h2>
            <p className="mb-3 text-sm text-muted-foreground">
              Add, reorder or turn off optional rating questions.
            </p>
            {draft.criteria.map(({ id, label, enabled }, index) => (
              <div
                key={id}
                className="flex flex-wrap items-center gap-1.5 border-t py-2 sm:flex-nowrap"
              >
                <Input
                  aria-label={`Criterion ${index + 1} label`}
                  className="min-w-28 flex-1"
                  value={label}
                  maxLength={80}
                  onChange={(event) => updateCriterion(id, { label: event.target.value })}
                />
                <Switch
                  aria-label={`Enable ${label}`}
                  checked={enabled}
                  onCheckedChange={(next) => updateCriterion(id, { enabled: next })}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label={`Move ${label} up`}
                  disabled={!index}
                  onClick={() => moveCriterion(index, -1)}
                >
                  <ArrowUp aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label={`Move ${label} down`}
                  disabled={index === draft.criteria.length - 1}
                  onClick={() => moveCriterion(index, 1)}
                >
                  <ArrowDown aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label={`Remove ${label}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      criteria: draft.criteria.filter((criterion) => criterion.id !== id),
                    })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={draft.criteria.length >= 20}
              onClick={() =>
                setDraft({
                  ...draft,
                  criteria: [
                    ...draft.criteria,
                    { id: crypto.randomUUID(), label: '', enabled: true },
                  ],
                })
              }
            >
              <Plus aria-hidden /> Add criterion
            </Button>
          </section>
          <section className={card}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">Captain feedback</h2>
              <Switch
                aria-label="Ask for captain feedback"
                checked={draft.captainEnabled}
                onCheckedChange={(next) => setDraft({ ...draft, captainEnabled: next })}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              Guests can rate the assigned captain or choose who served them.
            </p>
            {draft.captainEnabled && (
              <label className="mt-3 flex items-center justify-between gap-3 border-t pt-3 text-sm">
                Allow a captain-specific note{' '}
                <Switch
                  aria-label="Allow a captain-specific note"
                  checked={draft.captainNoteEnabled}
                  onCheckedChange={(next) => setDraft({ ...draft, captainNoteEnabled: next })}
                />
              </label>
            )}
          </section>
          <section className={card}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">Written comments</h2>
              <Switch
                aria-label="Ask for written comments"
                checked={draft.commentEnabled}
                onCheckedChange={(next) => setDraft({ ...draft, commentEnabled: next })}
              />
            </div>
            {draft.commentEnabled && (
              <label className="mt-2 grid gap-1 text-sm">
                Prompt{' '}
                <Input
                  value={draft.commentLabel}
                  maxLength={80}
                  onChange={(event) => setDraft({ ...draft, commentLabel: event.target.value })}
                />
              </label>
            )}
          </section>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!parsed.success && (
              <p className="mr-auto text-sm text-destructive">Enter a label for every question.</p>
            )}
            {mutation.isError && (
              <p role="alert" className="mr-auto text-sm text-destructive">
                Unable to save changes. Try again.
              </p>
            )}
            {mutation.isSuccess && !dirty && (
              <p role="status" className="mr-auto text-sm text-muted-foreground">
                Changes saved
              </p>
            )}
            <Button variant="outline" type="button" disabled={mutation.isPending} onClick={onBack}>
              Cancel
            </Button>
            <Button type="submit" disabled={!dirty || !parsed.success || mutation.isPending}>
              {mutation.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </form>
        <aside className="grid justify-items-center gap-2 self-start lg:sticky lg:top-4">
          <h2 className="text-sm font-medium">Live mobile preview</h2>
          <div className="w-full max-w-[330px] overflow-hidden rounded-[28px] border-[5px] border-[#35261f] bg-[#fff8ef] text-[#2b1a12]">
            <div className="h-8 bg-[#95877b]" />
            <div className="space-y-2 px-3 pt-3 pb-4 [--gl:#eadccb] [--mg:#66554a] [&_.gb]:w-full [&_.gb]:rounded-lg [&_.gb]:bg-[#b3401c] [&_.gb]:py-2 [&_.gb]:font-semibold [&_.gb]:text-white">
              <h3 className="font-serif text-xl font-bold">Rate your visit</h3>
              <p className="text-xs text-[#66554a]">Help us make your next visit even better.</p>
              <FeedbackFields
                preview
                config={{
                  form: draft,
                  defaultCaptainId: exampleCaptain.id,
                  defaultCaptainName: exampleCaptain.name,
                  captains: [exampleCaptain],
                }}
              />
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}

function Switch(props: SwitchPrimitive.Root.Props): ReactElement {
  return (
    <SwitchPrimitive.Root
      {...props}
      className="inline-flex h-6 w-10 shrink-0 items-center rounded-full bg-muted-foreground/35 p-0.5 data-checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring"
    >
      <SwitchPrimitive.Thumb className="size-5 rounded-full bg-white transition-transform data-checked:translate-x-4" />
    </SwitchPrimitive.Root>
  );
}
