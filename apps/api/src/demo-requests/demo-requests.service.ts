import { createHash } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DemoRequest, OkResponse } from '@rms/api-contract';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { RateLimitService } from '../common/rate-limit/rate-limit.service';
import { EmailService } from '../email/email.service';
import type { DemoRequestVariables } from '../email/email.types';
import { type DemoRequestRecord, DemoRequestsRepository } from './demo-requests.repository';

export const DEMO_REQUEST_IP_LIMIT = 5;
export const DEMO_REQUEST_IP_WINDOW_MS = 60 * 60_000;

/**
 * Brevo rejects idempotency keys over its length limit (400 out_of_range), so a readable key such as
 * `demo-request:<uuid>` can't be sent. A short hash keeps each email's key unique and retry-safe.
 */
export function emailIdempotencyKey(purpose: string, id: string): string {
  return createHash('sha256').update(`${purpose}:${id}`).digest('hex').slice(0, 32);
}

/** "Book a demo" leads (REST-129): save first, then email the team and the requester (REST-130). */
@Injectable()
export class DemoRequestsService {
  private readonly logger = new Logger(DemoRequestsService.name);

  constructor(
    private readonly repository: DemoRequestsRepository,
    private readonly rateLimit: RateLimitService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async submit(input: DemoRequest, clientIp: string): Promise<OkResponse> {
    // Honeypot first: a trapped bot gets the same answer as a person, writes nothing and does not
    // spend the address's allowance.
    if (input.website) return { ok: true };

    await this.rateLimit.consume(
      'DEMO_REQUEST_IP',
      clientIp,
      DEMO_REQUEST_IP_LIMIT,
      DEMO_REQUEST_IP_WINDOW_MS,
    );

    const record = await this.repository.create({
      name: input.name,
      email: input.email,
      phone: input.phone,
      restaurantName: input.restaurantName,
      city: input.city,
      outletCount: input.outletCount,
      message: input.message || null,
    });
    await Promise.all([this.notifyTeam(record), this.confirmToRequester(record)]);
    return { ok: true };
  }

  /** Best effort: the lead is already saved, so a failed email must never fail the request. */
  private async notifyTeam(record: DemoRequestRecord): Promise<void> {
    const notifyTo = this.config.get<string>('DEMO_REQUEST_NOTIFY_EMAIL');
    if (!notifyTo) return;

    try {
      await this.email.send({
        to: { email: notifyTo, name: 'Restro team' },
        template: 'DEMO_REQUEST',
        variables: toVariables(record),
        idempotencyKey: emailIdempotencyKey('demo-request', record.id),
      });
      await this.repository.markNotified(record.id, new Date());
    } catch (error) {
      // No contact details in logs: the row id is enough to find the lead.
      this.logger.error('Demo request saved but the team notification failed', {
        demoRequestId: record.id,
        ...errorDiagnostics(error),
      });
    }
  }

  /** Best effort, like notifyTeam: tells the requester we have their details (REST-130). */
  private async confirmToRequester(record: DemoRequestRecord): Promise<void> {
    try {
      await this.email.send({
        to: { email: record.email, name: record.name },
        template: 'DEMO_REQUEST_CONFIRMATION',
        variables: toVariables(record),
        idempotencyKey: emailIdempotencyKey('demo-request-confirmation', record.id),
      });
    } catch (error) {
      this.logger.error('Demo request saved but the requester confirmation failed', {
        demoRequestId: record.id,
        ...errorDiagnostics(error),
      });
    }
  }
}

function toVariables(record: DemoRequestRecord): DemoRequestVariables {
  return {
    name: record.name,
    email: record.email,
    phone: record.phone,
    restaurantName: record.restaurantName,
    city: record.city,
    outletCount: record.outletCount,
    message: record.message ?? '-',
    submittedAt: record.createdAt.toISOString(),
    requestId: record.id,
  };
}
