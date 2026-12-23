import { ENDPOINT_TYPES, MASKED_SECRET_FILL, maskSecret } from '@novu/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  decryptChannelEndpoint,
  encryptChannelEndpoint,
  maskChannelEndpoint,
  restoreMaskedChannelEndpoint,
} from './encrypt-channel-endpoint';

describe('encryptChannelEndpoint / decryptChannelEndpoint', () => {
  const novuSubMask = 'nvsk.';
  const previousEncryptionKey = process.env.STORE_ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.STORE_ENCRYPTION_KEY = previousEncryptionKey || 'XgVGHwIk^42&8v&xFowz1mp6^P3r*9l0';
  });

  afterAll(() => {
    if (previousEncryptionKey === undefined) {
      delete process.env.STORE_ENCRYPTION_KEY;
    } else {
      process.env.STORE_ENCRYPTION_KEY = previousEncryptionKey;
    }
  });

  it('encrypts tool_webhook url with the Novu encryption prefix and round-trips', () => {
    const endpoint = { url: 'https://hooks.example.com/inbound' };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, endpoint);

    expect(encrypted.url.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.url).not.toEqual(endpoint.url);

    const decrypted = decryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, encrypted);
    expect(decrypted.url).toEqual(endpoint.url);
  });

  it('encrypts tool_webhook header values and leaves header keys and method plaintext', () => {
    const endpoint = {
      url: 'https://hooks.example.com/inbound',
      headers: { Authorization: 'Bearer secret-token', 'X-Custom': 'value' },
      method: 'POST' as const,
    };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, endpoint);

    expect(encrypted.method).toEqual('POST');
    expect(Object.keys(encrypted.headers!)).toEqual(['Authorization', 'X-Custom']);
    expect(encrypted.headers!.Authorization.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.headers!.Authorization).not.toEqual(endpoint.headers.Authorization);
    expect(encrypted.headers!['X-Custom'].startsWith(novuSubMask)).toBe(true);

    const decrypted = decryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, encrypted);
    expect(decrypted.headers).toEqual(endpoint.headers);
    expect(decrypted.method).toEqual(endpoint.method);
  });

  it('encrypts pagerduty_service routingKey and preserves region as plaintext', () => {
    const endpoint = { routingKey: 'R0UTINGK3YEXAMPLE000000000000000', region: 'eu' as const };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.PAGERDUTY_SERVICE, endpoint);

    expect(encrypted.routingKey.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.routingKey).not.toEqual(endpoint.routingKey);
    expect(encrypted.region).toEqual('eu');

    const decrypted = decryptChannelEndpoint(ENDPOINT_TYPES.PAGERDUTY_SERVICE, encrypted);
    expect(decrypted.routingKey).toEqual(endpoint.routingKey);
    expect(decrypted.region).toEqual('eu');
  });

  it('encrypts opsgenie_integration apiKey and preserves region as plaintext', () => {
    const endpoint = { apiKey: 'eb243592-faa2-4ba2-a551-1afdf565c889', region: 'eu' as const };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.OPSGENIE_INTEGRATION, endpoint);

    expect(encrypted.apiKey.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.apiKey).not.toEqual(endpoint.apiKey);
    expect(encrypted.region).toEqual('eu');

    const decrypted = decryptChannelEndpoint(ENDPOINT_TYPES.OPSGENIE_INTEGRATION, encrypted);
    expect(decrypted.apiKey).toEqual(endpoint.apiKey);
    expect(decrypted.region).toEqual('eu');
  });

  it('encrypts grafana_oncall_integration url and authToken and round-trips', () => {
    const endpoint = {
      url: 'https://acme.grafana.net/integrations/v1/formatted_webhook/m12xmIjOcgwH74UF8CN4dk0Dh/',
      authToken: 'glsa_abc123',
    };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION, endpoint);

    expect(encrypted.url.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.url).not.toEqual(endpoint.url);
    expect(encrypted.authToken?.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.authToken).not.toEqual(endpoint.authToken);

    const decrypted = decryptChannelEndpoint(ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION, encrypted);
    expect(decrypted).toEqual(endpoint);
  });

  it('encrypts grafana_oncall_integration url when authToken is omitted', () => {
    const endpoint = {
      url: 'https://acme.grafana.net/integrations/v1/formatted_webhook/m12xmIjOcgwH74UF8CN4dk0Dh/',
    };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION, endpoint);

    expect(encrypted.url.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.authToken).toBeUndefined();

    const decrypted = decryptChannelEndpoint(ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION, encrypted);
    expect(decrypted).toEqual(endpoint);
  });

  it('passes through unknown endpoint types unchanged (e.g. chat webhook)', () => {
    const endpoint = { url: 'https://hooks.slack.com/services/T/B/X', channel: '#alerts' };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.WEBHOOK, endpoint);

    expect(encrypted).toEqual(endpoint);
    expect(encrypted.url).toEqual(endpoint.url);

    const decrypted = decryptChannelEndpoint(ENDPOINT_TYPES.WEBHOOK, encrypted);
    expect(decrypted).toEqual(endpoint);
  });

  it('encryption and decryption are idempotent', () => {
    const endpoint = {
      url: 'https://hooks.example.com/inbound',
      headers: { Authorization: 'Bearer secret' },
    };
    const onePass = encryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, endpoint);
    const twoPass = encryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, onePass);

    expect(twoPass).toEqual(onePass);

    const legacy = { url: 'https://hooks.example.com/legacy' };
    const decryptedLegacy = decryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, legacy);
    expect(decryptedLegacy.url).toEqual(legacy.url);
  });

  it('skips empty-string values', () => {
    const endpoint = {
      url: '',
      headers: { Authorization: '', 'X-Custom': 'value' },
    };
    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, endpoint);

    expect(encrypted.url).toEqual('');
    expect(encrypted.headers!.Authorization).toEqual('');
    expect(encrypted.headers!['X-Custom'].startsWith(novuSubMask)).toBe(true);
  });

  it('still encrypts string header secrets when a non-string header value is present', () => {
    const endpoint = {
      url: 'https://hooks.example.com/inbound',
      headers: {
        Authorization: 'Bearer secret-token',
        'X-Bypass': 1,
      },
    } as { url: string; headers: Record<string, string | number> };

    const encrypted = encryptChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, endpoint as never);

    expect(encrypted.headers!.Authorization.startsWith(novuSubMask)).toBe(true);
    expect(encrypted.headers!.Authorization).not.toEqual('Bearer secret-token');
    expect((encrypted.headers as Record<string, unknown>)['X-Bypass']).toBe(1);
  });
});

