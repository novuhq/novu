import * as dns from 'node:dns';
import * as http from 'node:http';
import * as net from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetOutboundSsrfAllowListCacheForTests } from './outbound-ssrf-allow-list';
import { safeOutboundJsonRequest, safeOutboundRequest, safeOutboundStreamRequest } from './safe-outbound-http';

const ORIGINAL_ALLOW = process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS;
const ORIGINAL_PRODUCTION_ALLOW = process.env.NOVU_SAFE_OUTBOUND_ALLOW;
beforeAll(() => {
  process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS = '127.0.0.1';
});
afterAll(() => {
  if (ORIGINAL_ALLOW === undefined) {
    delete process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS;
  } else {
    process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS = ORIGINAL_ALLOW;
  }

  if (ORIGINAL_PRODUCTION_ALLOW === undefined) {
    delete process.env.NOVU_SAFE_OUTBOUND_ALLOW;
  } else {
    process.env.NOVU_SAFE_OUTBOUND_ALLOW = ORIGINAL_PRODUCTION_ALLOW;
  }

  resetOutboundSsrfAllowListCacheForTests();
});

function expectTraceHeadersStripped(hits: Array<{ headers: http.IncomingHttpHeaders }>) {
  expect(hits).toHaveLength(1);
  const hit = hits[0]!;

  expect(hit.headers.traceparent).toBeUndefined();
  expect(hit.headers.tracestate).toBeUndefined();
  expect(hit.headers.baggage).toBeUndefined();
  expect(hit.headers.b3).toBeUndefined();
  expect(hit.headers['x-b3-traceid']).toBeUndefined();
  expect(hit.headers['x-b3-spanid']).toBeUndefined();
  expect(hit.headers['x-b3-parentspanid']).toBeUndefined();
  expect(hit.headers['x-b3-sampled']).toBeUndefined();
  expect(hit.headers['x-b3-flags']).toBeUndefined();
  expect(hit.headers.newrelic).toBeUndefined();
  expect(hit.headers['x-newrelic-id']).toBeUndefined();
  expect(hit.headers['x-newrelic-transaction']).toBeUndefined();
  expect(hit.headers['sentry-trace']).toBeUndefined();
  expect(hit.headers['x-trace-id']).toBe('application-trace-id');
  expect(hit.headers['x-request-id']).toBe('application-request-id');
  expect(hit.headers.authorization).toBe('Bearer application-token');
}

