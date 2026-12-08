import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NovuUI } from '../novuUI';

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const sessionJwt = (claims: Record<string, unknown>) =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

const subscriberOf = (token: string) => JSON.parse(atob(token.split('.')[1])).subscriberId as string;

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
const notFound = () =>
  ({ ok: false, status: 404, json: async () => ({ message: 'Not found' }) }) as unknown as Response;

const requested: string[] = [];

/** Alice has subscribed to `news`, connected Slack and Telegram, and linked her Slack user; nobody else has. */
const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), 'http://localhost');
  if (url.pathname.endsWith('/inbox/session')) {
    const { subscriberToken } = JSON.parse(String(init?.body)) as { subscriberToken: string };
    const subscriberId = subscriberToken.replace('login:', '');

    return json({ data: { token: sessionJwt({ subscriberId }), unreadCount: { total: 0, severity: {} } } });
  }
  const caller = subscriberOf(((init?.headers as Record<string, string>).Authorization ?? '').replace('Bearer ', ''));
  const isAlice = caller === 'alice';
  requested.push(url.pathname);
  if (url.pathname.endsWith('/oauth') || url.pathname.endsWith('/channel-endpoints/link')) {
    return json({ data: { url: 'https://oauth.example.com/authorize' } });
  }
  if (url.pathname.includes('/topics/news/subscriptions/')) {
    return json({ data: isAlice ? { id: 'sub_alice', identifier: url.pathname.split('/').pop() } : null });
  }
  if (url.pathname.includes('/inbox/channel-connections/')) {
    return isAlice ? json({ data: { identifier: url.pathname.split('/').pop() } }) : notFound();
  }
  if (url.pathname.endsWith('/inbox/channel-endpoints')) {
    const type = url.searchParams.get('providerId') === 'telegram' ? 'telegram_chat' : 'slack_user';

    return json({ data: isAlice ? [{ identifier: `ep_${type}`, type }] : [] });
  }

  return json({ data: [], hasMore: false });
});

const flush = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const mountAll = () => {
  let user: string | null = 'alice';
  const novuUI = new NovuUI({
    options: { applicationIdentifier: 'app', getToken: async () => (user === null ? null : `login:${user}`) },
  });
  const mount = (name: 'Subscription' | 'SlackConnectButton' | 'SlackLinkUser' | 'TelegramConnectButton') => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const props = name === 'Subscription' ? { topicKey: 'news' } : { integrationIdentifier: 'chat-int' };
    novuUI.mountComponent({ name, element, props: props as never });

    return element;
  };
  const elements = {
    subscription: mount('Subscription'),
    slackConnect: mount('SlackConnectButton'),
    slackLink: mount('SlackLinkUser'),
    telegram: mount('TelegramConnectButton'),
  };
  const labels = () => ({
    subscription: elements.subscription.querySelector('.nv-subscriptionButtonLabel')?.textContent,
    slackConnect: elements.slackConnect.querySelector('button')?.textContent,
    slackLink: elements.slackLink.querySelector('button')?.textContent,
    telegram: elements.telegram.querySelector('button')?.textContent,
  });

  return {
    novu: () => novuUI.stores.novu(),
    labels,
    signInAs: (next: string | null) => {
      user = next;
    },
    unmount: () => novuUI.unmount(),
  };
};

const ALICE = {
  subscription: 'Unsubscribe',
  slackConnect: 'Connected',
  slackLink: 'Unlink',
  telegram: 'Connected to Telegram',
};
const BOB = {
  subscription: 'Subscribe',
  slackConnect: 'Connect Slack',
  slackLink: 'Link User',
  telegram: 'Connect Telegram',
};
/** Without a subscriber the connect buttons wait for one and show no button. */
const SIGNED_OUT = { ...BOB, slackConnect: undefined, telegram: undefined };

beforeEach(() => {
  requested.length = 0;
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('subscription and chat components on signOut', () => {
  it("drop the user's subscription, connections and linked user, and show them again when the user signs back in", async () => {
    const view = mountAll();
    await flush(200);
    expect(view.labels()).toEqual(ALICE);

    await view.novu().signOut();
    await flush(200);

    expect(view.labels()).toEqual(SIGNED_OUT);

    await view.novu().signIn();
    await flush(200);

    expect(view.labels()).toEqual(ALICE);
    view.unmount();
  });
});

describe('connecting or linking a chat account on signOut', () => {
  const endpointList = (path: string) => path.endsWith('/inbox/channel-endpoints');
  const connection = (path: string) => path.includes('/inbox/channel-connections/');
  it.each([
    { name: 'SlackLinkUser' as const, polls: endpointList, onError: 'onLinkError' },
    { name: 'MsTeamsLinkUser' as const, polls: endpointList, onError: 'onLinkError' },
    { name: 'SlackConnectButton' as const, polls: connection, onError: 'onConnectError' },
    { name: 'MsTeamsConnectButton' as const, polls: connection, onError: 'onConnectError' },
    { name: 'TelegramConnectButton' as const, polls: endpointList, onError: 'onConnectError' },
  ])('$name stops polling, asks nobody for a token and does not report a timeout', async ({ name, polls, onError }) => {
    vi.stubGlobal('open', vi.fn());
    const tokenRequests = vi.fn();
    const onErrorSpy = vi.fn();
    const novuUI = new NovuUI({
      options: {
        applicationIdentifier: 'app',
        getToken: async () => {
          tokenRequests();

          return 'login:carol';
        },
      },
    });
    const element = document.createElement('div');
    document.body.appendChild(element);
    novuUI.mountComponent({
      name,
      element,
      props: { integrationIdentifier: 'chat-int', [onError]: onErrorSpy } as never,
    });
    await flush(200);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    try {
      element.querySelector('button')?.click();
      await vi.advanceTimersByTimeAsync(5_000);
      const pollCount = () => requested.filter(polls).length;
      const pollsBeforeSignOut = pollCount();
      expect(pollsBeforeSignOut).toBeGreaterThan(1);
      expect(element.querySelector('button')?.disabled).toBe(true);

      await novuUI.stores.novu().signOut();
      await vi.advanceTimersByTimeAsync(50);
      const tokenRequestsAtSignOut = tokenRequests.mock.calls.length;
      await vi.advanceTimersByTimeAsync(130_000);

      expect(pollCount()).toBe(pollsBeforeSignOut);
      expect(tokenRequests.mock.calls.length).toBe(tokenRequestsAtSignOut);
      expect(element.querySelector('button')?.disabled ?? false).toBe(false);
      expect(onErrorSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      novuUI.unmount();
    }
  });
});
