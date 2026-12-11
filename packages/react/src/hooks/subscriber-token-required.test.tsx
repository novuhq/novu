import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SubscriberTokenRequiredError } from '../index';
import { NovuProvider } from './NovuProvider';
import { useWebChat } from './useWebChat';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('WebSocket', class {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({
        statusCode: 403,
        error: 'subscriber_token_required',
        message: 'This environment requires signed subscriber tokens.',
        isDevelopmentMode: true,
      }),
    }))
  );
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

it('a chat that was ready when the session was refused stops loading and reports the refusal', async () => {
  const refuse = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (...args: unknown[]) => {
      await held;

      return refuse?.(...args);
    })
  );
  let chat: ReturnType<typeof useWebChat> | undefined;
  const Probe = () => {
    chat = useWebChat({ agentId: 'agent_1' });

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

  let sent: Awaited<ReturnType<NonNullable<typeof chat>['sendMessage']>> | undefined;
  await act(async () => {
    sent = await chat?.sendMessage('hello');
  });
  expect(sent?.error).toBeInstanceOf(SubscriberTokenRequiredError);
});
