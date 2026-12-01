import { NovuProvider } from '@novu/react';
import { type ComponentProps, createContext, type ReactNode } from 'react';
import { Outlet } from 'react-router-dom';
import { SOCKET_OPTIONS } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { useDashboardInboxIdentity } from '@/hooks/use-dashboard-inbox-identity';
import { apiHostnameManager } from '@/utils/api-hostname-manager';
import { createContextHook } from '@/utils/context';

type ConnectSubscriberContextValue = {
  subscriberId: string;
  isReady: boolean;
};

const ConnectSubscriberContext = createContext<ConnectSubscriberContextValue>({
  subscriberId: '',
  isReady: false,
});

export const useConnectSubscriber = createContextHook(ConnectSubscriberContext);

type ConnectSubscriberProviderProps = {
  children?: ReactNode;
};

type NovuProviderChildren = ComponentProps<typeof NovuProvider>['children'];

export function ConnectSubscriberProvider({ children }: ConnectSubscriberProviderProps) {
  const { currentUser, isUserLoaded } = useAuth();
  const { currentEnvironment } = useEnvironment();
  const inboxIdentity = useDashboardInboxIdentity(currentEnvironment);

  const isReady = isUserLoaded && !!currentUser?._id && !!currentEnvironment?.identifier;
  const subscriberId = currentUser?._id || '';
  const routedContent = (children === undefined ? <Outlet /> : children) as NovuProviderChildren;

  if (!isReady) {
    return (
      <ConnectSubscriberContext.Provider value={{ subscriberId, isReady: false }}>
        {routedContent}
      </ConnectSubscriberContext.Provider>
    );
  }

  // Wrapping the page in NovuProvider later would remount it, so it waits for the identity unrendered.
  if (inboxIdentity.status !== 'ready') {
    return null;
  }

  return (
    <ConnectSubscriberContext.Provider value={{ subscriberId: inboxIdentity.subscriberId, isReady: true }}>
      <NovuProvider
        key={inboxIdentity.remountKey}
        {...inboxIdentity.providerProps}
        applicationIdentifier={currentEnvironment.identifier}
        apiUrl={apiHostnameManager.getHostname()}
        socketUrl={apiHostnameManager.getWebSocketHostname()}
        socketOptions={SOCKET_OPTIONS}
      >
        {routedContent}
      </NovuProvider>
    </ConnectSubscriberContext.Provider>
  );
}