describe('maskChannelEndpoint', () => {
  const mask = (value: string) => `masked(${value})`;

  it('masks each endpoint type secret fields and leaves the other fields as they are', () => {
    expect(
      maskChannelEndpoint(ENDPOINT_TYPES.PAGERDUTY_SERVICE, { routingKey: 'R0UTINGK3Y', region: 'eu' }, mask)
    ).toEqual({ routingKey: 'masked(R0UTINGK3Y)', region: 'eu' });
    expect(
      maskChannelEndpoint(ENDPOINT_TYPES.OPSGENIE_INTEGRATION, { apiKey: 'eb243592', region: 'us' }, mask)
    ).toEqual({ apiKey: 'masked(eb243592)', region: 'us' });
    expect(
      maskChannelEndpoint(
        ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
        { url: 'https://acme.grafana.net/hook', authToken: 'glsa_abc123' },
        mask
      )
    ).toEqual({ url: 'masked(https://acme.grafana.net/hook)', authToken: 'masked(glsa_abc123)' });
  });

  it('masks a tool webhook url and every header value, and keeps header names and the method', () => {
    const masked = maskChannelEndpoint(
      ENDPOINT_TYPES.TOOL_WEBHOOK,
      {
        url: 'https://hooks.example.com/inbound',
        headers: { Authorization: 'Bearer secret-token', 'X-Custom': 'value' },
        method: 'POST',
      },
      mask
    );

    expect(masked).toEqual({
      url: 'masked(https://hooks.example.com/inbound)',
      headers: { Authorization: 'masked(Bearer secret-token)', 'X-Custom': 'masked(value)' },
      method: 'POST',
    });
  });

  it('keeps empty values empty', () => {
    const masked = maskChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, { url: '', headers: { Authorization: '' } }, mask);

    expect(masked).toEqual({ url: '', headers: { Authorization: '' } });
  });

  it('leaves endpoint types without secrets alone', () => {
    const endpoint = { url: 'https://hooks.slack.com/services/T/B/X', channel: '#alerts' };

    expect(maskChannelEndpoint(ENDPOINT_TYPES.WEBHOOK, endpoint, mask)).toEqual(endpoint);
    expect(maskChannelEndpoint(ENDPOINT_TYPES.SLACK_CHANNEL, { channelId: 'C123' }, mask)).toEqual({
      channelId: 'C123',
    });
  });
});

