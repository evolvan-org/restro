import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { Logger } from '@nestjs/common';

import { loggingFetch } from './assistant-model';

describe('loggingFetch', () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/busy') {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'This model is experiencing high demand' } }));
        return;
      }
      res.writeHead(200).end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  afterEach(() => jest.restoreAllMocks());

  it('logs a provider error with its status and message, and still returns the body', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const response = await loggingFetch('gemini/x')(`${url}/busy`);
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('high demand');
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/gemini\/x HTTP 503 after \d+ms: .*high demand/),
    );
  });

  it('logs a successful call at log level', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await loggingFetch('gemini/x')(`${url}/ok`);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/gemini\/x HTTP 200 after \d+ms/));
  });
});
