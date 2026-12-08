import type { ConfigService } from '@nestjs/config';

import { WaTokenCipher } from './wa-token-cipher';
import { WhatsAppDeliveryError } from './whatsapp.types';

const KEY = 'a'.repeat(64);

function cipher(key: string | undefined): WaTokenCipher {
  return new WaTokenCipher({ get: () => key } as unknown as ConfigService);
}

describe('WaTokenCipher', () => {
  it('round-trips a token without storing it in clear', () => {
    const c = cipher(KEY);
    const stored = c.encrypt('EAAG-secret-token');
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain('EAAG-secret-token');
    expect(c.decrypt(stored)).toBe('EAAG-secret-token');
  });

  it('uses a fresh IV so the same token encrypts differently', () => {
    const c = cipher(KEY);
    expect(c.encrypt('t')).not.toBe(c.encrypt('t'));
  });

  it('passes through a plaintext token set by hand', () => {
    expect(cipher(undefined).decrypt('EAAG-plain')).toBe('EAAG-plain');
  });

  it('fails as a delivery error with the wrong key, so senders log instead of crashing', () => {
    const stored = cipher(KEY).encrypt('t');
    expect(() => cipher('b'.repeat(64)).decrypt(stored)).toThrow(WhatsAppDeliveryError);
    expect(() => cipher(undefined).decrypt(stored)).toThrow(WhatsAppDeliveryError);
  });
});
