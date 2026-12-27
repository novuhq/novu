import { createRoot, createSignal } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Novu } from '../../../novu';
import type { InboxThemeReport, Session } from '../../../types';
import type { AllAppearance } from '../../types';
import {
  createThemeReportEffect,
  readInboxTheme,
  THEME_REPORT_RETRY_DELAYS_MS,
  THEME_REREAD_DELAY_MS,
} from './theme-report';

type SessionListener = (event: { data?: Partial<Session> }) => void;

const createFakeNovu = (session?: Partial<Session>) => {
  const listeners = new Set<SessionListener>();
  const reportInboxTheme = vi.fn(async (_theme: InboxThemeReport) => {});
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

// The page of an app: a wrapper that sets the theme, and inside it the element the Inbox is mounted in.
const createPage = () => {
  const wrapper = document.createElement('div');
  const mountPoint = document.createElement('div');
  wrapper.appendChild(mountPoint);
  document.body.appendChild(wrapper);

  return { wrapper, mountPoint };
};

const mount = (
  fake: ReturnType<typeof createFakeNovu>,
  { appearance: initial, mountPoint }: { appearance?: AllAppearance; mountPoint?: Element } = {}
) => {
  const [appearance, setAppearance] = createSignal<AllAppearance | undefined>(initial);
  const [inboxMount, setInboxMount] = createSignal<Element | undefined>(mountPoint);
  const [novu, setNovu] = createSignal(fake.novu);
  const dispose = createRoot((disposeRoot) => {
    createThemeReportEffect({ novu, appearance, inboxMount });

    return disposeRoot;
  });

  return { setAppearance, setInboxMount, setNovu, dispose };
};

const sentThemes = (fake: ReturnType<typeof createFakeNovu>) =>
  fake.reportInboxTheme.mock.calls.map(([theme]) => theme.variables.colorPrimary);

// Lets the promise of a report and what follows it run.
const settle = async () => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

let page: ReturnType<typeof createPage>;

beforeEach(() => {
  page = createPage();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  document.body.removeAttribute('style');
});

describe('readInboxTheme', () => {
  it('merges the variables of the base themes under those of the app', () => {
    const theme = readInboxTheme(
      {
        baseTheme: [
          { variables: { colorBackground: '#000', colorPrimary: '#111' } },
          { variables: { fontSize: '14px' } },
        ],
        variables: { colorPrimary: '#dd2450', borderRadius: '4px' },
      },
      page.mountPoint
    );

    expect(theme.variables).toEqual({
      colorBackground: '#000',
      colorPrimary: '#dd2450',
      fontSize: '14px',
      borderRadius: '4px',
    });
  });

  it('has no variables for an Inbox with the default look', () => {
    expect(readInboxTheme(undefined, page.mountPoint).variables).toEqual({});
  });

  it('reads the font family from where the Inbox is, not from the body', () => {
    document.body.style.fontFamily = 'Arial';
    page.wrapper.style.fontFamily = 'Inter, sans-serif';

    expect(readInboxTheme(undefined, page.mountPoint).fontFamily).toBe('Inter, sans-serif');
  });

  it('resolves a CSS variable inside the element the Inbox is mounted in', () => {
    const appendChild = vi.spyOn(page.mountPoint, 'appendChild');

    readInboxTheme({ variables: { colorPrimary: 'var(--brand)' } }, page.mountPoint);

    // jsdom does not resolve `var()`, so the test checks where the value is read: a probe put in the mount point,
    // and taken out again.
    expect(appendChild).toHaveBeenCalledTimes(1);
    expect(page.mountPoint.childElementCount).toBe(0);
  });
});

describe('createThemeReportEffect', () => {
  const purple = { variables: { colorPrimary: '#dd2450' } };
  const blue = { variables: { colorPrimary: '#0000ff' } };

  it('sends nothing when the session does not ask for the theme', () => {
    const fake = createFakeNovu();
    const { dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });

    fake.resolveSession({ token: 'token' });

    expect(fake.reportInboxTheme).not.toHaveBeenCalled();
    dispose();
  });

  it('sends the theme once when the session asks for it', async () => {
    const fake = createFakeNovu();
    const { dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });

    fake.resolveSession({ reportTheme: true });
    await settle();
    // A renewed session asks again. The theme is the same, so it is not sent again.
    fake.resolveSession({ reportTheme: true });
    await settle();

    expect(sentThemes(fake)).toEqual(['#dd2450']);
    dispose();
  });

  it('sends the theme of a session that resolved before the UI started', () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { dispose } = mount(fake, { mountPoint: page.mountPoint });

    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('sends nothing from an engine that shows no Inbox, and starts when an Inbox is mounted', () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { setInboxMount, dispose } = mount(fake, { appearance: purple });

    expect(fake.reportInboxTheme).not.toHaveBeenCalled();

    setInboxMount(page.mountPoint);

    expect(sentThemes(fake)).toEqual(['#dd2450']);
    dispose();
  });

  it('sends again only when the theme changes', async () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { setAppearance, dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });
    await settle();

    setAppearance({ variables: { colorPrimary: '#dd2450' } });
    await settle();
    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);

    setAppearance(blue);
    await settle();
    expect(sentThemes(fake)).toEqual(['#dd2450', '#0000ff']);
    dispose();
  });

  it('stops when a later session does not ask for the theme', async () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { setAppearance, dispose } = mount(fake, { mountPoint: page.mountPoint });
    await settle();

    fake.resolveSession({ token: 'another-subscriber' });
    setAppearance(blue);
    await settle();

    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('waits for a report to finish before it sends the next theme, and sends only the newest', async () => {
    const fake = createFakeNovu({ reportTheme: true });
    let finishFirst: () => void = () => {};
    fake.reportInboxTheme.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)));
    const { setAppearance, dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });

    setAppearance(blue);
    setAppearance({ variables: { colorPrimary: '#00ff00' } });
    await settle();
    expect(sentThemes(fake)).toEqual(['#dd2450']);

    finishFirst();
    await settle();

    expect(sentThemes(fake)).toEqual(['#dd2450', '#00ff00']);
    dispose();
  });

  it('sends the theme of another application, though a report of the one before it is still on its way', async () => {
    const first = createFakeNovu({ reportTheme: true });
    let finishFirst: () => void = () => {};
    first.reportInboxTheme.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)));
    const { setNovu, dispose } = mount(first, { appearance: purple, mountPoint: page.mountPoint });

    // The app changed its options: the engine has a new client, with the same theme.
    const second = createFakeNovu({ reportTheme: true });
    setNovu(second.novu);
    await settle();
    expect(sentThemes(second)).toEqual(['#dd2450']);

    // The old report ends late. It does not count as the new application's saved theme.
    finishFirst();
    await settle();
    second.resolveSession({ reportTheme: true });
    await settle();

    expect(sentThemes(first)).toEqual(['#dd2450']);
    expect(sentThemes(second)).toEqual(['#dd2450']);
    dispose();
  });

  it('tries a failed report again, and stops after the last delay', async () => {
    vi.useFakeTimers();
    const fake = createFakeNovu({ reportTheme: true });
    fake.reportInboxTheme.mockRejectedValue(new Error('offline'));
    const { dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });

    for (const delay of THEME_REPORT_RETRY_DELAYS_MS) {
      await vi.advanceTimersByTimeAsync(delay);
    }
    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1 + THEME_REPORT_RETRY_DELAYS_MS.length);

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1 + THEME_REPORT_RETRY_DELAYS_MS.length);
    dispose();
  });

  it('saves the theme with a retry that succeeds, and sends it no more', async () => {
    vi.useFakeTimers();
    const fake = createFakeNovu({ reportTheme: true });
    fake.reportInboxTheme.mockRejectedValueOnce(new Error('offline'));
    const { dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(sentThemes(fake)).toEqual(['#dd2450', '#dd2450']);
    dispose();
  });

  it('does not retry after the engine is disposed', async () => {
    vi.useFakeTimers();
    const fake = createFakeNovu({ reportTheme: true });
    fake.reportInboxTheme.mockRejectedValue(new Error('offline'));
    const { dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });
    await vi.advanceTimersByTimeAsync(0);

    dispose();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);
  });

  it('reads the page again when a parent of the Inbox changes its class or style', async () => {
    const fake = createFakeNovu({ reportTheme: true });
    const { dispose } = mount(fake, { appearance: purple, mountPoint: page.mountPoint });
    await settle();
    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(1);

    // The appearance is the same. Only the page changed: here the font, as a `--brand` variable would.
    page.wrapper.style.fontFamily = 'Georgia';
    await new Promise((resolve) => setTimeout(resolve, THEME_REREAD_DELAY_MS + 100));
    await settle();

    expect(fake.reportInboxTheme).toHaveBeenCalledTimes(2);
    expect(fake.reportInboxTheme.mock.calls[1][0].fontFamily).toBe('Georgia');
    dispose();
  });
});
