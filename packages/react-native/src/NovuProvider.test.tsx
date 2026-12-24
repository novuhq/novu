import { useNovu } from '@novu/react/hooks';
import { act, cleanup, render } from '@testing-library/react';
import type { AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, appStateListenerCount, changeAppState } from '../test/react-native';
import { NovuError, NovuProvider, SignedOutError } from './index';

type Novu = ReturnType<typeof useNovu>;

const clients: Novu[] = [];
const reconnects = new Map<Novu, number>();

const RecordClient = () => {
  const novu = useNovu();
  if (!reconnects.has(novu)) {
    clients.push(novu);
    reconnects.set(novu, 0);
    vi.spyOn(novu.socket, 'reconnect').mockImplementation(async () => {
      reconnects.set(novu, (reconnects.get(novu) ?? 0) + 1);

      return {};
    });
  }

  return null;
};

const renderProvider = (subscriberId: string) => (
  <NovuProvider applicationIdentifier="app" subscriberId={subscriberId} subscriberHash="hash">
    <RecordClient />
  </NovuProvider>
);

const goThrough = (...states: AppStateStatus[]) =>
  act(() => {
    for (const state of states) changeAppState(state);
  });

beforeEach(() => {
  AppState.currentState = 'active';
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {}))
  );
});

afterEach(() => {
  cleanup();
  clients.length = 0;
  reconnects.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('NovuProvider on React Native', () => {
  it('reconnects the socket once when the app comes back from the background', () => {
    render(renderProvider('user_1'));

    goThrough('background', 'active');

    expect(reconnects.get(clients[0])).toBe(1);
  });

  it('reconnects once when iOS passes through inactive on the way to and from the background', () => {
    render(renderProvider('user_1'));

    goThrough('inactive', 'background', 'inactive', 'active');

    expect(reconnects.get(clients[0])).toBe(1);
  });

  it('does not reconnect when iOS opens the control centre or app switcher without leaving the app', () => {
    render(renderProvider('user_1'));

    goThrough('inactive', 'active');

    expect(reconnects.get(clients[0])).toBe(0);
  });

  it('reconnects the new client, not the old one, after the provider switched clients', () => {
    const { rerender } = render(renderProvider('user_1'));
    rerender(renderProvider('user_2'));
    expect(clients).toHaveLength(2);

    goThrough('background', 'active');

    expect(reconnects.get(clients[0])).toBe(0);
    expect(reconnects.get(clients[1])).toBe(1);
  });

  it('fails a call while signed out with errors the app can check with instanceof', async () => {
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => null}>
        <RecordClient />
      </NovuProvider>
    );

    const { error } = await clients[0].notifications.list();

    expect(error).toBeInstanceOf(NovuError);
    expect(error?.originalError).toBeInstanceOf(SignedOutError);
  });

  it('stops listening to app state changes once unmounted', () => {
    const { unmount } = render(renderProvider('user_1'));
    expect(appStateListenerCount()).toBe(1);

    unmount();
    goThrough('background', 'active');

    expect(appStateListenerCount()).toBe(0);
    expect(reconnects.get(clients[0])).toBe(0);
  });
});
