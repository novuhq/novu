import type { ErrorEvent } from '@sentry/node';
import { describe, expect, it } from 'vitest';
import { scrubSentryBreadcrumb, scrubSentryEvent } from './sentry-scrubber';

const CUSTOMER_VALUES = ['jane@acme.test', '+15550100', 'secret-key-1', 'session-1', '424242', 'T000/B000/XXXX'];

function expectNoCustomerData(value: object) {
  const output = JSON.stringify(value);
  for (const customerValue of CUSTOMER_VALUES) {
    expect(output).not.toContain(customerValue);
  }
}

describe('scrubSentryEvent', () => {
  it("keeps the request's method, path and plain headers, and drops its credentials, query and body", () => {
    const event: ErrorEvent = {
      type: undefined,
      request: {
        method: 'POST',
        url: 'https://api.novu.test/v1/subscribers/jane@acme.test?phone=%2B15550100',
        query_string: 'phone=%2B15550100',
        headers: { Authorization: 'ApiKey secret-key-1', Cookie: 'session=session-1', 'user-agent': 'novu-node' },
        cookies: { session: 'session-1' },
        data: { payload: { otp: '424242' } },
      },
    };

    const scrubbed = scrubSentryEvent(event);

    expect(scrubbed.request).toEqual({
      method: 'POST',
      url: 'https://api.novu.test/v1/subscribers/[email]',
      headers: { 'user-agent': 'novu-node' },
    });
    expectNoCustomerData(scrubbed);
  });

  it('masks messages and redacts extra data, contexts and breadcrumbs', () => {
    const event: ErrorEvent = {
      type: undefined,
      message: 'Could not reach +15550100',
      exception: { values: [{ type: 'Error', value: 'No subscriber with email jane@acme.test' }] },
      extra: { subscriber: { subscriberId: 'subscriber-1', email: 'jane@acme.test' } },
      contexts: { job: { payload: { otp: '424242' } } },
      breadcrumbs: [{ category: 'console', message: 'Sending to jane@acme.test' }],
    };

    const scrubbed = scrubSentryEvent(event);

    expect(scrubbed.exception?.values?.[0].value).toBe('No subscriber with email [email]');
    expect(JSON.stringify(scrubbed.extra)).toContain('subscriber-1');
    expectNoCustomerData(scrubbed);
  });

  it('masks the raw path in the transaction of an error thrown before a route matched, and redacts the tags', () => {
    const event: ErrorEvent = {
      type: undefined,
      transaction: 'GET /v2/subscribers/jane@acme.test',
      tags: { email: 'jane@acme.test', region: 'eu' },
    };

    const scrubbed = scrubSentryEvent(event);

    expect(scrubbed.transaction).toBe('GET /v2/subscribers/[email]');
    expect(scrubbed.tags).toEqual({ email: '[filtered]', region: 'eu' });
    expectNoCustomerData(scrubbed);
  });
});

describe('scrubSentryBreadcrumb', () => {
  it('keeps only the origin of a call the app made, whose path can be the credential', () => {
    const breadcrumb = scrubSentryBreadcrumb({
      category: 'http',
      data: {
        url: 'https://hooks.slack.test/services/T000/B000/XXXX',
        method: 'POST',
        status_code: 404,
        'http.query': 'email=jane@acme.test',
      },
    });

    expect(breadcrumb.data).toEqual({ url: 'https://hooks.slack.test', method: 'POST', status_code: 404 });
    expectNoCustomerData(breadcrumb);
  });
});
