import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SubscriberTokenRequiredError } from '../index';
import { NovuProvider } from './NovuProvider';
import { useCounts } from './useCounts';
import { useNotifications } from './useNotifications';
import { usePreferences } from './usePreferences';
import { useWebChat } from './useWebChat';

const refuse = async () => ({
  ok: false,
  status: 403,
  json: async () => ({
    statusCode: 403,
    error: 'subscriber_token_required',
    message: 'This environment requires signed subscriber tokens.',
    isDevelopmentMode: true,
  }),
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('WebSocket', class {});
  vi.stubGlobal('fetch', vi.fn(refuse));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('useWebChat reports a session refused for want of a subscriber token as a SubscriberTokenRequiredError', async () => {
  const onError = vi.fn();
  let error: unknown;
  const Probe = () => {
    error = useWebChat({ agentId: 'agent_1', conversationId: 'conv_1', onError }).error;

    return null;
  };

  render(
    <NovuProvider applicationIdentifier="app" subscriber="user_1" subscriberHash="hash">
      <Probe />
    </NovuProvider>
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));

  expect(error).toBeInstanceOf(SubscriberTokenRequiredError);
  expect((error as SubscriberTokenRequiredError).isDevelopmentMode).toBe(true);
  expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(SubscriberTokenRequiredError);
});

it('a chat that was ready when the session was refused stops loading and reports the refusal once to onError', async () => {
  const onError = vi.fn();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      await held;

      return refuse();
    })
  );
  let chat: ReturnType<typeof useWebChat> | undefined;
  const Probe = () => {
    chat = useWebChat({ agentId: 'agent_1', onError });

    return null;
  };

  render(
    <NovuProvider applicationIdentifier="app" subscriber="user_1" subscriberHash="hash">
      <Probe />
    </NovuProvider>
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await act(async () => {
    release();
    await new Promise((resolve) => setTimeout(resolve, 200));
  });

  expect(chat?.isLoading).toBe(false);
  expect(chat?.error).toBeInstanceOf(SubscriberTokenRequiredError);
  expect(onError.mock.calls.filter(([e]) => e instanceof SubscriberTokenRequiredError)).toHaveLength(1);

  let sent: Awaited<ReturnType<NonNullable<typeof chat>['sendMessage']>> | undefined;
  await act(async () => {
    sent = await chat?.sendMessage('hello');
  });
  expect(sent?.error).toBeInstanceOf(SubscriberTokenRequiredError);
});

it('a chat mounted after the session was refused reports the refusal at once, through error and onError', async () => {
  const onError = vi.fn();
  let chat: ReturnType<typeof useWebChat> | undefined;
  const Probe = () => {
    chat = useWebChat({ agentId: 'agent_1', onError });

    return null;
  };
  const Late = ({ show }: { show: boolean }) => (show ? <Probe /> : null);

  const { rerender } = render(
    <NovuProvider applicationIdentifier="app" subscriber="user_1" subscriberHash="hash">
      <Late show={false} />
    </NovuProvider>
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
  rerender(
    <NovuProvider applicationIdentifier="app" subscriber="user_1" subscriberHash="hash">
      <Late show />
    </NovuProvider>
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));

  expect(chat?.error).toBeInstanceOf(SubscriberTokenRequiredError);
  expect(chat?.isLoading).toBe(false);
  expect(onError.mock.calls.filter(([e]) => e instanceof SubscriberTokenRequiredError)).toHaveLength(1);
});

it.each([
  ['usePreferences', () => usePreferences()],
  ['useNotifications', () => useNotifications()],
  ['useCounts', () => useCounts({ filters: [{ read: false }] })],
] as const)('%s stops loading and reports the refusal of a hash session', async (_, useHook) => {
  let result: { isLoading: boolean; error?: unknown } | undefined;
  const Probe = () => {
    result = useHook();

    return null;
  };

  render(
    <NovuProvider applicationIdentifier="app" subscriber="user_1" subscriberHash="hash">
      <Probe />
    </NovuProvider>
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

  expect(result?.isLoading).toBe(false);
  expect(result?.error).toBeInstanceOf(SubscriberTokenRequiredError);
  const sessionRequests = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) =>
    String(url).includes('/inbox/session')
  );
  expect(sessionRequests).toHaveLength(1);
});
