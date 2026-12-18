import type { Logger } from '@nestjs/common';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { WhatsAppDeliveryError } from './whatsapp.types';

/**
 * Best-effort WhatsApp send: provider outages must never fail the calling transaction.
 * Returns the Meta message ID on success, null on delivery failure.
 * Any non-delivery error (programming bugs, DB issues) propagates normally.
 */
export async function deliverWhatsAppBestEffort(
  logger: Logger,
  context: { flow: string; restaurantId: string; toPhone: string },
  send: () => Promise<string>,
): Promise<string | null> {
  try {
    return await send();
  } catch (error) {
    if (!(error instanceof WhatsAppDeliveryError)) throw error;
    logger.error('WhatsApp message not delivered', {
      ...context,
      waCode: error.code,
      waError: error.metaError,
      ...errorDiagnostics(error),
    });
    return null;
  }
}
