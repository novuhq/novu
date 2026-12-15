import { describe, expect, it } from 'vitest';
import type { RequestLog } from '../../types/logs';
import {
  isAgentLog,
  novuStatusOf,
  PLATFORM_API_URL_PATTERN,
  platformErrorOf,
  relatedRequestsSearch,
} from './agent-logs';
import { getSourceOptions } from './logs-url-params';

function platformApiLog(overrides: Partial<RequestLog> = {}): RequestLog {
  return {
    id: 'req_2',
    createdAt: '2026-12-09T10:00:00.000Z',
    url: '/v1/agents/support/integrations/slack-1/platform-api',
    urlPattern: PLATFORM_API_URL_PATTERN,
    method: 'POST',
    statusCode: 424,
    path: 'slack · chat.unfurl',
    hostname: 'api.novu.co',
    transactionId: 'Ev0CQGBE6KN3',
    ip: '',
    userAgent: '',
    requestBody: '',
    responseBody: JSON.stringify({ status: 200, headers: {}, body: { ok: false, error: 'cannot_unfurl_url' } }),
    userId: 'user-1',
    organizationId: 'org-1',
    environmentId: 'env-1',
    authType: 'ApiKey',
    durationMs: 120,
    source: 'http',
    apiKeyLast4: 'abcd',
    ...overrides,
  };
}

describe('agent logs', () => {
  it('reads the platform error code of a platform API call', () => {
    expect(platformErrorOf(platformApiLog())).toBe('cannot_unfurl_url');
  });

  it('reads the platform error code from a body that was cut', () => {
    const cut = `{"status":200,"headers":{},"body":{"ok":false,"error":"cannot_unfurl_url","response_metadata":{"x":"${'a'.repeat(50)}…[truncated by Novu: larger than 64 KB]`;

    expect(platformErrorOf(platformApiLog({ responseBody: cut }))).toBe('cannot_unfurl_url');
  });

  it('shows no platform error on other rows or for content that is not a code', () => {
    expect(platformErrorOf(platformApiLog({ urlPattern: '/v1/subscribers' }))).toBeUndefined();
    expect(
      platformErrorOf(
        platformApiLog({ responseBody: JSON.stringify({ status: 200, body: { ok: false, error: 'Free text!' } }) })
      )
    ).toBeUndefined();
  });

  it('gives the status Novu answered the caller', () => {
    expect(novuStatusOf(platformApiLog())).toBe(200);
    expect(
      novuStatusOf(
        platformApiLog({ statusCode: 403, responseBody: JSON.stringify({ statusCode: 403, message: 'No' }) })
      )
    ).toBe(403);
    expect(novuStatusOf(platformApiLog({ urlPattern: '/v1/subscribers', statusCode: 201 }))).toBe(201);
  });

  it('treats webhooks and platform API calls as agent rows', () => {
    expect(isAgentLog(platformApiLog())).toBe(true);
    expect(isAgentLog(platformApiLog({ source: 'agent_webhook', urlPattern: '/v1/agents/:agentId/webhook/:id' }))).toBe(
      true
    );
    expect(isAgentLog(platformApiLog({ urlPattern: '/v1/subscribers' }))).toBe(false);
  });

  it('links to every request sharing the transaction id, keeping the period and this row open', () => {
    const search = relatedRequestsSearch(
      platformApiLog(),
      new URLSearchParams('status=424&method=POST&dateRange=7d&page=3&source=http')
    );
    const params = new URLSearchParams(search);

    expect(Object.fromEntries(params)).toEqual({
      dateRange: '7d',
      transactionId: 'Ev0CQGBE6KN3',
      selectedLogId: 'req_2',
    });
  });

  it('offers the agent webhooks source only behind its flag', () => {
    expect(getSourceOptions({ isInboundLogsEnabled: false, isAgentWebhookLogsEnabled: false })).toHaveLength(1);
    expect(
      getSourceOptions({ isInboundLogsEnabled: false, isAgentWebhookLogsEnabled: true }).map(({ value }) => value)
    ).toEqual(['http', 'agent_webhook']);
  });
});
