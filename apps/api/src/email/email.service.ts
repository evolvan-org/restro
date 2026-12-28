import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import {
  EMAIL_ADAPTER,
  type EmailAdapter,
  EmailDeliveryError,
  type EmailRequest,
} from './email.types';

/**
 * Brevo transactional template IDs (Brevo → Templates, the `#n` under each name). Every
 * environment sends from the same Brevo account, so these live in code, not env. If a template is
 * recreated in Brevo it gets a new ID: update it here.
 */
export const EMAIL_TEMPLATE_IDS: Readonly<Record<EmailRequest['template'], number | null>> = {
  VERIFY_EMAIL: 1,
  RESET_PASSWORD: 3,
  STAFF_INVITE: 4,
  DEMO_REQUEST: 5,
  DEMO_REQUEST_CONFIRMATION: 6,
  BILL_RECEIPT: 7,
  SUBSCRIPTION_EXPIRING: 8,
  SUBSCRIPTION_ENDED: 9,
  SUBSCRIPTION_PAYMENT_FAILED: 10,
  SUBSCRIPTION_LOCK_NOTICE: 11,
  SUBSCRIPTION_INVOICE_READY: 12,
  SUBSCRIPTION_INVOICE_DUE: 13,
  SUBSCRIPTION_PAYMENT_RECEIVED: null,
};

@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);

  constructor(@Inject(EMAIL_ADAPTER) private readonly adapter: EmailAdapter) {}

  /** Said once at startup, so the emails themselves can be skipped quietly. */
  onModuleInit(): void {
    const missing = Object.entries(EMAIL_TEMPLATE_IDS).flatMap(([key, id]) => (id ? [] : [key]));
    if (missing.length) {
      this.logger.warn(`Not sent until they have a Brevo template ID: ${missing.join(', ')}`);
    }
  }

  hasTemplate(template: EmailRequest['template']): boolean {
    return EMAIL_TEMPLATE_IDS[template] !== null;
  }

  async send(request: EmailRequest): Promise<void> {
    const templateId = EMAIL_TEMPLATE_IDS[request.template];
    if (templateId === null) throw new EmailDeliveryError();
    await this.adapter.send({
      to: request.to,
      templateId,
      templateKey: request.template,
      variables: request.variables,
      idempotencyKey: request.idempotencyKey,
      attachments: 'attachments' in request ? request.attachments : undefined,
    });
  }
}
