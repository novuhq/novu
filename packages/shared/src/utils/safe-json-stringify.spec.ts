import { describe, expect, it } from 'vitest';
import { safeJsonStringify } from './safe-json-stringify';

describe('safeJsonStringify', () => {
  it('stringifies plain objects', () => {
    expect(safeJsonStringify({ a: 1 })).toBe('{"a":1}');
  });

  it('does not throw on circular references', () => {
    const a: Record<string, unknown> = { name: 'a' };
    const b: Record<string, unknown> = { name: 'b' };
    a.ref = b;
    b.ref = a;

    const result = safeJsonStringify(a);

    expect(result).toContain('"ref"');
    expect(result).toContain('[Circular]');
  });

  it('handles TLSSocket-like axios error shape without throwing', () => {
    const socket = { parser: {} as { socket?: unknown } };
    socket.parser.socket = socket;

    const err = {
      message: 'request failed',
      config: { url: 'https://example.com' },
      request: { socket },
    };

    const result = safeJsonStringify(err);

    expect(result).toContain('request failed');
    expect(result).toContain('[Circular]');
  });

  it('keeps duplicate object references that are not circular', () => {
    const shared = { x: 1 };
    const root = { a: shared, b: shared };

    const result = safeJsonStringify(root);

    expect(result).toBe('{"a":{"x":1},"b":{"x":1}}');
  });

  describe('credential redaction', () => {
    it('redacts the request headers and auth of an axios error', () => {
      const err = {
        message: 'Request failed with status code 401',
        config: {
          url: 'https://api.provider.com/v3/mail/send',
          headers: {
            Authorization: 'Bearer provider-secret',
            'api-key': 'provider-secret',
            'X-Postmark-Server-Token': 'provider-secret',
            'Content-Type': 'application/json',
          },
          auth: { username: 'api', password: 'provider-secret' },
        },
        response: { status: 401, data: { errors: [{ message: 'unauthorized' }] } },
      };

      const result = safeJsonStringify(err);
      const parsed = JSON.parse(result);

      expect(result).not.toContain('provider-secret');
      expect(parsed.config.headers['Content-Type']).toBe('application/json');
      expect(parsed.config.headers.Authorization).toBe('[Redacted]');
      expect(parsed.config.auth).toBe('[Redacted]');
      expect(parsed.config.url).toBe('https://api.provider.com/v3/mail/send');
      expect(parsed.response.data.errors[0].message).toBe('unauthorized');
    });

    it('redacts headers serialized through toJSON, like AxiosHeaders', () => {
      const headers = { toJSON: () => ({ authorization: 'Basic provider-secret', accept: '*/*' }) };

      const result = safeJsonStringify({ config: { headers } });

      expect(result).not.toContain('provider-secret');
      expect(JSON.parse(result).config.headers.accept).toBe('*/*');
    });

    it('redacts credential keys anywhere in the error', () => {
      const result = safeJsonStringify({
        apiKey: 'provider-secret',
        nested: { access_token: 'provider-secret', client_secret: 'provider-secret', password: 'provider-secret' },
        request: { _header: 'POST / HTTP/1.1\r\nAuthorization: Bearer provider-secret' },
      });

      expect(result).not.toContain('provider-secret');
    });

    it('keeps fields that only look like credentials by name', () => {
      const result = safeJsonStringify({ deviceToken: 'device-1', tokenType: 'fcm', message: 'invalid token' });

      expect(JSON.parse(result)).toEqual({ deviceToken: 'device-1', tokenType: 'fcm', message: 'invalid token' });
    });

    it('still catches a headers object that points back at itself', () => {
      const headers: Record<string, unknown> = { authorization: 'provider-secret' };
      headers.self = headers;

      const result = safeJsonStringify({ config: { headers } });

      expect(result).not.toContain('provider-secret');
      expect(result).toContain('[Circular]');
    });
  });
});
