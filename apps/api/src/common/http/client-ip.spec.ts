import type { Request } from 'express';

import { clientIp } from './client-ip';

const request = (ip: string | undefined, remoteAddress: string | undefined): Request =>
  ({ ip, socket: { remoteAddress } }) as unknown as Request;

describe('clientIp', () => {
  it('prefers request.ip, then the socket address, then a fixed placeholder', () => {
    expect(clientIp(request('203.0.113.7', '10.0.0.1'))).toBe('203.0.113.7');
    expect(clientIp(request(undefined, '10.0.0.1'))).toBe('10.0.0.1');
    expect(clientIp(request(undefined, undefined))).toBe('unknown');
  });
});
