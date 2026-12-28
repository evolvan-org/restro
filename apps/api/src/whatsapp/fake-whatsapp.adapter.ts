import { Injectable, Logger } from '@nestjs/common';

import {
  type WaMediaUpload,
  type WaRequest,
  type WaSendResult,
  type WhatsAppAdapter,
} from './whatsapp.types';

/**
 * Fake WhatsApp adapter for local dev, CI and tests.
 * Logs template sends and returns a deterministic fake wamid; never makes HTTP calls.
 */
@Injectable()
export class FakeWhatsAppAdapter implements WhatsAppAdapter {
  private readonly logger = new Logger(FakeWhatsAppAdapter.name);

  async send(request: WaRequest): Promise<WaSendResult> {
    const metaMessageId = `fake_wamid_${request.idempotencyKey}`;
    this.logger.debug('Fake WhatsApp send', {
      template: request.template,
      toPhone: request.toPhone,
      metaMessageId,
    });
    return { metaMessageId };
  }

  async uploadMedia(upload: WaMediaUpload): Promise<{ mediaId: string }> {
    this.logger.debug('Fake WhatsApp media upload', {
      filename: upload.filename,
      bytes: upload.bytes.length,
    });
    return { mediaId: `fake_media_${upload.filename}` };
  }
}
