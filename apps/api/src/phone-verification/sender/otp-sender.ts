/** How a one-time code reaches the phone (REST-116: WhatsApp, via REST-119's platform number). */

export const OTP_SENDER = Symbol('OTP_SENDER');

export interface OtpSender {
  readonly name: string;
  /** False when unconfigured: sending reports OTP_DELIVERY_UNAVAILABLE instead of trying. */
  isAvailable(): boolean;
  /**
   * Fixed code in fake mode, so local, CI and preview flows can finish without a phone. Real
   * senders leave it undefined and the code is random.
   */
  readonly fixedCode?: string;
  /** `idempotencyKey` is the challenge id: a retried send can't deliver two codes. */
  send(message: { to: string; code: string; idempotencyKey: string }): Promise<void>;
}

/** The channel is down, misconfigured or its template isn't approved: nothing the user can fix. */
export class OtpDeliveryUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'OtpDeliveryUnavailableError';
  }
}

/** The channel refused this number; the user can fix it by entering another one. */
export class OtpRecipientRejectedError extends Error {
  constructor(
    message: string,
    readonly userMessage: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'OtpRecipientRejectedError';
  }
}
