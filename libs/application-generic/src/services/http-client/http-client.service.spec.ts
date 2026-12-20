import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from 'chai';
import { HttpClientService } from './http-client.service';
import { HttpClientError, HttpClientErrorType } from './http-client.types';

type RetryEvent = { attemptCount: number; statusCode?: number; errorCode?: string; delay: number };

const ORIGINAL_ALLOW = process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS;

function createService(): HttpClientService {
  const logger = {
    setContext: () => {},
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;

  return new HttpClientService(logger);
}

describe('HttpClientService — SSRF-safe path retries', () => {
  let server: http.Server;
  let baseUrl: string;
  let hitCount: number;
  let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;

  beforeAll(() => {
    process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS = '127.0.0.1';
  });

  afterAll(() => {
    if (ORIGINAL_ALLOW === undefined) {
      delete process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS;
    } else {
      process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS = ORIGINAL_ALLOW;
    }
  });

  beforeEach(async () => {
    hitCount = 0;
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };

    server = http.createServer((req, res) => {
      hitCount += 1;
      handler(req, res);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('retries on a retryable status code and eventually succeeds', async () => {
    const retries: RetryEvent[] = [];
    handler = (_req, res) => {
      if (hitCount < 3) {
        res.writeHead(503);
        res.end('try again');

        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };

    const service = createService();
    const response = await service.request<{ ok: boolean }>({
      url: baseUrl,
      method: 'GET',
      enforceSsrfProtection: true,
      retry: { limit: 3 },
      onRetry: (event) => retries.push(event),
    });

    expect(response.statusCode).to.equal(200);
    expect(response.body).to.deep.equal({ ok: true });
    expect(hitCount).to.equal(3);
    expect(retries).to.have.lengthOf(2);
    expect(retries[0]).to.include({ attemptCount: 1, statusCode: 503 });
    expect(retries[1]).to.include({ attemptCount: 2, statusCode: 503 });
  });

  it('throws after exhausting the retry budget', async () => {
    const retries: RetryEvent[] = [];
    handler = (_req, res) => {
      res.writeHead(503);
      res.end('always down');
    };

    const service = createService();
    let caught: unknown;
    try {
      await service.request({
        url: baseUrl,
        method: 'GET',
        enforceSsrfProtection: true,
        retry: { limit: 2 },
        onRetry: (event) => retries.push(event),
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(HttpClientError);
    expect((caught as HttpClientError).statusCode).to.equal(503);
    // 1 initial attempt + 2 retries.
    expect(hitCount).to.equal(3);
    expect(retries).to.have.lengthOf(2);
  });

  it('does not retry on a non-retryable status code', async () => {
    const retries: RetryEvent[] = [];
    handler = (_req, res) => {
      res.writeHead(400);
      res.end('bad request');
    };

    const service = createService();
    let caught: unknown;
    try {
      await service.request({
        url: baseUrl,
        method: 'GET',
        enforceSsrfProtection: true,
        retry: { limit: 3 },
        onRetry: (event) => retries.push(event),
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(HttpClientError);
    expect((caught as HttpClientError).statusCode).to.equal(400);
    expect(hitCount).to.equal(1);
    expect(retries).to.have.lengthOf(0);
  });

  it('rejects a 2xx body that is not JSON as a parse error, like the non-SSRF path', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!DOCTYPE html><html><body>Welcome</body></html>');
    };

    const service = createService();
    let caught: unknown;
    try {
      await service.request({
        url: baseUrl,
        method: 'GET',
        enforceSsrfProtection: true,
        retry: { limit: 3 },
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(HttpClientError);
    expect((caught as HttpClientError).type).to.equal(HttpClientErrorType.PARSE_ERROR);
    expect((caught as HttpClientError).statusCode).to.equal(200);
    expect(hitCount).to.equal(1);
  });

  it('accepts an empty 2xx body', async () => {
    handler = (_req, res) => {
      res.writeHead(204);
      res.end();
    };

    const service = createService();
    const response = await service.request({
      url: baseUrl,
      method: 'GET',
      enforceSsrfProtection: true,
    });

    expect(response.statusCode).to.equal(204);
  });

  it('does not retry an SSRF policy rejection', async () => {
    const retries: RetryEvent[] = [];
    const service = createService();

    let caught: unknown;
    try {
      await service.request({
        url: 'http://localhost/blocked',
        method: 'GET',
        enforceSsrfProtection: true,
        retry: { limit: 3 },
        onRetry: (event) => retries.push(event),
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(HttpClientError);
    expect((caught as HttpClientError).type).to.equal(HttpClientErrorType.SSRF_BLOCKED);
    expect(retries).to.have.lengthOf(0);
  });

  it('retries on a socket timeout (ETIMEDOUT)', async () => {
    const retries: RetryEvent[] = [];
    handler = (_req, res) => {
      // Never respond within the timeout window on the first attempt; respond fast afterwards.
      if (hitCount < 2) {
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };

    const service = createService();
    const response = await service.request<{ ok: boolean }>({
      url: baseUrl,
      method: 'GET',
      timeout: 150,
      enforceSsrfProtection: true,
      retry: { limit: 2 },
      onRetry: (event) => retries.push(event),
    });

    expect(response.statusCode).to.equal(200);
    expect(retries).to.have.lengthOf(1);
    expect(retries[0]).to.include({ attemptCount: 1, errorCode: 'ETIMEDOUT' });
  });

  it('classifies an exhausted timeout as TIMEOUT and preserves the ETIMEDOUT code', async () => {
    handler = () => {
      // Never respond so every attempt hits the socket timeout.
    };

    const service = createService();
    let caught: unknown;
    try {
      await service.request({
        url: baseUrl,
        method: 'GET',
        timeout: 100,
        enforceSsrfProtection: true,
        retry: { limit: 1 },
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(HttpClientError);
    expect((caught as HttpClientError).type).to.equal(HttpClientErrorType.TIMEOUT);
    expect((caught as HttpClientError).networkCode).to.equal('ETIMEDOUT');
  });
});

describe('HttpClientService — per-request ca', () => {
  it('refuses a custom ca on the SSRF-safe path, which follows redirects to arbitrary hosts', async () => {
    let caught: unknown;
    try {
      await createService().request({
        url: 'https://example.com/',
        method: 'GET',
        ca: ['-----BEGIN CERTIFICATE-----'],
        enforceSsrfProtection: true,
      });
    } catch (error) {
      caught = error;
    }

    expect((caught as Error).message).to.contain('`ca` cannot be combined with `enforceSsrfProtection`');
  });
});

describe('HttpClientService — pre-serialized body', () => {
  // Signed callers hash the exact text they send, so a re-serialized body would break their signature.
  const SIGNED_BODY = '{ "amount": 1.0, "name": "Ren\\u00e9", "nested": {"b":2,"a":1} }';

  let server: http.Server;
  let baseUrl: string;
  let received: { body: string; contentType: string | undefined }[];

  beforeAll(() => {
    process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS = '127.0.0.1';
  });

  afterAll(() => {
    if (ORIGINAL_ALLOW === undefined) {
      delete process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS;
    } else {
      process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS = ORIGINAL_ALLOW;
    }
  });

  beforeEach(async () => {
    received = [];
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push({ body: Buffer.concat(chunks).toString('utf8'), contentType: req.headers['content-type'] });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  for (const [path, enforceSsrfProtection] of [
    ['got', false],
    ['SSRF-safe', true],
  ] as const) {
    for (const responseType of ['json', 'text'] as const) {
      it(`sends a string body byte for byte as JSON on the ${path} path (${responseType} response)`, async () => {
        await createService().request({
          url: baseUrl,
          method: 'POST',
          body: SIGNED_BODY,
          responseType,
          enforceSsrfProtection,
        });

        expect(received).to.deep.equal([{ body: SIGNED_BODY, contentType: 'application/json' }]);
      });
    }

    it(`keeps a content-type the caller set on the ${path} path`, async () => {
      await createService().request({
        url: baseUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: SIGNED_BODY,
        enforceSsrfProtection,
      });

      expect(received).to.deep.equal([{ body: SIGNED_BODY, contentType: 'application/json; charset=utf-8' }]);
    });

    it(`still serializes an object body as JSON on the ${path} path`, async () => {
      await createService().request({ url: baseUrl, method: 'POST', body: { b: 2, a: 1 }, enforceSsrfProtection });

      expect(received).to.deep.equal([{ body: '{"b":2,"a":1}', contentType: 'application/json' }]);
    });
  }
});
