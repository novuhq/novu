/**
 * @vitest-environment jsdom
 */
import type { IEnvironment } from '@novu/shared';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { NovuApiError } from '@/api/api.client';
import { type AuditEventsQuery, getAuditEvents } from '@/api/audit-logs';
import { auditEventsPageQuery, refreshAuditLog, retryUnlessRefused } from './use-fetch-audit-events';

vi.mock('@/api/audit-logs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/audit-logs')>()),
  getAuditEvents: vi.fn(async () => ({ data: [{ id: 'e21' }], previous: 'newer-page', next: null })),
}));

describe('audit log reads tried again', () => {
  it('stops at once when the API refused the request, such as a filter it does not take', () => {
    for (const status of [400, 402, 403, 404, 422]) {
      expect(retryUnlessRefused(0, new NovuApiError('Refused', status)), String(status)).toBe(false);
    }
  });

  it('tries a server or network failure again up to three times', () => {
    expect(retryUnlessRefused(0, new NovuApiError('Server error', 500))).toBe(true);
    expect(retryUnlessRefused(2, new Error('Fetch error: Failed to fetch'))).toBe(true);
    expect(retryUnlessRefused(3, new NovuApiError('Server error', 503))).toBe(false);
  });
});

describe('a page of the log read ahead for the drawer', () => {
  it('is shown by the list from the cache when the list turns to it, not read again', async () => {
    const client = new QueryClient();
    const page = auditEventsPageQuery(
      'org-1',
      { _id: 'env-1' } as IEnvironment,
      {
        limit: 20,
        cursor: 'older-page',
      } as AuditEventsQuery
    );

    await client.fetchQuery(page);
    const list = new QueryObserver(client, page);
    const stop = list.subscribe(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop();

    expect(getAuditEvents).toHaveBeenCalledTimes(1);
  });
});

describe('the audit log Refresh', () => {
  const environment = { _id: 'env-1' } as IEnvironment;
  const firstPage = { limit: 20 } as AuditEventsQuery;

  it('reads the page on screen again at once, even while it counts as fresh', async () => {
    vi.mocked(getAuditEvents).mockClear();
    const client = new QueryClient();
    const list = new QueryObserver(client, auditEventsPageQuery('org-1', environment, firstPage));
    const stop = list.subscribe(() => undefined);
    // On screen: read, and fresh for 10 s. A Refresh before the first read answers joins that read instead.
    await vi.waitFor(() => expect(list.getCurrentResult().isSuccess).toBe(true));
    expect(getAuditEvents).toHaveBeenCalledTimes(1);

    await refreshAuditLog(client, 'org-1');
    stop();

    expect(getAuditEvents).toHaveBeenCalledTimes(2);
  });

  it("marks the organization's other pages to read again when they show, and leaves another organization's", async () => {
    const client = new QueryClient();
    const olderPage = auditEventsPageQuery('org-1', environment, { ...firstPage, cursor: 'older-page' });
    const otherOrganization = auditEventsPageQuery('org-2', environment, firstPage);
    await client.fetchQuery(olderPage);
    await client.fetchQuery(otherOrganization);

    await refreshAuditLog(client, 'org-1');

    expect(client.getQueryState(olderPage.queryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherOrganization.queryKey)?.isInvalidated).toBe(false);
  });
});
