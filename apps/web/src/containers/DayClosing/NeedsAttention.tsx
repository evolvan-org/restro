import { attentionItems, type DayClosingAttention } from '@rms/api-contract';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import type { ReactElement } from 'react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

import NeedsAttentionList from './NeedsAttentionList';

/** The day's flags and loose ends: what a manager should look at before signing off. */
export default function NeedsAttention({
  attention,
  discount,
  currency,
}: {
  attention: DayClosingAttention;
  /** Total discounts given, shown with the flags (0.00 hides it). */
  discount: string;
  currency: string;
}): ReactElement {
  const items = attentionItems(attention);
  const hasDiscount = Number(discount) > 0;
  const clear = items.length === 0 && !hasDiscount && !attention.cashVarianceAlert;
  return (
    <Card aria-labelledby="needs-attention-title">
      <CardHeader>
        <CardTitle id="needs-attention-title" className="flex items-center gap-2">
          {clear ? (
            <CircleCheck className="size-5 text-emerald-600" aria-hidden />
          ) : (
            <TriangleAlert className="size-5 text-amber-600" aria-hidden />
          )}
          Needs attention
        </CardTitle>
        <CardDescription>
          Flags raised during this business day and anything still outstanding.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {attention.cashVarianceAlert && (
          <p
            role="alert"
            className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
          >
            The cash variance is above the alert level. A note is required.
          </p>
        )}
        {clear ? (
          <p className="text-sm text-muted-foreground">Nothing needs attention.</p>
        ) : (
          <div className="space-y-1.5 text-sm">
            <NeedsAttentionList items={items} />
            {hasDiscount && (
              <p className="flex items-baseline justify-between gap-4">
                <span>Discounts given</span>
                <span className="font-semibold">
                  {currency} {discount}
                </span>
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
