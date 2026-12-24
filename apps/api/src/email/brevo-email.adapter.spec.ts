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
