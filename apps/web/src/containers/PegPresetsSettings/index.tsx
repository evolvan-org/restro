'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { PEG_ML_MAX, PEG_ML_MIN, PEG_PRESETS_MAX, pegPresetsSchema } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { Plus, Trash2, Wine } from 'lucide-react';
import { type ReactElement, useEffect } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldDescription, FieldError, FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { usePegPresets, useUpdatePegPresets } from '@/services/api/requests/restaurant-settings';

/** Field arrays need objects, so each size is `{ ml }`; the API takes plain numbers. */
const formSchema = z.object({
  pegs: z
    .array(z.object({ ml: z.number({ invalid_type_error: 'Enter a size in ml' }) }))
    .superRefine((rows, ctx) => {
      const parsed = pegPresetsSchema.safeParse(rows.map((row) => row.ml));
      if (!parsed.success) {
        ctx.addIssue({ code: 'custom', message: parsed.error.issues[0]?.message ?? 'Invalid' });
      }
    }),
});
type FormValues = z.infer<typeof formSchema>;

const toForm = (presets: readonly number[]): FormValues => ({
  pegs: presets.map((ml) => ({ ml })),
});

/** Settings → Peg sizes (REST-158): the peg sizes the bottle-to-peg wizard offers. */
export default function PegPresetsSettings(): ReactElement {
  const presets = usePegPresets();
  const update = useUpdatePegPresets();
  const { can } = usePermissions();
  const canEdit = can(Permission.RESTAURANT_WRITE);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { pegs: [] },
  });
  const pegs = useFieldArray({ control: form.control, name: 'pegs' });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (presets.data) form.reset(toForm(presets.data.pegPresets));
  }, [presets.data, form]);

  const submit = form.handleSubmit(async (values) => {
    try {
      const saved = await update.mutateAsync({ pegPresets: values.pegs.map((row) => row.ml) });
      form.reset(toForm(saved.pegPresets));
    } catch {
      // The request hook reports API failures; keep the form as entered.
    }
  });

  if (presets.isPending) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-muted-foreground">Loading peg sizes…</p>
      </div>
    );
  }

  if (presets.isError) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="space-y-4 text-center">
          <p role="alert" className="text-sm text-destructive">
            {getApiErrorMessage(presets.error, 'Unable to load the peg sizes.')}
          </p>
          <Button type="button" variant="outline" onClick={() => presets.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-6">
        <h2 className="text-xl font-bold tracking-tight">Peg sizes</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          The pegs offered when you set a liquor up by the peg and bottle.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Wine aria-hidden />
            Liquor pegs
          </CardTitle>
          <CardDescription>
            {canEdit
              ? 'Changing these doesn’t change items already set up; re-run the wizard on an item to update it.'
              : 'You can view these settings but only a manager or owner can change them.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} noValidate>
            <FieldGroup>
              <div className="space-y-2">
                {pegs.fields.map((field, index) => (
                  <div key={field.id} className="flex items-center gap-2">
                    <Input
                      aria-label={`Peg ${index + 1} size in ml`}
                      type="number"
                      inputMode="decimal"
                      min={PEG_ML_MIN}
                      max={PEG_ML_MAX}
                      step="any"
                      className="w-28"
                      disabled={!canEdit}
                      {...form.register(`pegs.${index}.ml`, { valueAsNumber: true })}
                    />
                    <span className="text-sm text-muted-foreground">ml</span>
                    {canEdit && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove peg ${index + 1}`}
                        disabled={pegs.fields.length === 1}
                        onClick={() => pegs.remove(index)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <FieldDescription>
                1 to {PEG_PRESETS_MAX} different sizes, each {PEG_ML_MIN} to {PEG_ML_MAX} ml.
              </FieldDescription>
              <FieldError>{errors.pegs?.root?.message ?? errors.pegs?.message}</FieldError>

              {canEdit && (
                <div className="flex justify-between pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pegs.fields.length >= PEG_PRESETS_MAX}
                    onClick={() => pegs.append({ ml: Number.NaN })}
                  >
                    <Plus aria-hidden />
                    Add peg size
                  </Button>
                  <Button type="submit" disabled={!isDirty || update.isPending}>
                    {update.isPending ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
