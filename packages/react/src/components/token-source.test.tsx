import { act, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NovuProvider, useNovu } from '../hooks/NovuProvider';
import { NovuError, SignedOutError, SubscriptionNotAllowedError } from '../index';
import { Inbox } from './Inbox';
import { Subscription } from './subscription/Subscription';
import { SubscriptionButton } from './subscription/SubscriptionButton';

class FakeWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  CONNECTING = 0;
  OPEN = 1;
  CLOSING = 2;
  CLOSED = 3;
  readyState = FakeWebSocket.CONNECTING;
  binaryType = 'blob';
  bufferedAmount = 0;
  extensions = '';
  protocol = '';
  url: string;

  constructor(url: string) {
    super();
    this.url = url;
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    }, 0);
  }

  send() {}

  close(code = 1000, reason = '') {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    setTimeout(() => this.dispatchEvent(Object.assign(new Event('close'), { code, reason, wasClean: true })), 0);
  }
}

const TOKEN_ENDPOINT = '/api/novu-token';
const sessionBodies: Array<Record<string, unknown>> = [];
const tokenEndpointCalls: RequestInit[] = [];

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const sessionJwt = (claims: Record<string, unknown>) =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith(TOKEN_ENDPOINT)) {
    tokenEndpointCalls.push(init ?? {});

    return json({ token: `login-${tokenEndpointCalls.length}`, expiresAt: new Date().toISOString() });
  }
  if (url.includes('/inbox/session')) {
    sessionBodies.push(JSON.parse(String(init?.body)));

    return json({
      data: {
        token: sessionJwt({ subscriberId: 'user_1', n: sessionBodies.length }),
        totalUnreadCount: 0,
        unreadCount: { total: 0, severity: {} },
        removeNovuBranding: false,
        isDevelopmentMode: false,
        maxSnoozeDurationHours: 24,
        contextKeys: [],
      },
    });
  }
  if (url.includes('/subscriptions/')) {
    return json({ data: null });
  }
  if (url.includes('/notifications/count')) {
    return json({ data: [{ count: 0, filter: {} }] });
  }

  return json({ data: [], hasMore: false, filter: {} });
});

const flush = (ms = 20) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const openSockets = () => FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED);

beforeEach(() => {
  FakeWebSocket.instances = [];
  sessionBodies.length = 0;
  tokenEndpointCalls.length = 0;
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Inbox with a token source', () => {
  it('keeps one session and socket when an inline getToken arrow changes on every render', async () => {
    const getTokenCalls: number[] = [];
    const App = ({ tick }: { tick: number }) => (
      <div data-tick={tick}>
        <Inbox
          applicationIdentifier="app"
          getToken={async () => {
            getTokenCalls.push(tick);

            return `login-from-render-${tick}`;
          }}
        />
      </div>
    );

    const view = render(<App tick={0} />);
    await flush();
    for (let tick = 1; tick <= 5; tick += 1) {
      view.rerender(<App tick={tick} />);
      await flush();
    }

    expect(getTokenCalls).toEqual([0]);
    expect(sessionBodies).toHaveLength(1);
    expect(sessionBodies[0]).toMatchObject({ applicationIdentifier: 'app', subscriberToken: 'login-from-render-0' });
    expect(openSockets()).toHaveLength(1);
  });

  it('signs in through the token endpoint', async () => {
    render(<Inbox applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} />);
    await flush();

    expect(tokenEndpointCalls).toHaveLength(1);
    expect(sessionBodies).toEqual([{ applicationIdentifier: 'app', subscriberToken: 'login-1' }]);
  });
});

