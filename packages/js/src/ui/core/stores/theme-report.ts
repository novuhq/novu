import { Accessor, createEffect, createSignal } from 'solid-js';
import type { Novu } from '../../../novu';
import type { InboxThemeReport } from '../../../types';
import type { AllAppearance, Variables } from '../../types';
import { createNovuEventEffect } from './events';

const STYLE_PROPERTY: Partial<Record<keyof Variables, 'fontSize' | 'borderTopLeftRadius'>> = {
  fontSize: 'fontSize',
  borderRadius: 'borderTopLeftRadius',
};

function hostElement(container: Node | null | undefined): Element | undefined {
  if (typeof document === 'undefined') return undefined;

  return container instanceof Element ? container : document.body;
}

// A value such as `var(--brand)` means something only on the app's own page, so the page resolves it.
function resolveValue(name: keyof Variables, value: string, host: Element | undefined): string | undefined {
  if (!value.includes('var(')) return value;
  if (!host) return undefined;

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
 * font family the Inbox inherits from the page. Element styles, class names and custom renderers are not part of it.
 */
export function readInboxTheme(
  appearance: AllAppearance | undefined,
  container: Node | null | undefined
): InboxThemeReport {
  const baseTheme = appearance?.baseTheme;
  const themes = Array.isArray(baseTheme) ? baseTheme : baseTheme ? [baseTheme] : [];
  const merged: Variables = Object.assign({}, ...themes.map((theme) => theme.variables), appearance?.variables);
  const host = hostElement(container);
  const variables: Record<string, string> = {};

  for (const [name, value] of Object.entries(merged)) {
    const resolved = typeof value === 'string' ? resolveValue(name as keyof Variables, value, host) : undefined;
    if (resolved) variables[name] = resolved;
  }

  const fontFamily = host ? getComputedStyle(host).fontFamily : '';

  return { variables, ...(fontFamily ? { fontFamily } : {}) };
}

/**
 * Tells Novu how this Inbox looks when the session asks for it. Only the app that connected the Inbox is asked,
 * for a day, so the dashboard can draw the same Inbox; any other session sends nothing. A theme is sent once, and
 * again only when it changes.
 */
export const createThemeReportEffect = ({
  novu,
  appearance,
  container,
}: {
  novu: Accessor<Novu>;
  appearance: Accessor<AllAppearance | undefined>;
  container: Accessor<Node | null | undefined>;
}) => {
  const [isWanted, setIsWanted] = createSignal(false);
  let lastSent: string | undefined;

  // An instance given by the app can have its session already.
  createEffect(() => setIsWanted(novu().session?.reportTheme === true));
  createNovuEventEffect(novu, 'session.initialize.resolved', ({ data }) => setIsWanted(data?.reportTheme === true));

  createEffect(() => {
    if (!isWanted()) {
      lastSent = undefined;

      return;
    }

    const theme = readInboxTheme(appearance(), container());
    const serialized = JSON.stringify(theme);
    if (serialized === lastSent) return;

    lastSent = serialized;
    // The report is for the dashboard's preview. The Inbox works the same when it fails.
    novu()
      .reportInboxTheme(theme)
      .catch(() => {});
  });
};
