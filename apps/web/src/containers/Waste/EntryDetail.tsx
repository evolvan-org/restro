'use client';

import { WASTE_DISPUTE_REASONS, type WasteEntry } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { AlertTriangle, Check } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import usePermissions from '@/hooks/auth/usePermissions';
import { useReviewWaste } from '@/services/api/requests/waste';

import { AddWastePhotoButton } from './PhotoMissing';
import {
  baseQuantityLabel,
  DeductionList,
  escalationText,
  quantityLabel,
  rupees,
  stationLabel,
  timeLabel,
  WastePhoto,
  WasteStatusBadge,
} from './waste-ui';

type DisputeReason = (typeof WASTE_DISPUTE_REASONS)[number];

function Row({ label, children }: { label: string; children: React.ReactNode }): ReactElement {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

/**
 * One waste entry with its photo, deductions and (for reviewers) Acknowledge / Dispute. Used in the
 * desktop drawer, the tablet cards' sheet and the phone review screen opened from a push.
 */
export default function EntryDetail({
  entry,
  singleEntryLimit,
  onReviewed,
}: {
  entry: WasteEntry;
  singleEntryLimit?: string;
  onReviewed?: (entry: WasteEntry) => void;
}): ReactElement {
  const { can } = usePermissions();
  const review = useReviewWaste();
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState<DisputeReason | null>(null);
  const [note, setNote] = useState('');
  const canReview = can(Permission.WASTE_REVIEW) && entry.status === 'NEEDS_REVIEW';
  const escalation = escalationText(entry, singleEntryLimit);
  const stockNow = entry.lines.length === 1 ? entry.lines[0] : null;

  const act = async (input: Parameters<typeof review.mutateAsync>[0]['input']) => {
    const updated = await review.mutateAsync({ id: entry.id, input });
    setDisputing(false);
    onReviewed?.(updated);
  };

  return (
    <div className="space-y-4">
      {entry.status === 'NEEDS_REVIEW' && escalation && (
        <div className="flex gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            <div className="text-sm font-medium">Escalated to the manager and the owner</div>
            <div className="text-[13px]">{escalation}</div>
          </div>
        </div>
      )}
      {entry.hasPhoto ? (
        <WastePhoto
          entryId={entry.id}
          alt={`Photo of ${entry.itemName} waste`}
          className="aspect-[4/3] w-full"
        />
      ) : (
        <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-md border border-dashed bg-muted/40 p-4 text-center">
          <p className="text-sm font-medium">Photo missing</p>
          <p className="max-w-64 text-xs text-muted-foreground">
            Logged on a display without a camera. Without a photo by the end of the day, a manager
            reviews it.
          </p>
          <AddWastePhotoButton entryId={entry.id} className="h-10" />
        </div>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">
            {entry.itemName} {quantityLabel(entry)}
          </h2>
          <p className="text-sm text-muted-foreground">
            {entry.reason.name} · {entry.loggedBy.name} · {timeLabel(entry.createdAt)}
          </p>
        </div>
        <WasteStatusBadge status={entry.status} />
      </div>
      <dl className="divide-y rounded-lg border px-3">
        <Row label="Station">{stationLabel(entry.station)}</Row>
        <Row label="Cost">
          {rupees(entry.cost)}
          {entry.cost !== entry.countedCost && (
            <span className="block text-xs font-normal text-muted-foreground">
              {rupees(entry.countedCost)} counted · rest inside the buffer
            </span>
          )}
        </Row>
        {stockNow && stockNow.batchNumbers.length > 0 && (
          <Row label="Batch">{stockNow.batchNumbers.join(', ')}</Row>
        )}
        {stockNow && (
          <Row label="Stock now">
            <span className={cn(Number(stockNow.stockAfter) < 0 && 'text-amber-800')}>
              {baseQuantityLabel(stockNow.stockAfter, stockNow.baseUnit)}
            </span>
          </Row>
        )}
        {entry.note && <Row label="Note">{entry.note}</Row>}
      </dl>
      <div className="space-y-2">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Stock deducted
        </h3>
        <DeductionList lines={entry.lines} />
      </div>

      {(entry.status === 'ACKNOWLEDGED' || entry.status === 'DISPUTED') && entry.reviewedBy && (
        <div
          className={cn(
            'rounded-lg border p-3 text-sm',
            entry.status === 'DISPUTED'
              ? 'border-red-200 bg-red-50'
              : 'border-emerald-200 bg-emerald-50',
          )}
        >
          <div className="font-medium">
            {entry.status === 'DISPUTED' ? 'Disputed' : 'Acknowledged'} by {entry.reviewedBy.name}
            {entry.reviewedAt && ` · ${timeLabel(entry.reviewedAt)}`}
          </div>
          {entry.disputeReason && <div className="mt-1">{entry.disputeReason}</div>}
          {entry.reviewNote && (
            <div className="mt-1 text-muted-foreground">“{entry.reviewNote}”</div>
          )}
          <div className="mt-1 text-xs text-muted-foreground">
            {entry.status === 'DISPUTED'
              ? 'Stock stays deducted and is flagged for a recount. It is never blocked.'
              : 'Stock stays deducted. The entry is closed.'}
          </div>
        </div>
      )}

      {canReview && !disputing && (
        <div className="flex gap-2">
          <Button
            size="lg"
            className="h-12 flex-1"
            disabled={review.isPending}
            onClick={() => void act({ action: 'ACKNOWLEDGE' })}
          >
            <Check aria-hidden /> Acknowledge
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-12 flex-1"
            onClick={() => setDisputing(true)}
          >
            Dispute
          </Button>
        </div>
      )}

      {canReview && disputing && (
        <form
          className="space-y-3 rounded-lg border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason) void act({ action: 'DISPUTE', reason, note: note.trim() || undefined });
          }}
        >
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Dispute this entry</legend>
            <p className="text-[13px] text-muted-foreground">
              Pick what looks wrong. {entry.loggedBy.name} and the owner will see it.
            </p>
            <div className="flex flex-wrap gap-2">
              {WASTE_DISPUTE_REASONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={reason === option}
                  onClick={() => setReason(option)}
                  className={cn(
                    'h-11 rounded-full border px-4 text-sm font-medium',
                    reason === option
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input bg-card',
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Note (optional)</span>
            <Textarea
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <Button type="submit" className="h-11 flex-1" disabled={!reason || review.isPending}>
              Send dispute
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              onClick={() => setDisputing(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
