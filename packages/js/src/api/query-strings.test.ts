import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkflowCriticalityEnum } from '../types';
import { HttpClient } from './http-client';
import { InboxService } from './inbox-service';
import { WebChatService } from './web-chat-service';

/** React Native's URLSearchParams before 0.80: no `size`, the constructor ignores a string, `set` throws. */
class ReactNativeURLSearchParams {
  #params: Array<[string, string]> = [];

  constructor(params?: unknown) {
    if (params && typeof params === 'object') {
      for (const [key, value] of Object.entries(params)) this.append(key, String(value));
    }
  }

  append(key: string, value: string) {
    this.#params.push([key, value]);
  }

  set(): void {
    throw new Error('URLSearchParams.set is not implemented');
  }

  toString() {
    return this.#params.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
  }
}

describe('query strings on React Native', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: [] }) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('URLSearchParams', ReactNativeURLSearchParams);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  const requestedUrl = () => decodeURIComponent(fetchMock.mock.calls[0][0] as string);

  it.each([
    {
      call: 'notifications',
      request: () => new InboxService({ apiUrl: 'https://test.novu.co' }).fetchNotifications({ limit: 5, read: true }),
      query: '?limit=5&read=true',
    },
    {
      call: 'preferences',
      request: () =>
        new InboxService({ apiUrl: 'https://test.novu.co' }).fetchPreferences({
          tags: ['billing'],
          criticality: WorkflowCriticalityEnum.NON_CRITICAL,
        }),
      query: '?tags[]=billing&criticality=nonCritical',
    },
    {
      call: 'subscription',
      request: () =>
        new InboxService({ apiUrl: 'https://test.novu.co' }).getSubscription('topic', 'sub', ['wf_1'], ['billing']),
      query: '?workflowIds=wf_1&tags=billing',
    },
    {
      call: 'channel connections',
      request: () =>
        new InboxService({ apiUrl: 'https://test.novu.co' }).listChannelConnections({ channel: 'chat', limit: 2 }),
      query: '?channel=chat&limit=2',
    },
    {
      call: 'web chat conversations',
      request: () =>
        new WebChatService({ httpClient: new HttpClient({ apiUrl: 'https://test.novu.co' }) }).listConversations({
          limit: 3,
          after: 'cursor',
        }),
      query: '?limit=3&after=cursor',
    },
  ])('sends the $call filters in the request URL', async ({ request, query }) => {
    await request();

    expect(requestedUrl()).toContain(query);
  });
});
