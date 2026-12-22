import { errorResponseSchema } from '@rms/api-contract';
import { isAxiosError } from 'axios';

/** The API's own message for a refused (4xx) request; null when it gave no usable answer. */
export function refusalMessage(error: unknown): string | null {
  if (!isAxiosError(error) || !error.response || error.response.status >= 500) return null;
  const envelope = errorResponseSchema.safeParse(error.response.data);
  return envelope.success ? [envelope.data.message].flat().join(' ') : null;
}
