import type { ConfigService } from '@nestjs/config';

import { MetaGraphClient, MetaGraphError } from './meta-graph.client';

const env: Record<string, string> = {
  WA_APP_ID: 'app-1',
  WA_APP_SECRET: 'secret',
  WA_API_VERSION: 'v21.0',
};
const client = new MetaGraphClient({ get: (k: string) => env[k] } as unknown as ConfigService);

function respond(status: number, body: unknown) {
  return jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

afterEach(() => jest.restoreAllMocks());

describe('MetaGraphClient.sharedWabaIds', () => {
  it('reads WABA IDs from the token’s whatsapp_business_management grant', async () => {
    const fetchSpy = respond(200, {
      data: {
        granular_scopes: [
          { scope: 'business_management', target_ids: ['900'] },
          { scope: 'whatsapp_business_management', target_ids: ['111', '112'] },
          { scope: 'whatsapp_business_messaging', target_ids: ['111'] },
        ],
      },
    });

    await expect(client.sharedWabaIds('user-token')).resolves.toEqual(['111', '112']);

    const url = new URL(String(fetchSpy.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/v21.0/debug_token');
    expect(url.searchParams.get('input_token')).toBe('user-token');
    expect(url.searchParams.get('access_token')).toBe('app-1|secret');
  });

  it('returns no IDs when the grant has none', async () => {
    respond(200, { data: { granular_scopes: [{ scope: 'whatsapp_business_management' }] } });
    await expect(client.sharedWabaIds('user-token')).resolves.toEqual([]);
  });

  it('raises Meta’s error', async () => {
    respond(400, { error: { code: 190, message: 'Invalid token' } });
    await expect(client.sharedWabaIds('bad')).rejects.toBeInstanceOf(MetaGraphError);
  });
});

describe('MetaGraphClient.listPhoneNumbers', () => {
  it('lists the WABA’s numbers with the token', async () => {
    const fetchSpy = respond(200, {
      data: [
        { id: '222', display_phone_number: '+91 75890 08005', verified_name: 'Spice Garden' },
        { id: '333' },
      ],
    });

    await expect(client.listPhoneNumbers('111', 'user-token')).resolves.toEqual([
      { id: '222', displayPhoneNumber: '+91 75890 08005', verifiedName: 'Spice Garden' },
      { id: '333', displayPhoneNumber: '', verifiedName: '' },
    ]);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(String(url)).toContain('/v21.0/111/phone_numbers?fields=');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer user-token');
  });
});
