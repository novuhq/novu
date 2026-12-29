import { type ChannelEndpointType, ENDPOINT_TYPES, MASKED_SECRET_FILL, maskSecret } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import type { ChannelEndpointPayload } from '@/api/channel-endpoints';
import type { ChatCredentialItem } from './build-credential-groups';
import { canRevealCredentialValues, getCredentialDisplayValue, getSavedSecret } from './credential-masking';
import { maskCredentialValue } from './mask-credential-value';

const MASKED_KEY = maskSecret('R0UT1NGKEY0123456789abcdef');

function endpointItem(endpointType: ChannelEndpointType, payload: Record<string, unknown>): ChatCredentialItem {
  return {
    id: `endpoint:${endpointType}`,
    source: 'endpoint',
    providerId: 'provider',
    displayName: 'Provider',
    integrationIdentifier: 'integration',
    endpointIdentifier: 'endpoint',
    endpointType,
    payload: payload as ChannelEndpointPayload,
  };
}

describe('getCredentialDisplayValue', () => {
  it('partially masks a plain value until it is revealed', () => {
    expect(getCredentialDisplayValue('sk_live_abc123', false)).toBe(maskCredentialValue('sk_live_abc123'));
    expect(getCredentialDisplayValue('sk_live_abc123', true)).toBe('sk_live_abc123');
  });

  it('shows a value the API masked as received, revealed or not', () => {
    expect(getCredentialDisplayValue(MASKED_KEY, false)).toBe(MASKED_KEY);
    expect(getCredentialDisplayValue(MASKED_KEY, true)).toBe(MASKED_KEY);
    expect(getCredentialDisplayValue(MASKED_SECRET_FILL, false)).toBe(MASKED_SECRET_FILL);
  });

  it('keeps an empty value empty', () => {
    expect(getCredentialDisplayValue('', false)).toBe('');
  });
});

describe('getSavedSecret', () => {
  it('returns a value the API masked', () => {
    expect(getSavedSecret(MASKED_KEY)).toBe(MASKED_KEY);
    expect(getSavedSecret(MASKED_SECRET_FILL)).toBe(MASKED_SECRET_FILL);
  });

  it('returns nothing for a plain or missing value', () => {
    expect(getSavedSecret('https://hooks.example.com/abc')).toBeUndefined();
    expect(getSavedSecret('')).toBeUndefined();
    expect(getSavedSecret(undefined)).toBeUndefined();
  });
});

describe('canRevealCredentialValues', () => {
  it('has nothing to reveal without items', () => {
    expect(canRevealCredentialValues([])).toBe(false);
  });

  it('reveals plain values as before', () => {
    const items = [
      endpointItem(ENDPOINT_TYPES.PAGERDUTY_SERVICE, { routingKey: 'R0UT1NGKEY0123456789abcdef', region: 'us' }),
      endpointItem(ENDPOINT_TYPES.TOOL_WEBHOOK, { url: 'https://example.com/hook' }),
    ];

    expect(canRevealCredentialValues(items)).toBe(true);
  });

  it('has nothing to reveal when every secret is masked by the API', () => {
    const grafana = endpointItem(ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION, {
      url: maskSecret('https://oncall.example.com/integrations/v1/formatted_webhook/abc123/'),
      authToken: MASKED_SECRET_FILL,
    });
    const webhook = endpointItem(ENDPOINT_TYPES.TOOL_WEBHOOK, {
      url: maskSecret('https://example.com/hook/secret'),
      method: 'POST',
      headers: { Authorization: maskSecret('Bearer abcdefghijkl'), 'X-Empty': '' },
    });
    const webhookWithoutHeaders = endpointItem(ENDPOINT_TYPES.TOOL_WEBHOOK, {
      url: maskSecret('https://example.com/hook/secret'),
    });

    expect(canRevealCredentialValues([grafana])).toBe(false);
    expect(canRevealCredentialValues([webhook, webhookWithoutHeaders])).toBe(false);
  });

  it('reveals the plain values next to a masked secret', () => {
    const pagerDuty = endpointItem(ENDPOINT_TYPES.PAGERDUTY_SERVICE, { routingKey: MASKED_KEY, region: 'eu' });

    expect(canRevealCredentialValues([pagerDuty])).toBe(true);
  });
});
