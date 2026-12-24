import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Novu } from '../../../novu';
import { SubscriptionNotAllowedError } from '../../../utils/errors';
import { NovuUI } from '../../novuUI';
import { createFakeNovu } from '../../testing/fakes';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('Subscription when subscribing is refused', () => {
  it('passes the refusal to onCreateError and offers Subscribe again', async () => {
    const refusal = new SubscriptionNotAllowedError('billing:acme', undefined);
    const create = vi.fn(async () => ({ error: refusal }));
    const novu = createFakeNovu({
      subscriptions: { get: vi.fn(async () => ({ data: null })), create } as unknown as Novu['subscriptions'],
    });
    const novuUI = new NovuUI({ options: { applicationIdentifier: 'app', subscriberId: 'subscriber' }, novu });
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    const onCreateError = vi.fn();
    novuUI.mountComponent({
      name: 'Subscription',
      element: mountPoint,
      props: { topicKey: 'billing:acme', onCreateError },
    });
    const button = () => mountPoint.querySelector<HTMLButtonElement>('.nv-subscriptionButton__button');
    const label = () => mountPoint.querySelector('.nv-subscriptionButtonLabel')?.textContent;
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));

    button()?.click();

    await vi.waitFor(() => expect(onCreateError).toHaveBeenCalledWith(refusal));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    expect(label()).toBe('Subscribe');
    novuUI.unmount();
  });
});

describe('Subscription for a subscriber with a context', () => {
  const toBase64Url = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sessionJwt = (claims: Record<string, unknown>) =>
    `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

  /** The server with IS_CONTEXT_PREFERENCES_ENABLED on (Cloud) or off (the self-hosted default). */
  const createServer = (contextPreferences: boolean) => {
    const stored = new Map<string, { id: string; identifier: string }>();

    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname.endsWith('/inbox/session')) {
        const contextKeys = ['tenant:acme'];

        return json({
          data: { token: sessionJwt({ subscriberId: 'carol', contextKeys }), contextKeys, unreadCount: { total: 0 } },
        });
      }
      if (url.pathname.endsWith('/topics/news/subscriptions') && init?.method === 'POST') {
        const identifier = contextPreferences ? 'tk_news:si_carol:ctx_tenant:acme' : 'tk_news:si_carol';
        const subscription = { id: 'sub_1', identifier };
        stored.set(identifier, subscription);

        return json({ data: subscription });
      }
      if (url.pathname.includes('/topics/news/subscriptions/')) {
        const requested = decodeURIComponent(url.pathname.split('/').pop() ?? '');

        return json({ data: stored.get(contextPreferences ? requested : requested.split(':ctx_')[0]) ?? null });
      }

      return json({ data: [], hasMore: false });
    });
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    { flag: 'on', contextPreferences: true },
    { flag: 'off', contextPreferences: false },
  ])('shows Unsubscribe once the app subscribes, with context preferences $flag', async ({ contextPreferences }) => {
    const server = createServer(contextPreferences);
    vi.stubGlobal('fetch', server);
    const novuUI = new NovuUI({
      options: {
        applicationIdentifier: 'app',
        subscriber: 'carol',
        subscriberHash: 'hash',
        context: { tenant: 'acme' },
        contextHash: 'context_hash',
      },
    });
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    novuUI.mountComponent({ name: 'Subscription', element: mountPoint, props: { topicKey: 'news' } });
    const label = () => mountPoint.querySelector('.nv-subscriptionButtonLabel')?.textContent;
    const reads = () => server.mock.calls.filter(([url]) => String(url).includes('/topics/news/subscriptions/'));
    await vi.waitFor(() => expect(reads()).toHaveLength(1));
    await vi.waitFor(() => expect(label()).toBe('Subscribe'));

    await novuUI.stores.novu().subscriptions.create({ topicKey: 'news' });

    await vi.waitFor(() => expect(label()).toBe('Unsubscribe'));
    novuUI.unmount();
  });
});

describe('Subscription with its own identifier', () => {
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps Unsubscribe for its own subscription when another identifier is created on the same topic', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost');
        if (url.pathname.endsWith('/inbox/session')) {
          return json({ data: { token: 'header.eyJzdWJzY3JpYmVySWQiOiJjYXJvbCJ9.sig', unreadCount: { total: 0 } } });
        }
        if (url.pathname.endsWith('/topics/news/subscriptions') && init?.method === 'POST') {
          return json({ data: { id: 'sub_digest', identifier: 'digest' } });
        }
        if (decodeURIComponent(url.pathname).endsWith('/topics/news/subscriptions/digest:ctx_daily')) {
          return json({ data: { id: 'sub_daily', identifier: 'digest:ctx_daily' } });
        }

        return json({ data: [], hasMore: false });
      })
    );
    const novuUI = new NovuUI({
      options: { applicationIdentifier: 'app', subscriber: 'carol', subscriberHash: 'hash' },
    });
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    novuUI.mountComponent({
      name: 'Subscription',
      element: mountPoint,
      props: { topicKey: 'news', identifier: 'digest:ctx_daily' },
    });
    const label = () => mountPoint.querySelector('.nv-subscriptionButtonLabel')?.textContent;
    await vi.waitFor(() => expect(label()).toBe('Unsubscribe'));

    await novuUI.stores.novu().subscriptions.create({ topicKey: 'news', identifier: 'digest' });
    const remove = vi.spyOn(novuUI.stores.novu().subscriptions, 'delete');
    mountPoint.querySelector<HTMLButtonElement>('.nv-subscriptionButton__button')?.click();

    await vi.waitFor(() => expect(remove).toHaveBeenCalled());
    expect(remove.mock.calls[0][0]).toMatchObject({ subscription: { id: 'sub_daily' } });
    novuUI.unmount();
  });
});
