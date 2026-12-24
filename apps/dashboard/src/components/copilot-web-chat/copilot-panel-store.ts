import { useSyncExternalStore } from 'react';
import {
  type CopilotPanelLayout,
  type CopilotViewport,
  getCopilotTopLimit,
  parseCopilotPanelLayout,
} from './copilot-panel-layout';
import { readCopilotTopBarBottom } from './copilot-surface';

const STORAGE_KEY = 'novu-copilot-panel-layout';

function readStoredLayout(): CopilotPanelLayout {
  try {
    return parseCopilotPanelLayout(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return parseCopilotPanelLayout(null);
  }
}

let layout: CopilotPanelLayout | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function getLayout(): CopilotPanelLayout {
  layout ??= readStoredLayout();

  return layout;
}

export function setCopilotPanelLayout(next: CopilotPanelLayout) {
  layout = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable (private mode, blocked site data); the choice then lasts until a reload.
  }
  for (const listener of listeners) listener();
}

/** The panel's size and where it was moved, kept across pages and reloads. */
export function useCopilotPanelLayout(): CopilotPanelLayout {
  return useSyncExternalStore(subscribe, getLayout);
}

let viewport: CopilotViewport | undefined;

function getViewport(): CopilotViewport {
  const { innerWidth: width, innerHeight: height } = window;
  if (viewport?.width !== width || viewport?.height !== height) viewport = { width, height };

  return viewport;
}

function subscribeToViewport(listener: () => void) {
  window.addEventListener('resize', listener);

  return () => window.removeEventListener('resize', listener);
}

export function useCopilotViewport(): CopilotViewport {
  return useSyncExternalStore(subscribeToViewport, getViewport);
}

/** Read on every render and when a drag or resize starts: a banner above the top bar moves it without a resize event. */
export function readCopilotTopLimit(): number {
  return getCopilotTopLimit(readCopilotTopBarBottom());
}

export function useCopilotTopLimit(): number {
  return useSyncExternalStore(subscribeToViewport, readCopilotTopLimit);
}
