import { Inject, Injectable } from '@nestjs/common';

import { EMAIL_ADAPTER, type EmailAdapter, type EmailRequest } from './email.types';

/**
 * Brevo transactional template IDs (Brevo → Templates, the `#n` under each name). Every
 * environment sends from the same Brevo account, so these live in code, not env. If a template is
 * recreated in Brevo it gets a new ID: update it here.
 */
export const EMAIL_TEMPLATE_IDS: Readonly<Record<EmailRequest['template'], number>> = {
  VERIFY_EMAIL: 1,
  RESET_PASSWORD: 3,
  STAFF_INVITE: 4,
  DEMO_REQUEST: 5,
  DEMO_REQUEST_CONFIRMATION: 6,
  // TODO(REST-134): replace with the "Bill receipt" template's real #ID from Brevo before merging.
  BILL_RECEIPT: 7,
};

@Injectable()
export class EmailService {
  constructor(@Inject(EMAIL_ADAPTER) private readonly adapter: EmailAdapter) {}

  send(request: EmailRequest): Promise<void> {
    return this.adapter.send({
      to: request.to,
      templateId: EMAIL_TEMPLATE_IDS[request.template],
      templateKey: request.template,
      variables: request.variables,
      idempotencyKey: request.idempotencyKey,
      attachments: 'attachments' in request ? request.attachments : undefined,
    });
  }
}
