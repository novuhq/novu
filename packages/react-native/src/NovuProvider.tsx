import { NovuProvider as ReactNovuProvider, useNovu } from '@novu/react/hooks';
import { createElement, useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

const ReconnectOnForeground = () => {
  const novu = useNovu();

  useEffect(() => {
    let previous: AppStateStatus = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      // `inactive` is iOS's control center or app switcher, which does not suspend the app.
      if (next === 'inactive') {
        return;
      }
      if (previous === 'background' && next === 'active') {
        void novu.socket.reconnect();
      }
      previous = next;
    });

    return () => subscription.remove();
  }, [novu]);

  return null;
};

export const NovuProvider: typeof ReactNovuProvider = (props) =>
  createElement(ReactNovuProvider, props, <ReconnectOnForeground />, props.children);