describe('NovuProvider with a token source', () => {
  it('calls the latest getToken when the session is renewed, without a new Novu instance', async () => {
    const instances = new Set<unknown>();
    const Probe = () => {
      instances.add(useNovu());

      return null;
    };
    const App = ({ user }: { user: string }) => (
      <NovuProvider applicationIdentifier="app" getToken={async () => `login-for-${user}`}>
        <Probe />
      </NovuProvider>
    );

    const view = render(<App user="first" />);
    await flush();
    view.rerender(<App user="second" />);
    await flush();
    const [novu] = instances as Set<ReturnType<typeof useNovu>>;
    fakeFetch.mockImplementationOnce(async () => ({ ok: false, status: 401, json: async () => ({}) }));
    await act(async () => {
      await novu.notifications.list();
    });

    expect(instances.size).toBe(1);
    expect(sessionBodies.map((body) => body.subscriberToken)).toEqual(['login-for-first', 'login-for-second']);
  });

  it('passes the topic of a subscribe to getToken and refuses the subscribe when it throws', async () => {
    const requests: unknown[] = [];
    let novu: ReturnType<typeof useNovu> | undefined;
    const Probe = () => {
      novu = useNovu();

      return null;
    };
    render(
      <NovuProvider
        applicationIdentifier="app"
        getToken={async (request) => {
          requests.push(request);
          if (request.topicKey) throw new Error('not your ticket');

          return 'login';
        }}
      >
        <Probe />
      </NovuProvider>
    );
    await flush();

    let result: Awaited<ReturnType<NonNullable<typeof novu>['subscriptions']['create']>> | undefined;
    await act(async () => {
      result = await novu?.subscriptions.create({ topicKey: 'ticket:1' });
    });

    expect(requests).toEqual([{}, { topicKey: 'ticket:1' }]);
    expect(result?.error).toBeInstanceOf(SubscriptionNotAllowedError);
  });

  it.each([
    { name: 'the parent handler when the button has none', childHandler: false },
    { name: 'only the button handler when it has its own', childHandler: true },
  ])('passes a refused subscribe in a composed Subscription to $name', async ({ childHandler }) => {
    const parentErrors: unknown[] = [];
    const childErrors: unknown[] = [];
    const { container } = render(
      <NovuProvider
        applicationIdentifier="app"
        getToken={async (request) => {
          if (request.topicKey) throw new Error('not your topic');

          return 'login';
        }}
      >
        <Subscription topicKey="billing:acme" onCreateError={(error) => parentErrors.push(error)}>
          <SubscriptionButton onCreateError={childHandler ? (error) => childErrors.push(error) : undefined} />
        </Subscription>
      </NovuProvider>
    );
    await flush(50);
    const button = () => container.querySelector<HTMLButtonElement>('.nv-subscriptionButton__button');
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));

    await act(async () => {
      button()?.click();
    });
    await flush(50);

    const [received, other] = childHandler ? [childErrors, parentErrors] : [parentErrors, childErrors];
    expect(received).toHaveLength(1);
    expect(received[0]).toBeInstanceOf(SubscriptionNotAllowedError);
    expect(other).toEqual([]);
  });

  it('fails a call while signed out with errors the app can check with instanceof', async () => {
    let novu: ReturnType<typeof useNovu> | undefined;
    const Probe = () => {
      novu = useNovu();

      return null;
    };
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => null}>
        <Probe />
      </NovuProvider>
    );
    await flush();

    let result: Awaited<ReturnType<NonNullable<typeof novu>['notifications']['list']>> | undefined;
    await act(async () => {
      result = await novu?.notifications.list();
    });

    expect(result?.error).toBeInstanceOf(NovuError);
    expect(result?.error?.originalError).toBeInstanceOf(SignedOutError);
  });

  it('uses the initial token only for the first Novu instance, not one made for a new token endpoint', async () => {
    const App = ({ endpoint }: { endpoint: string }) => (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={endpoint} initialToken="server-rendered-for-first">
        <div />
      </NovuProvider>
    );

    const view = render(<App endpoint={`${TOKEN_ENDPOINT}?account=first`} />);
    await flush();
    view.rerender(<App endpoint={`${TOKEN_ENDPOINT}?account=second`} />);
    await flush();

    expect(sessionBodies.map((body) => body.subscriberToken)).toEqual(['server-rendered-for-first', 'login-1']);
  });
});
