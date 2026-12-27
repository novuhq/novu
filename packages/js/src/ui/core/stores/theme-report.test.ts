import { createRoot, createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Novu } from '../../../novu';
import type { Session } from '../../../types';
import type { AllAppearance } from '../../types';
import { createThemeReportEffect, readInboxTheme } from './theme-report';

type SessionListener = (event: { data?: Partial<Session> }) => void;

const createFakeNovu = (session?: Partial<Session>) => {
  const listeners = new Set<SessionListener>();
  const reportInboxTheme = vi.fn(async () => {});
  const novu = {
    session,
    reportInboxTheme,
    on: (_event: string, listener: SessionListener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  } as unknown as Novu;

  return {
    novu,
    reportInboxTheme,
    resolveSession: (data?: Partial<Session>) => listeners.forEach((listener) => listener({ data })),
  };
};

const mount = (fake: ReturnType<typeof createFakeNovu>, initial?: AllAppearance) => {
  const [appearance, setAppearance] = createSignal<AllAppearance | undefined>(initial);
  const dispose = createRoot((disposeRoot) => {
    createThemeReportEffect({ novu: () => fake.novu, appearance, container: () => undefined });

    return disposeRoot;
  });

  return { setAppearance, dispose };
};

describe('readInboxTheme', () => {
  afterEach(() => {
    document.body.removeAttribute('style');
  });

  it('merges the variables of the base themes under those of the app', () => {
    const theme = readInboxTheme(
      {
        baseTheme: [
          { variables: { colorBackground: '#000', colorPrimary: '#111' } },
          { variables: { fontSize: '14px' } },
        ],
        variables: { colorPrimary: '#dd2450', borderRadius: '4px' },
      },
      undefined
    );

    expect(theme.variables).toEqual({
      colorBackground: '#000',
      colorPrimary: '#dd2450',
      fontSize: '14px',
      borderRadius: '4px',
    });
  });

  it('has no variables for an Inbox with the default look', () => {
    expect(readInboxTheme(undefined, undefined).variables).toEqual({});
  });

  it('reads the font family the Inbox inherits from the page', () => {
    document.body.style.fontFamily = 'Inter, sans-serif';

    expect(readInboxTheme(undefined, undefined).fontFamily).toBe('Inter, sans-serif');
  });
});

describe('createThemeReportEffect', () => {
  it('sends nothing when the session does not ask for the theme', () => {
    const fake = createFakeNovu();
    const { dispose } = mount(fake, { variables: { colorPrimary: '#dd2450' } });

    fake.resolveSession({ token: 'token' });

    expect(fake.reportInboxTheme).not.toHaveBeenCalled();
    dispose();
  });

  it('sends the theme once when the session asks for it', () => {
    const fake = createFakeNovu();
    const { dispose } = mount(fake, { variables: { colorPrimary: '#dd2450' } });

    fake.resolveSession({ reportTheme: true });
    // A renewed session asks again. The theme is the same, so it is not sent again.
    fake.resolveSession({ reportTheme: true });

    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);
    expect(fake.reportInboxTheme).toHaveBeenCalledWith(
      expect.objectContaining({ variables: { colorPrimary: '#dd2450' } })
    );
    dispose();
  });

  it('sends the theme of a session that resolved before the UI started', () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { dispose } = mount(fake);

    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('sends again only when the theme changes', () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { setAppearance, dispose } = mount(fake, { variables: { colorPrimary: '#dd2450' } });

    setAppearance({ variables: { colorPrimary: '#dd2450' } });
    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);

    setAppearance({ variables: { colorPrimary: '#0000ff' } });
    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('stops when a later session does not ask for the theme', () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { setAppearance, dispose } = mount(fake);

    fake.resolveSession({ token: 'another-subscriber' });
    setAppearance({ variables: { colorPrimary: '#0000ff' } });

    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);
    dispose();
  });
});
