import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

import { BrevoEmailAdapter } from './brevo-email.adapter';
import type { ProviderEmail } from './email.types';

const config = { getOrThrow: (key: string) => `test-${key}` } as unknown as ConfigService;
const message: ProviderEmail = {
  to: { email: 'asha@example.com', name: 'Asha' },
  templateId: 7,
  templateKey: 'BILL_RECEIPT',
  variables: { guestName: 'Asha' },
  idempotencyKey: 'bill_receipt_email_b1_1',
};

describe('BrevoEmailAdapter attachments (REST-134)', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true, status: 201 });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  function sentBody(): Record<string, unknown> {
    const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
    return JSON.parse(init.body) as Record<string, unknown>;
  }

  it('sends attachments base64-encoded', async () => {
    await new BrevoEmailAdapter(config).send({
      ...message,
      attachments: [{ name: 'Receipt-B1.pdf', content: Buffer.from('%PDF-1.4') }],
    });
    expect(sentBody().attachment).toEqual([
      { name: 'Receipt-B1.pdf', content: Buffer.from('%PDF-1.4').toString('base64') },
    ]);
  });

  it('omits the attachment field when there are none', async () => {
    await new BrevoEmailAdapter(config).send(message);
    expect(sentBody()).not.toHaveProperty('attachment');
  });
});

describe('BrevoEmailAdapter keys and refusals', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true, status: 201 });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  async function keySentFor(idempotencyKey: string): Promise<string> {
    await new BrevoEmailAdapter(config).send({ ...message, idempotencyKey });
    const [, init] = fetchMock.mock.lastCall as [string, { body: string }];
    return (JSON.parse(init.body) as { headers: { idempotencyKey: string } }).headers
      .idempotencyKey;
  }

  it('always sends a UUID, the same one for the same key', async () => {
    const long = 'subscription-expiring-6c16674b-126d-409e-8104-542f20f1535c-1798442907597-1';
    const sent = await keySentFor(long);
    expect(sent).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await keySentFor(long)).toBe(sent);
    expect(await keySentFor(`${long}2`)).not.toBe(sent);
    const uuid = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    expect(await keySentFor(uuid)).toBe(uuid);
  });

  it("logs Brevo's reason without the address", async () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: () => Promise.resolve({ code: 'invalid_parameter', message: 'bad asha@example.com' }),
    });
    await expect(new BrevoEmailAdapter(config).send(message)).rejects.toThrow();
    expect(log).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 400, reason: 'invalid_parameter: bad [email]' }),
    );
    log.mockRestore();
  });
});
