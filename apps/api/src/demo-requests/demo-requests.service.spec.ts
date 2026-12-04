import { HttpException, HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DemoRequest } from '@rms/api-contract';

import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { EmailService } from '../email/email.service';
import { EmailDeliveryError } from '../email/email.types';
import type { DemoRequestRecord, DemoRequestsRepository } from './demo-requests.repository';
import { DemoRequestsService } from './demo-requests.service';

const INPUT: DemoRequest = {
  name: 'Asha Rao',
  email: 'asha@spiceroom.in',
  phone: '+91 98765 43210',
  restaurantName: 'The Spice Room',
  city: 'Pune',
  outletCount: 2,
  message: '',
  website: '',
};

const RECORD: DemoRequestRecord = {
  id: 'dr-1',
  name: INPUT.name,
  email: INPUT.email,
  phone: INPUT.phone,
  restaurantName: INPUT.restaurantName,
  city: INPUT.city,
  outletCount: INPUT.outletCount,
  message: null,
  createdAt: new Date('2026-12-03T10:00:00Z'),
};

function setup(
  env: Record<string, string | undefined> = { DEMO_REQUEST_NOTIFY_EMAIL: 'sales@restro.in' },
) {
  const repository = {
    create: jest.fn().mockResolvedValue(RECORD),
    markNotified: jest.fn().mockResolvedValue(undefined),
  };
  const rateLimit = { consume: jest.fn().mockResolvedValue(undefined) };
  const email = { send: jest.fn().mockResolvedValue(undefined) };
  const config = { get: jest.fn((key: string) => env[key]) };
  const service = new DemoRequestsService(
    repository as unknown as DemoRequestsRepository,
    rateLimit as unknown as RateLimitService,
    email as unknown as EmailService,
    config as unknown as ConfigService,
  );
  return { service, repository, rateLimit, email };
}

describe('DemoRequestsService.submit', () => {
  it('saves the lead, emails the team and marks it notified', async () => {
    const { service, repository, rateLimit, email } = setup();

    await expect(service.submit(INPUT, '203.0.113.7')).resolves.toEqual({ ok: true });

    expect(rateLimit.consume).toHaveBeenCalledWith('DEMO_REQUEST_IP', '203.0.113.7', 5, 3_600_000);
    expect(repository.create).toHaveBeenCalledWith({
      name: INPUT.name,
      email: INPUT.email,
      phone: INPUT.phone,
      restaurantName: INPUT.restaurantName,
      city: INPUT.city,
      outletCount: 2,
      message: null,
    });
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: { email: 'sales@restro.in', name: 'Restro team' },
        template: 'DEMO_REQUEST',
        idempotencyKey: 'demo-request:dr-1',
        variables: expect.objectContaining({ outletCount: 2, message: '-', requestId: 'dr-1' }),
      }),
    );
    expect(repository.markNotified).toHaveBeenCalledWith('dr-1', expect.any(Date));
  });

  it('keeps a written message', async () => {
    const { service, repository } = setup();

    await service.submit({ ...INPUT, message: 'Two outlets, opening a third.' }, '203.0.113.7');

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Two outlets, opening a third.' }),
    );
  });

  it('silently drops a filled honeypot without saving, emailing or counting', async () => {
    const { service, repository, rateLimit, email } = setup();

    await expect(
      service.submit({ ...INPUT, website: 'http://spam.example' }, '203.0.113.7'),
    ).resolves.toEqual({ ok: true });

    expect(rateLimit.consume).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('rejects over the per-IP limit before saving anything', async () => {
    const { service, repository, rateLimit, email } = setup();
    rateLimit.consume.mockRejectedValue(
      new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS),
    );

    await expect(service.submit(INPUT, '203.0.113.7')).rejects.toMatchObject({ status: 429 });

    expect(repository.create).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('saves the lead without emailing when no notify address is configured', async () => {
    const { service, repository, email } = setup({});

    await expect(service.submit(INPUT, '203.0.113.7')).resolves.toEqual({ ok: true });

    expect(repository.create).toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
    expect(repository.markNotified).not.toHaveBeenCalled();
  });

  it.each([
    ['a provider failure', new EmailDeliveryError(503)],
    ['an unexpected error', new Error('config missing')],
  ])('still succeeds after %s, leaving the lead unnotified', async (_label, error) => {
    const { service, repository, email } = setup();
    email.send.mockRejectedValue(error);

    await expect(service.submit(INPUT, '203.0.113.7')).resolves.toEqual({ ok: true });

    expect(repository.create).toHaveBeenCalled();
    expect(repository.markNotified).not.toHaveBeenCalled();
  });

  it('emails the requester a confirmation when its template is configured', async () => {
    const { service, email } = setup({ EMAIL_TEMPLATE_DEMO_REQUEST_CONFIRMATION_ID: '5' });

    await expect(service.submit(INPUT, '203.0.113.7')).resolves.toEqual({ ok: true });

    expect(email.send).toHaveBeenCalledTimes(1);
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: { email: INPUT.email, name: INPUT.name },
        template: 'DEMO_REQUEST_CONFIRMATION',
        idempotencyKey: 'demo-request-confirmation:dr-1',
        variables: expect.objectContaining({ restaurantName: INPUT.restaurantName, message: '-' }),
      }),
    );
  });

  it('still notifies the team when the requester confirmation fails', async () => {
    const { service, repository, email } = setup({
      DEMO_REQUEST_NOTIFY_EMAIL: 'sales@restro.in',
      EMAIL_TEMPLATE_DEMO_REQUEST_CONFIRMATION_ID: '5',
    });
    email.send.mockImplementation(({ template }: { template: string }) =>
      template === 'DEMO_REQUEST_CONFIRMATION'
        ? Promise.reject(new EmailDeliveryError(503))
        : Promise.resolve(),
    );

    await expect(service.submit(INPUT, '203.0.113.7')).resolves.toEqual({ ok: true });

    expect(email.send).toHaveBeenCalledTimes(2);
    expect(repository.markNotified).toHaveBeenCalledWith('dr-1', expect.any(Date));
  });

  it('still succeeds when marking the lead notified fails', async () => {
    const { service, repository } = setup();
    repository.markNotified.mockRejectedValue(new Error('db blip'));

    await expect(service.submit(INPUT, '203.0.113.7')).resolves.toEqual({ ok: true });
  });
});