describe('safe-outbound-http', () => {
  let upstream: http.Server;
  let upstreamUrl: string;
  let upstreamHits: Array<{
    url: string;
    method: string;
    headers: http.IncomingHttpHeaders;
    bodyChunks: Buffer[];
  }> = [];
  /** Optional handler injected per-test to override default upstream behaviour. */
  let respond: ((req: http.IncomingMessage, res: http.ServerResponse) => void) | null = null;

  beforeEach(async () => {
    upstreamHits = [];
    respond = null;

    upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        upstreamHits.push({
          url: req.url ?? '',
          method: req.method ?? 'GET',
          headers: req.headers,
          bodyChunks: chunks,
        });

        if (respond) {
          respond(req, res);

          return;
        }

        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, path: req.url }));
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()));
    const address = upstream.address();
    if (!address || typeof address === 'string') {
      throw new Error('Test upstream did not bind to a port');
    }
    upstreamUrl = `http://test-upstream.invalid:${address.port}`;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  /** Pin DNS to localhost. The hostname is bogus to ensure no real resolution happens. */
  function dnsLocalhost() {
    return vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);
  }

  describe('URL-level guards', () => {
    it('rejects credentials embedded in the URL', async () => {
      dnsLocalhost();

      await expect(safeOutboundRequest({ url: 'https://user:pass@example.com/x' })).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        reason: 'CREDENTIALS_IN_URL',
      });
    });

    it('rejects non-http(s) schemes', async () => {
      await expect(safeOutboundRequest({ url: 'ftp://example.com/' })).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        reason: 'UNSUPPORTED_SCHEME',
      });
      await expect(safeOutboundRequest({ url: 'gopher://example.com/' })).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        reason: 'UNSUPPORTED_SCHEME',
      });
      await expect(safeOutboundRequest({ url: 'file:///etc/passwd' })).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        reason: 'UNSUPPORTED_SCHEME',
      });
    });

    it('rejects literal localhost without DNS', async () => {
      const lookup = vi.spyOn(dns.promises, 'lookup');

      await expect(safeOutboundRequest({ url: 'http://localhost/x' })).rejects.toMatchObject({
        reason: 'BLOCKED_HOSTNAME',
      });
      expect(lookup).not.toHaveBeenCalled();
    });

    it('rejects metadata.google.internal without DNS', async () => {
      const lookup = vi.spyOn(dns.promises, 'lookup');

      await expect(safeOutboundRequest({ url: 'http://metadata.google.internal/x' })).rejects.toMatchObject({
        reason: 'BLOCKED_HOSTNAME',
      });
      expect(lookup).not.toHaveBeenCalled();
    });

    it('rejects malformed URLs', async () => {
      await expect(safeOutboundRequest({ url: 'not-a-url' })).rejects.toMatchObject({
        reason: 'INVALID_URL',
      });
    });
  });

  describe('DNS guards', () => {
    it('rejects hostnames that resolve to IPv4 RFC1918', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '192.168.1.10', family: 4 }] as never);

      await expect(safeOutboundRequest({ url: 'https://malicious.invalid/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
        resolvedAddress: '192.168.1.10',
      });
    });

    it('rejects hostnames that resolve to AWS metadata link-local', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '169.254.169.254', family: 4 }] as never);

      await expect(safeOutboundRequest({ url: 'https://metadata-attacker.invalid/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
        resolvedAddress: '169.254.169.254',
      });
    });

    it('rejects IPv6 link-local', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: 'fe80::1', family: 6 }] as never);

      await expect(safeOutboundRequest({ url: 'https://v6-attacker.invalid/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
      });
    });

    it('rejects IPv6 unique-local (fc00::/7)', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: 'fd12:3456:789a::1', family: 6 }] as never);

      await expect(safeOutboundRequest({ url: 'https://v6-ula.invalid/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
      });
    });

    it('rejects when ANY resolved address is private (mixed answer attack)', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([
        { address: '8.8.8.8', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ] as never);

      await expect(safeOutboundRequest({ url: 'https://mixed.invalid/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
        resolvedAddress: '10.0.0.5',
      });
    });

    it('rejects IPv4-mapped IPv6 of private addresses', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '::ffff:127.0.0.1', family: 6 }] as never);

      await expect(safeOutboundRequest({ url: 'https://mapped.invalid/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
      });
    });

    it('allows private ClusterIP targets when the hostname suffix is allow-listed', async () => {
      process.env.NOVU_SAFE_OUTBOUND_ALLOW = '.svc.cluster.local';
      resetOutboundSsrfAllowListCacheForTests();

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      const response = await safeOutboundJsonRequest<{ ok: boolean; path: string }>({
        url: `http://my-bridge.my-namespace.svc.cluster.local:${new URL(upstreamUrl).port}/ping`,
        method: 'GET',
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual({ ok: true, path: '/ping' });
    });

    it('never allows link-local or IMDS addresses even when allow-listed', async () => {
      process.env.NOVU_SAFE_OUTBOUND_ALLOW = '169.254.169.254,.metadata.internal';
      resetOutboundSsrfAllowListCacheForTests();

      await expect(safeOutboundRequest({ url: 'http://169.254.169.254/latest/meta-data/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
      });

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '169.254.169.254', family: 4 }] as never);

      await expect(safeOutboundRequest({ url: 'http://imds.metadata.internal/' })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
        resolvedAddress: '169.254.169.254',
      });
    });
  });

  describe('DNS rebinding defense', () => {
    it('uses a fresh DNS resolution per attempt instead of a cached result', async () => {
      // First call: validation pass (public IP). Second call: a private IP appears.
      // The safe client must consult DNS again on the second call rather than
      // reusing the first result.
      const lookup = vi
        .spyOn(dns.promises, 'lookup')
        .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never)
        .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never)
        .mockResolvedValueOnce([{ address: '10.0.0.5', family: 4 }] as never);

      const ok = await safeOutboundRequest({ url: `${upstreamUrl}/first` });
      expect(ok.statusCode).toBe(200);

      const ok2 = await safeOutboundRequest({ url: `${upstreamUrl}/second` });
      expect(ok2.statusCode).toBe(200);

      await expect(safeOutboundRequest({ url: `${upstreamUrl}/third` })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
        resolvedAddress: '10.0.0.5',
      });

      // 3 attempts → 3 DNS lookups (no caching window the attacker can exploit).
      expect(lookup).toHaveBeenCalledTimes(3);
    });
  });

  it('strips observability propagation headers while keeping application headers', async () => {
    dnsLocalhost();
    const headers = {
      traceparent: '00-trace-span-01',
      tracestate: 'vendor=value',
      baggage: 'tenant=secret',
      b3: 'trace-span-1',
      'x-b3-traceid': 'trace',
      'x-b3-spanid': 'span',
      'x-b3-parentspanid': 'parent',
      'x-b3-sampled': '1',
      'x-b3-flags': '1',
      newrelic: 'new-relic-payload',
      'x-newrelic-id': 'legacy-new-relic-id',
      'x-newrelic-transaction': 'legacy-new-relic-transaction',
      'sentry-trace': 'sentry-payload',
      'x-trace-id': 'application-trace-id',
      'x-request-id': 'application-request-id',
      authorization: 'Bearer application-token',
    };

    await safeOutboundRequest({
      url: `${upstreamUrl}/webhook`,
      method: 'POST',
      headers,
      body: { ok: true },
    });
    expectTraceHeadersStripped(upstreamHits);

    upstreamHits.length = 0;
    const streamed = await safeOutboundStreamRequest({
      url: `${upstreamUrl}/webhook`,
      method: 'POST',
      headers,
      body: { ok: true },
    });
    streamed.body.resume();
    expectTraceHeadersStripped(upstreamHits);
  });

  describe('redirect handling', () => {
    it('re-runs the SSRF policy on every Location target', async () => {
      // Upstream returns a redirect to a publicly-validated host whose DNS now
      // points at loopback — this is the classic public→private redirect trick.
      respond = (_req, res) => {
        res.writeHead(302, { location: 'https://evil-redirect.invalid/internal' });
        res.end();
      };

      const lookup = vi
        .spyOn(dns.promises, 'lookup')
        .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never) // initial host
        .mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }] as never); // redirect target

      await expect(safeOutboundRequest({ url: `${upstreamUrl}/start`, maxRedirects: 5 })).rejects.toMatchObject({
        reason: 'PRIVATE_IP',
        resolvedAddress: '169.254.169.254',
      });

      expect(lookup).toHaveBeenCalledTimes(2);
    });

    it('strips sensitive headers when a redirect crosses origin boundaries', async () => {
      let redirectTargetUrl = '';

      const secondUpstream = http.createServer((req, res) => {
        upstreamHits.push({
          url: req.url ?? '',
          method: req.method ?? 'GET',
          headers: req.headers,
          bodyChunks: [],
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      });

      await new Promise<void>((resolve) => secondUpstream.listen(0, '127.0.0.1', () => resolve()));
      const addr = secondUpstream.address();
      if (!addr || typeof addr === 'string') throw new Error('listen failed');
      redirectTargetUrl = `http://other-host.invalid:${addr.port}/elsewhere`;

      respond = (_req, res) => {
        res.writeHead(302, { location: redirectTargetUrl });
        res.end();
      };

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      try {
        await safeOutboundRequest({
          url: `${upstreamUrl}/start`,
          method: 'POST',
          headers: {
            authorization: 'Bearer secret',
            'novu-signature': 'v1,t=1,sig',
            'x-novu-signature': 'v1,t=1,sig',
            'x-trace-id': 'keep-me',
          },
          body: { sensitive: true },
        });

        expect(upstreamHits).toHaveLength(2);
        const [initialHit, redirectHit] = upstreamHits as [
          (typeof upstreamHits)[number],
          (typeof upstreamHits)[number],
        ];

        expect(initialHit.headers.authorization).toBe('Bearer secret');
        expect(initialHit.headers['novu-signature']).toBe('v1,t=1,sig');

        expect(redirectHit.headers.authorization).toBeUndefined();
        expect(redirectHit.headers['novu-signature']).toBeUndefined();
        expect(redirectHit.headers['x-novu-signature']).toBeUndefined();
        expect(redirectHit.headers['x-trace-id']).toBe('keep-me');
      } finally {
        // Always release the secondary listener even if the request or any
        // assertion above throws — otherwise the dangling socket can hang the
        // entire vitest worker.
        await new Promise<void>((resolve) => secondUpstream.close(() => resolve()));
      }
    });

    it('drops every non-allowlisted header when a redirect crosses origin boundaries', async () => {
      const secondUpstream = http.createServer((req, res) => {
        upstreamHits.push({ url: req.url ?? '', method: req.method ?? 'GET', headers: req.headers, bodyChunks: [] });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      });

      await new Promise<void>((resolve) => secondUpstream.listen(0, '127.0.0.1', () => resolve()));
      const addr = secondUpstream.address();
      if (!addr || typeof addr === 'string') throw new Error('listen failed');
      const redirectTargetUrl = `http://other-host.invalid:${addr.port}/elsewhere`;

      respond = (_req, res) => {
        res.writeHead(302, { location: redirectTargetUrl });
        res.end();
      };
      dnsLocalhost();

      try {
        await safeOutboundRequest({
          url: `${upstreamUrl}/start`,
          method: 'GET',
          headers: {
            'X-Api-Key': 'api-key-secret',
            'X-Webhook-Secret': 'webhook-secret',
            'x-custom-sms-key': 'user-chosen-header',
            Host: 'pinned-host.invalid',
            Accept: 'application/json',
            'x-request-id': 'keep-me',
          },
        });

        expect(upstreamHits).toHaveLength(2);
        const [initialHit, redirectHit] = upstreamHits as [
          (typeof upstreamHits)[number],
          (typeof upstreamHits)[number],
        ];

        expect(initialHit.headers['x-api-key']).toBe('api-key-secret');
        expect(redirectHit.headers['x-api-key']).toBeUndefined();
        expect(redirectHit.headers['x-webhook-secret']).toBeUndefined();
        expect(redirectHit.headers['x-custom-sms-key']).toBeUndefined();
        expect(redirectHit.headers.host).toBe(`other-host.invalid:${addr.port}`);
        expect(redirectHit.headers.accept).toBe('application/json');
        expect(redirectHit.headers['x-request-id']).toBe('keep-me');
      } finally {
        await new Promise<void>((resolve) => secondUpstream.close(() => resolve()));
      }
    });

    it.each(['DELETE', 'PUT', 'PATCH'] as const)(
      'refuses to follow a cross-origin 301/302 that would replay %s',
      async (method) => {
        respond = (_req, res) => {
          res.writeHead(302, { location: 'http://other-host.invalid:9999/elsewhere' });
          res.end();
        };
        dnsLocalhost();

        await expect(
          safeOutboundRequest({ url: `${upstreamUrl}/start`, method, headers: { 'X-Api-Key': 'secret' } })
        ).rejects.toMatchObject({
          name: 'SsrfBlockedError',
          reason: 'CROSS_ORIGIN_METHOD_PRESERVING_REDIRECT',
        });
        expect(upstreamHits).toHaveLength(1);
      }
    );

    it('still follows a same-origin 302 for DELETE', async () => {
      respond = (req, res) => {
        if (req.url === '/start') {
          res.writeHead(302, { location: '/moved' });
          res.end();

          return;
        }
        res.writeHead(204);
        res.end();
      };
      dnsLocalhost();

      const response = await safeOutboundRequest({ url: `${upstreamUrl}/start`, method: 'DELETE' });

      expect(response.statusCode).toBe(204);
      expect(upstreamHits.map((hit) => [hit.method, hit.url])).toEqual([
        ['DELETE', '/start'],
        ['DELETE', '/moved'],
      ]);
    });

    it('refuses to follow redirects to non-http(s) schemes', async () => {
      respond = (_req, res) => {
        res.writeHead(302, { location: 'file:///etc/passwd' });
        res.end();
      };

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      await expect(safeOutboundRequest({ url: `${upstreamUrl}/scheme-redirect` })).rejects.toMatchObject({
        reason: 'UNSUPPORTED_SCHEME',
      });
    });

    it('refuses to follow cross-origin 307 redirects (method-preserving)', async () => {
      // 307 must replay the original method+body against the new target. If
      // that target is a different origin, blanking the body would mask the
      // attempt; treat it as a hard stop instead.
      respond = (_req, res) => {
        res.writeHead(307, { location: 'http://other-host.invalid:9999/elsewhere' });
        res.end();
      };

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      await expect(
        safeOutboundRequest({
          url: `${upstreamUrl}/start`,
          method: 'POST',
          headers: { authorization: 'Bearer secret' },
          body: { sensitive: true },
        })
      ).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        reason: 'CROSS_ORIGIN_METHOD_PRESERVING_REDIRECT',
      });
    });

    it('refuses to follow cross-origin 308 redirects (method-preserving)', async () => {
      respond = (_req, res) => {
        res.writeHead(308, { location: 'http://other-host.invalid:9999/elsewhere' });
        res.end();
      };

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      await expect(
        safeOutboundRequest({
          url: `${upstreamUrl}/start`,
          method: 'POST',
          body: { sensitive: true },
        })
      ).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        reason: 'CROSS_ORIGIN_METHOD_PRESERVING_REDIRECT',
      });
    });

    it('allows same-origin 307 redirects (the body and method are safe to replay)', async () => {
      let hits = 0;
      respond = (_req, res) => {
        hits += 1;
        if (hits === 1) {
          // Self-redirect: same host, different path. Method-preserving is fine here.
          res.writeHead(307, { location: '/replayed' });
          res.end();

          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ replayed: true }));
      };

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      const response = await safeOutboundJsonRequest<{ replayed: boolean }>({
        url: `${upstreamUrl}/start`,
        method: 'POST',
        body: { keep: true },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual({ replayed: true });
      expect(upstreamHits).toHaveLength(2);
      const [, replayHit] = upstreamHits as [(typeof upstreamHits)[number], (typeof upstreamHits)[number]];
      expect(replayHit.method).toBe('POST');
      expect(JSON.parse(Buffer.concat(replayHit.bodyChunks).toString('utf8'))).toEqual({ keep: true });
    });
  });

  describe('happy path', () => {
    it('reaches a public host and pins to the resolved IP, preserving Host header', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      const response = await safeOutboundJsonRequest<{ ok: boolean; path: string }>({
        url: `${upstreamUrl}/ping`,
        method: 'POST',
        body: { hello: 'world' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual({ ok: true, path: '/ping' });
      expect(upstreamHits).toHaveLength(1);
      const hit = upstreamHits[0]!;
      expect(hit.headers.host).toContain('test-upstream.invalid');
    });

    it('parses JSON bodies served with a text/plain content-type', async () => {
      respond = (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(
          JSON.stringify({ resource: 'https://mcp.example.com/', authorization_servers: ['https://auth.example.com'] })
        );
      };

      vi.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);

      const response = await safeOutboundJsonRequest<{ resource: string; authorization_servers: string[] }>({
        url: `${upstreamUrl}/prm`,
        method: 'GET',
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual({
        resource: 'https://mcp.example.com/',
        authorization_servers: ['https://auth.example.com'],
      });
      expect(response.isJson).toBe(true);
    });

    it('keeps a non-json success body as text', async () => {
      respond = (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('not-json');
      };
      dnsLocalhost();

      const response = await safeOutboundJsonRequest({ url: `${upstreamUrl}/plain` });

      expect(response.statusCode).toBe(200);
      expect(response.isJson).toBe(false);
      expect(response.body).toBe('not-json');
    });
  });

  describe('timeouts', () => {
    function slowDrip(intervalMs: number, chunks: number) {
      respond = (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        let sent = 0;
        const timer = setInterval(() => {
          if (res.destroyed || sent >= chunks) {
            clearInterval(timer);
            if (!res.destroyed) res.end();

            return;
          }
          sent += 1;
          res.write('x');
        }, intervalMs);
        res.on('close', () => clearInterval(timer));
      };
    }

    it('aborts a slow-drip response at timeoutMs even though the socket never goes idle', async () => {
      slowDrip(30, 50);
      dnsLocalhost();

      const startedAt = Date.now();
      await expect(safeOutboundRequest({ url: `${upstreamUrl}/drip`, timeoutMs: 150 })).rejects.toMatchObject({
        code: 'ETIMEDOUT',
      });
      const elapsed = Date.now() - startedAt;

      expect(elapsed).toBeGreaterThanOrEqual(140);
      expect(elapsed).toBeLessThan(600);
    });

    it('does not cap a streamed body by timeoutMs once headers arrived', async () => {
      slowDrip(30, 10);
      dnsLocalhost();

      const response = await safeOutboundStreamRequest({
        url: `${upstreamUrl}/drip`,
        timeoutMs: 100,
        idleTimeoutMs: 500,
      });
      const chunks: Buffer[] = [];

      for await (const chunk of response.body) {
        chunks.push(Buffer.from(chunk));
      }

      expect(Buffer.concat(chunks).toString('utf8')).toBe('x'.repeat(10));
    });

    it('aborts a streamed request whose response headers drip in past timeoutMs', async () => {
      // Raw socket: send the status line, then one header line every 30ms so the socket never idles.
      const dripServer = net.createServer((socket) => {
        socket.once('data', () => {
          socket.write('HTTP/1.1 200 OK\r\n');
          let sent = 0;
          const timer = setInterval(() => {
            if (socket.destroyed || sent >= 100) {
              clearInterval(timer);

              return;
            }
            sent += 1;
            socket.write(`x-drip-${sent}: 1\r\n`);
          }, 30);
          socket.on('close', () => clearInterval(timer));
        });
        socket.on('error', () => {});
      });
      await new Promise<void>((resolve) => dripServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = dripServer.address();
      if (!addr || typeof addr === 'string') throw new Error('listen failed');
      dnsLocalhost();

      try {
        const startedAt = Date.now();
        await expect(
          safeOutboundStreamRequest({ url: `http://drip-host.invalid:${addr.port}/`, timeoutMs: 150 })
        ).rejects.toMatchObject({ code: 'ETIMEDOUT' });
        const elapsed = Date.now() - startedAt;

        expect(elapsed).toBeGreaterThanOrEqual(140);
        expect(elapsed).toBeLessThan(600);
      } finally {
        await new Promise<void>((resolve) => dripServer.close(() => resolve()));
      }
    });

    it('leaves no deadline running when the request cannot be created', async () => {
      dnsLocalhost();

      await expect(
        safeOutboundStreamRequest({
          url: `${upstreamUrl}/start`,
          timeoutMs: 50,
          headers: { 'bad header': 'value' },
        })
      ).rejects.toMatchObject({ code: 'ERR_INVALID_HTTP_TOKEN' });

      // A leftover timer would fire here and surface as an unhandled error, failing the run.
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
  });

  describe('safeOutboundStreamRequest', () => {
    it('follows a redirect without reading the rest of its body', async () => {
      respond = (req, res) => {
        if (req.url === '/start') {
          res.writeHead(302, { location: `${upstreamUrl}/done`, 'content-length': '1000000' });
          res.write(Buffer.alloc(1024, 1));

          return;
        }

        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
      };
      dnsLocalhost();

      const response = await safeOutboundStreamRequest({
        url: `${upstreamUrl}/start`,
        idleTimeoutMs: 500,
      });
      const chunks: Buffer[] = [];

      for await (const chunk of response.body) {
        chunks.push(Buffer.from(chunk));
      }

      expect(response.statusCode).toBe(200);
      expect(Buffer.concat(chunks).toString('utf8')).toBe('ok');
      expect(upstreamHits.map((hit) => hit.url)).toEqual(['/start', '/done']);
    });

    it('still rejects an oversized redirect body on the buffered client', async () => {
      respond = (req, res) => {
        if (req.url === '/start') {
          res.writeHead(302, { location: `${upstreamUrl}/done` });
          res.end('0123456789');

          return;
        }

        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
      };
      dnsLocalhost();

      await expect(
        safeOutboundRequest({
          url: `${upstreamUrl}/start`,
          maxResponseBytes: 4,
        })
      ).rejects.toThrow(/maximum size/i);
      expect(upstreamHits.map((hit) => hit.url)).toEqual(['/start']);
    });
  });
});
