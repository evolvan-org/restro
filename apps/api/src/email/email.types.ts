export type VerifyEmailVariables = {
  name: string;
  restaurantName: string;
  verifyUrl: string;
  expiresInHours: number;
};

export type ResetPasswordVariables = {
  name: string;
  resetUrl: string;
  expiresInMinutes: number;
};

export type StaffInviteVariables = {
  staffName: string;
  restaurantName: string;
  inviterName: string;
  roleName: string;
  acceptUrl: string;
  expiresInDays: number;
};

export type DemoRequestVariables = {
  name: string;
  email: string;
  phone: string;
  restaurantName: string;
  city: string;
  outletCount: number;
  message: string;
  submittedAt: string;
  requestId: string;
};

export type BillReceiptVariables = {
  guestName: string;
  restaurantName: string;
  billNumber: string;
  amount: string;
  paymentMethod: string;
  dateTime: string;
};

/** A file sent with the email; the adapter base64-encodes `content`. */
export type EmailAttachment = { name: string; content: Buffer };

export type SubscriptionExpiringVariables = {
  name: string;
  restaurantName: string;
  /** "Gold plan" or "Diamond trial". */
  plan: string;
  endsOn: string;
  daysLeft: number;
  plansUrl: string;
};

export type SubscriptionEndedVariables = {
  name: string;
  restaurantName: string;
  plan: string;
  endedOn: string;
  plansUrl: string;
};

export type SubscriptionPaymentFailedVariables = {
  name: string;
  restaurantName: string;
  plan: string;
  /** "₹942.82". */
  amount: string;
  /** What happens now, as full sentences. */
  nextStep: string;
  plansUrl: string;
};

export type SubscriptionLockNoticeVariables = {
  name: string;
  restaurantName: string;
  plan: string;
  locksOn: string;
  plansUrl: string;
};

export type SubscriptionInvoiceVariables = {
  name: string;
  restaurantName: string;
  invoiceNumber: string;
  plan: string;
  /** Including GST, e.g. "₹4,718.82". */
  amount: string;
  /** The last day to pay. */
  dueOn: string;
  plansUrl: string;
};

export type SubscriptionPaymentReceivedVariables = {
  name: string;
  restaurantName: string;
  invoiceNumber: string;
  plan: string;
  /** Including GST, e.g. "₹4,718.82". */
  amount: string;
  paidOn: string;
  /** First and last day the payment covers. */
  coversFrom: string;
  coversTo: string;
  plansUrl: string;
};

export type EmailRequest =
  | {
      to: { email: string; name: string };
      template: 'VERIFY_EMAIL';
      variables: VerifyEmailVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'RESET_PASSWORD';
      variables: ResetPasswordVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'STAFF_INVITE';
      variables: StaffInviteVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'SUBSCRIPTION_EXPIRING';
      variables: SubscriptionExpiringVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'SUBSCRIPTION_ENDED';
      variables: SubscriptionEndedVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'SUBSCRIPTION_PAYMENT_FAILED';
      variables: SubscriptionPaymentFailedVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'SUBSCRIPTION_LOCK_NOTICE';
      variables: SubscriptionLockNoticeVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'SUBSCRIPTION_INVOICE_READY' | 'SUBSCRIPTION_INVOICE_DUE';
      variables: SubscriptionInvoiceVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'SUBSCRIPTION_PAYMENT_RECEIVED';
      variables: SubscriptionPaymentReceivedVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'DEMO_REQUEST' | 'DEMO_REQUEST_CONFIRMATION';
      variables: DemoRequestVariables;
      idempotencyKey: string;
    }
  | {
      to: { email: string; name: string };
      template: 'BILL_RECEIPT';
      variables: BillReceiptVariables;
      idempotencyKey: string;
      attachments?: EmailAttachment[];
    };

export type ProviderEmail = {
  to: { email: string; name: string };
  templateId: number;
  templateKey: EmailRequest['template'];
  variables: Record<string, string | number>;
  idempotencyKey: string;
  attachments?: EmailAttachment[];
};

export interface EmailAdapter {
  send(message: ProviderEmail): Promise<void>;
}

export const EMAIL_ADAPTER = Symbol('EMAIL_ADAPTER');

export class EmailDeliveryError extends Error {
  constructor(readonly status?: number) {
    super('Transactional email delivery failed');
    this.name = EmailDeliveryError.name;
  }
}
