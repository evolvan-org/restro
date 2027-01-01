'use client';

import { API_ERROR_CODES, errorResponseSchema, type ManagerApproval } from '@rms/api-contract';
import { createElement, type ReactElement, useCallback, useState } from 'react';

import ManagerApprovalDialog from '@/components/ManagerApprovalDialog';
import { getApiErrorBody, getApiErrorMessage } from '@/lib/api-error';

type PendingRequest = {
  title: string;
  summary: string;
  send: (approval?: ManagerApproval) => Promise<unknown>;
  onDone: (result: unknown) => void;
};

/**
 * Sends a request and, when the API answers APPROVAL_REQUIRED, asks a manager for their email and
 * PIN and retries with them (REST-134). Other errors fall through to the request hook's toast.
 */
export function useManagerApprovalRetry(): {
  run<T>(request: {
    title: string;
    summary: string;
    send: (approval?: ManagerApproval) => Promise<T>;
    onDone: (result: T) => void;
  }): Promise<void>;
  dialog: ReactElement;
} {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async <T,>(request: {
      title: string;
      summary: string;
      send: (approval?: ManagerApproval) => Promise<T>;
      onDone: (result: T) => void;
    }): Promise<void> => {
      try {
        request.onDone(await request.send());
      } catch (caught) {
        if (
          getApiErrorBody(caught, errorResponseSchema)?.code !== API_ERROR_CODES.APPROVAL_REQUIRED
        )
          return; // The request hook reports other errors.
        setError(null);
        setPending(request as PendingRequest);
      }
    },
    [],
  );

  async function approve(approval: ManagerApproval): Promise<void> {
    if (!pending) return;
    setApproving(true);
    setError(null);
    try {
      const result = await pending.send(approval);
      setPending(null);
      pending.onDone(result);
    } catch (caught) {
      // APPROVAL_INVALID keeps the dialog open with "Manager email or PIN is incorrect".
      setError(getApiErrorMessage(caught, 'Unable to approve this. Try again.'));
    } finally {
      setApproving(false);
    }
  }

  const dialog = createElement(ManagerApprovalDialog, {
    open: pending !== null,
    title: pending?.title ?? 'Manager approval',
    summary: pending?.summary ?? '',
    pending: approving,
    error,
    onCancel: () => setPending(null),
    onApprove: (approval: ManagerApproval) => void approve(approval),
  });

  return { run, dialog };
}
