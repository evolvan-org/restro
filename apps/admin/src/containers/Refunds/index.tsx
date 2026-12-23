'use client';

import type { AdminRefund } from '@rms/api-contract';
import { formatRupees, paiseToRupees } from '@rms/shared';
import { Button } from '@rms/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@rms/ui/table';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import { LoadError } from '@/components/LoadError';
import { Notice } from '@/components/Notice';
import { PageHeader } from '@/components/PageHeader';
import { refusalMessage } from '@/lib/api-error';
import { useAdminSession } from '@/lib/auth';
import { formatDate } from '@/lib/dates';
import { useAdminRefunds, useMarkRefunded } from '@/services/refunds';

const HEAD = 'px-3.5 text-xs font-semibold text-muted-foreground';
const CELL = 'px-3.5 py-3';

export function Refunds(): ReactElement {
  const refunds = useAdminRefunds();
  const markRefunded = useMarkRefunded();
  const { admin } = useAdminSession();
  const canEdit = admin?.role === 'SUPER_ADMIN';
  const rows = refunds.data?.data;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Refunds"
        subtitle="Plan payments that came in after the plan had changed, so they bought nothing."
      />
      <Notice>
        Marking a payment here <b>doesn&apos;t send any money</b>. Refund it in the Razorpay
        dashboard first: search for its payment ID.
      </Notice>
      {markRefunded.isError && (
        <Notice tone="error">
          {refusalMessage(markRefunded.error) ?? "The payment wasn't marked. Try again."}
        </Notice>
      )}
      {!rows && refunds.isError ? (
        <LoadError
          title="Couldn't load refunds"
          path="/admin/refunds"
          error={refunds.error}
          failedAt={refunds.errorUpdatedAt}
          onRetry={() => void refunds.refetch()}
        />
      ) : rows?.length === 0 ? (
        <div className="rounded-[10px] border bg-card px-6 py-14 text-center">
          <h2 className="text-base font-semibold">No refunds due</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Payments that need to go back to a restaurant appear here.
          </p>
        </div>
      ) : (
        <div aria-busy={!rows} className="overflow-hidden rounded-[10px] border bg-card">
          <Table className="text-[13.5px]">
            <TableHeader className="bg-muted">
              <TableRow className="hover:bg-transparent">
                <TableHead className={HEAD}>Restaurant</TableHead>
                <TableHead className={HEAD}>Plan</TableHead>
                <TableHead className={HEAD}>Amount</TableHead>
                <TableHead className={HEAD}>Paid</TableHead>
                <TableHead className={HEAD}>Razorpay payment</TableHead>
                {canEdit && (
                  <TableHead className={HEAD}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows ? (
                rows.map((refund) => (
                  <RefundRow
                    key={refund.id}
                    refund={refund}
                    onRefunded={canEdit ? () => markRefunded.mutate(refund.id) : null}
                    saving={markRefunded.isPending}
                  />
                ))
              ) : (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={canEdit ? 6 : 5} className={`${CELL} h-14`}>
                    <div className="h-3.5 animate-pulse rounded bg-muted" />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function RefundRow({
  refund,
  onRefunded,
  saving,
}: {
  refund: AdminRefund;
  /** Null for admins who can only look. */
  onRefunded: (() => void) | null;
  saving: boolean;
}): ReactElement {
  // It can't be undone, so the button asks once more.
  const [confirming, setConfirming] = useState(false);

  return (
    <TableRow>
      <TableCell className={`${CELL} font-semibold`}>
        <Link
          href={`/restaurants/${refund.restaurantId}`}
          className="underline-offset-4 hover:underline"
        >
          {refund.restaurantName}
        </Link>
      </TableCell>
      <TableCell className={CELL}>{refund.packageName}</TableCell>
      <TableCell className={`${CELL} tabular-nums`}>
        {formatRupees(paiseToRupees(refund.totalPaise))}
      </TableCell>
      <TableCell className={CELL}>{formatDate(new Date(refund.paidAt))}</TableCell>
      <TableCell className={`${CELL} font-mono text-xs select-all`}>
        {refund.gatewayPaymentId ?? '—'}
      </TableCell>
      {onRefunded && (
        <TableCell className={`${CELL} text-right`}>
          {confirming ? (
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
                Not yet
              </Button>
              <Button size="sm" disabled={saving} onClick={onRefunded}>
                Yes, I sent it
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="border-border!"
              aria-label={`Mark ${refund.restaurantName}'s payment as refunded`}
              onClick={() => setConfirming(true)}
            >
              Mark as refunded
            </Button>
          )}
        </TableCell>
      )}
    </TableRow>
  );
}
