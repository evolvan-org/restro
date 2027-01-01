import { Button } from '@rms/ui/button';
import { isAxiosError } from 'axios';
import { TriangleAlert } from 'lucide-react';
import type { ReactElement } from 'react';

import { refusalMessage } from '@/lib/api-error';
import { formatTime } from '@/lib/dates';

/** Full-panel load failure with a retry and a line support can use: status, path and time. */
export function LoadError({
  title,
  path,
  error,
  failedAt,
  onRetry,
}: {
  title: string;
  path: string;
  error: unknown;
  failedAt: number;
  onRetry: () => void;
}): ReactElement {
  const status = isAxiosError(error) ? error.response?.status : undefined;

  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-2.5 rounded-[10px] border bg-card px-6 py-14 text-center"
    >
      <div className="flex size-12 items-center justify-center rounded-xl bg-red-100 text-red-800">
        <TriangleAlert aria-hidden="true" className="size-6" />
      </div>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="max-w-[340px] text-sm text-muted-foreground">
        {refusalMessage(error) ??
          "The admin API didn't respond as expected. Nothing has changed on any restaurant."}
      </p>
      <Button className="mt-1.5" onClick={onRetry}>
        Try again
      </Button>
      <code className="text-[11.5px] text-muted-foreground">
        {status ?? 'No response'} · {path} · {formatTime(new Date(failedAt))} IST
      </code>
    </div>
  );
}