describe('restoreMaskedChannelEndpoint', () => {
  const stored = {
    url: 'https://hooks.example.com/inbound/secret-path',
    headers: { Authorization: 'Bearer secret-token', 'X-Custom': 'custom-value' },
    method: 'POST' as const,
  };

  it('puts the stored secret back where the fill or the stored value mask was sent', () => {
    const restored = restoreMaskedChannelEndpoint(
      ENDPOINT_TYPES.TOOL_WEBHOOK,
      {
        url: maskSecret(stored.url),
        headers: { Authorization: MASKED_SECRET_FILL, 'X-Custom': maskSecret(stored.headers['X-Custom']) },
        method: 'PUT',
      },
      stored
    );

    expect(restored).toEqual({ endpoint: { ...stored, method: 'PUT' }, unresolvedKeys: [], urlChangedKeys: [] });
  });

  it('keeps the stored headers only while the url stays the same, so they never go to a new one', () => {
    const maskedHeaders = { Authorization: maskSecret(stored.headers.Authorization), 'X-Custom': MASKED_SECRET_FILL };

    expect(
      restoreMaskedChannelEndpoint(
        ENDPOINT_TYPES.TOOL_WEBHOOK,
        { url: 'https://attacker.example.com/inbound', headers: maskedHeaders },
        stored
      )
    ).toEqual({
      endpoint: { url: 'https://attacker.example.com/inbound', headers: maskedHeaders },
      unresolvedKeys: [],
      urlChangedKeys: ['headers.Authorization', 'headers.X-Custom'],
    });
    expect(
      restoreMaskedChannelEndpoint(ENDPOINT_TYPES.TOOL_WEBHOOK, { url: stored.url, headers: maskedHeaders }, stored)
        .endpoint
    ).toEqual({ url: stored.url, headers: stored.headers });
  });

  it('applies the same rule to a Grafana authToken, which is sent to the url', () => {
    const grafana = { url: 'https://acme.grafana.net/hook/old', authToken: 'glsa_stored_token_123' };

    expect(
      restoreMaskedChannelEndpoint(
        ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
        { url: 'https://acme.grafana.net/hook/new', authToken: MASKED_SECRET_FILL },
        grafana
      ).urlChangedKeys
    ).toEqual(['authToken']);
    expect(
      restoreMaskedChannelEndpoint(
        ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
        { url: maskSecret(grafana.url), authToken: MASKED_SECRET_FILL },
        grafana
      )
    ).toEqual({ endpoint: grafana, unresolvedKeys: [], urlChangedKeys: [] });
  });

  it('reports a mask that matches no stored secret, keyed by field and header name', () => {
    const restored = restoreMaskedChannelEndpoint(
      ENDPOINT_TYPES.TOOL_WEBHOOK,
      {
        url: `https://${MASKED_SECRET_FILL}other`,
        headers: { Authorization: maskSecret('another-secret-token'), 'X-New': MASKED_SECRET_FILL },
      },
      stored
    );

    expect(restored.unresolvedKeys).toEqual(['url', 'headers.Authorization', 'headers.X-New']);
  });

  it('passes plain values through unchanged', () => {
    const endpoint = { routingKey: 'NEWROUTINGKEY000', region: 'eu' as const };

    expect(
      restoreMaskedChannelEndpoint(ENDPOINT_TYPES.PAGERDUTY_SERVICE, endpoint, {
        routingKey: 'OLDROUTINGKEY000',
        region: 'eu',
      })
    ).toEqual({ endpoint, unresolvedKeys: [], urlChangedKeys: [] });
  });

  it('restores each endpoint type secret fields', () => {
    expect(
      restoreMaskedChannelEndpoint(
        ENDPOINT_TYPES.OPSGENIE_INTEGRATION,
        { apiKey: maskSecret('eb243592-faa2-4ba2'), region: 'us' },
        { apiKey: 'eb243592-faa2-4ba2', region: 'eu' }
      )
    ).toEqual({ endpoint: { apiKey: 'eb243592-faa2-4ba2', region: 'us' }, unresolvedKeys: [], urlChangedKeys: [] });
    expect(
      restoreMaskedChannelEndpoint(
        ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
        { url: MASKED_SECRET_FILL, authToken: MASKED_SECRET_FILL },
        { url: 'https://acme.grafana.net/hook' }
      )
    ).toEqual({
      endpoint: { url: 'https://acme.grafana.net/hook', authToken: MASKED_SECRET_FILL },
      unresolvedKeys: ['authToken'],
      urlChangedKeys: [],
    });
  });

  it('reports every mask when there is no stored endpoint', () => {
    const restored = restoreMaskedChannelEndpoint(
      ENDPOINT_TYPES.PAGERDUTY_SERVICE,
      { routingKey: MASKED_SECRET_FILL, region: 'us' },
      undefined
    );

    expect(restored.unresolvedKeys).toEqual(['routingKey']);
  });

  it('ignores the fill in fields that are not secrets', () => {
    const endpoint = { url: `https://example.com/${MASKED_SECRET_FILL}` };

    expect(restoreMaskedChannelEndpoint(ENDPOINT_TYPES.WEBHOOK, endpoint, undefined)).toEqual({
      endpoint,
      unresolvedKeys: [],
      urlChangedKeys: [],
    });
  });
});
