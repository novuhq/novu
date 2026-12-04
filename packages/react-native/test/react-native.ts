import type { AppStateStatus } from 'react-native';

/** React Native is not installed in the monorepo; tests swap in this AppState, which they can drive. */
const listeners = new Set<(state: AppStateStatus) => void>();

export const AppState = {
  currentState: 'active' as AppStateStatus,
  addEventListener(_type: 'change', listener: (state: AppStateStatus) => void) {
    listeners.add(listener);

    return { remove: () => listeners.delete(listener) };
  },
};

export const appStateListenerCount = () => listeners.size;

export const changeAppState = (state: AppStateStatus) => {
  AppState.currentState = state;
  for (const listener of [...listeners]) listener(state);
};
