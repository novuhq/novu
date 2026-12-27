import { Accessor, createEffect, createSignal, onCleanup } from 'solid-js';
import type { Novu } from '../../../novu';
import type { InboxThemeReport } from '../../../types';
import type { AllAppearance, Variables } from '../../types';
import { createNovuEventEffect } from './events';

const STYLE_PROPERTY: Partial<Record<keyof Variables, 'fontSize' | 'borderTopLeftRadius'>> = {
  fontSize: 'fontSize',
  borderRadius: 'borderTopLeftRadius',
};

// A value such as `var(--brand)` means something only on the app's own page, so the page resolves it.
function resolveValue(name: keyof Variables, value: string, host: Element): string | undefined {
  if (!value.includes('var(')) return value;

  const property = STYLE_PROPERTY[name] ?? 'color';
  const probe = document.createElement('span');
  probe.style.display = 'none';
  probe.style[property] = value;
  host.appendChild(probe);
  const resolved = getComputedStyle(probe)[property];
  probe.remove();

  return resolved || undefined;
}

/**
 * The part of the appearance that plain values can say: the variables of the base themes and of the app, and the
 * font family the Inbox inherits. Element styles, class names and custom renderers are not part of it. `host` is
 * the element the Inbox is mounted in: a CSS variable or a font set on one of its parents counts there, as it does
 * for the Inbox.
 */
export function readInboxTheme(appearance: AllAppearance | undefined, host: Element): InboxThemeReport {
  const baseTheme = appearance?.baseTheme;
  const themes = Array.isArray(baseTheme) ? baseTheme : baseTheme ? [baseTheme] : [];
  const merged: Variables = Object.assign({}, ...themes.map((theme) => theme.variables), appearance?.variables);
  const variables: Record<string, string> = {};

  for (const [name, value] of Object.entries(merged)) {
    const resolved = typeof value === 'string' ? resolveValue(name as keyof Variables, value, host) : undefined;
    if (resolved) variables[name] = resolved;
  }

  const fontFamily = getComputedStyle(host).fontFamily;

  return { variables, ...(fontFamily ? { fontFamily } : {}) };
}

/** A report that fails is tried again after these delays. After the last one it waits for the theme to change. */
export const THEME_REPORT_RETRY_DELAYS_MS = [2_000, 10_000, 30_000];

/** A change of a parent's class or style can change a CSS variable. The page is read again this long after it. */
export const THEME_REREAD_DELAY_MS = 250;

// Calls `onChange` when an attribute of the element or of one of its parents changes, up to the document element.
function observeAncestors(host: Element, onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {};

  const observer = new MutationObserver(onChange);
  for (let node: Element | null = host; node; node = node.parentElement) {
    observer.observe(node, { attributes: true });
  }
  // An Inbox in a shadow root has no parent element there: the page outside it still sets the variables.
  const root = host.getRootNode();
  if (root instanceof ShadowRoot) {
    for (let node: Element | null = root.host; node; node = node.parentElement) {
      observer.observe(node, { attributes: true });
    }
  }

  return () => observer.disconnect();
}

/**
 * Tells Novu how this Inbox looks when the session asks for it. Only the app that connected the Inbox is asked,
 * for a day, so the dashboard can draw the same Inbox; any other session sends nothing, and so does an engine that
 * shows no Inbox (a Subscription or a connect button has its own appearance). A theme is sent once, and again only
 * when it changes. Reports go out one at a time, so the last one saved is the newest.
 */
export const createThemeReportEffect = ({
  novu,
  appearance,
  inboxMount,
}: {
  novu: Accessor<Novu>;
  appearance: Accessor<AllAppearance | undefined>;
  /** The element an Inbox of this engine is mounted in, if it has one. */
  inboxMount: Accessor<Element | undefined>;
}) => {
  const [isWanted, setIsWanted] = createSignal(false);
  // Changed to read the page again when only its CSS changed.
  const [pageVersion, setPageVersion] = createSignal(0);
  let desired: { theme: InboxThemeReport; serialized: string } | undefined;
  let saved: string | undefined;
  let isSending = false;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let isDisposed = false;
  // The client the state above belongs to. Another application or subscriber gets another client, and starts over.
  let client: Novu | undefined;

  const clearRetry = () => {
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
  };

  const send = () => {
    if (isDisposed || isSending || retryTimer !== undefined || !desired || desired.serialized === saved) return;

    const next = desired;
    const sender = client;
    if (!sender) return;

    let hasFailed = false;
    isSending = true;
    sender
      .reportInboxTheme(next.theme)
      // The report is for the dashboard's preview. The Inbox works the same when it fails.
      .catch(() => {
        hasFailed = true;
      })
      .finally(() => {
        // A report of the client before this one says nothing about what this client has saved.
        if (sender !== client) return;

        if (hasFailed) {
          failures += 1;
        } else {
          saved = next.serialized;
          failures = 0;
        }
        isSending = false;
        if (failures === 0) {
          // The theme can have changed while this one was on its way.
          send();

          return;
        }

        const delay = THEME_REPORT_RETRY_DELAYS_MS[failures - 1];
        if (delay === undefined || isDisposed) return;

        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          send();
        }, delay);
      });
  };

  // An instance given by the app can have its session already.
  createEffect(() => setIsWanted(novu().session?.reportTheme === true));
  createNovuEventEffect(novu, 'session.initialize.resolved', ({ data }) => setIsWanted(data?.reportTheme === true));

  createEffect(() => {
    const host = isWanted() ? inboxMount() : undefined;
    if (!host) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = observeAncestors(host, () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => setPageVersion((version) => version + 1), THEME_REREAD_DELAY_MS);
    });

    onCleanup(() => {
      stop();
      if (timer !== undefined) clearTimeout(timer);
    });
  });

  createEffect(() => {
    pageVersion();
    const current = novu();
    const host = isWanted() ? inboxMount() : undefined;

    if (current !== client || !host) {
      client = current;
      desired = undefined;
      saved = undefined;
      isSending = false;
      failures = 0;
      clearRetry();
    }
    if (!host) return;

    const theme = readInboxTheme(appearance(), host);
    const serialized = JSON.stringify(theme);
    if (serialized === desired?.serialized) return;

    // A new theme starts over: it is sent now, whatever happened to the one before it.
    desired = { theme, serialized };
    failures = 0;
    clearRetry();
    send();
  });

  onCleanup(() => {
    isDisposed = true;
    clearRetry();
  });
};
