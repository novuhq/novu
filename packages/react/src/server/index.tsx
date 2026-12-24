import type { InboxProps } from '../components/Inbox';
import type { NotificationItem as ClientNotificationItem } from '../components/notification-item/NotificationItem';
import { ShadowRootDetector } from '../components/ShadowRootDetector';
import type {
  UseCreateSubscriptionProps,
  UseCreateSubscriptionResult,
  UseNotificationsProps,
  UseNotificationsResult,
  UsePreferencesProps,
  UsePreferencesResult,
  UseRemoveSubscriptionProps,
  UseRemoveSubscriptionResult,
  UseScheduleProps,
  UseScheduleResult,
  UseSubscriptionProps,
  UseSubscriptionResult,
  UseSubscriptionsProps,
  UseSubscriptionsResult,
  UseUpdateSubscriptionProps,
  UseUpdateSubscriptionResult,
  UseWebChatProps,
  UseWebChatResult,
} from '../hooks';
import type { NovuProviderProps } from '../hooks/NovuProvider';
import type { UseCountsProps, UseCountsResult } from '../hooks/useCounts';

/**
 * Exporting all components from the components folder
 * as empty functions to fix build errors in SSR
 * This will be replaced with actual components
 * when we implement the SSR components in @novu/js/ui
 */
export function Inbox(props: InboxProps) {
  return <ShadowRootDetector />;
}

export function InboxContent() {}

export function Notifications() {}

/** The server stand-in for a client component: it takes exactly the client's props and renders nothing. */
type ServerStub<TComponent> = TComponent extends (...args: infer TArgs) => unknown ? (...args: TArgs) => null : never;

/** A stubbed component together with the stubs of its static parts, so a part missing here fails to compile. */
type ServerCounterpart<TComponent> = ServerStub<TComponent> & {
  [TPart in keyof TComponent as TComponent[TPart] extends (...args: never) => unknown ? TPart : never]: ServerStub<
    TComponent[TPart]
  >;
};

const createStub = () => () => null;

export const NotificationItem: ServerCounterpart<typeof ClientNotificationItem> = Object.assign(createStub(), {
  Avatar: createStub(),
  Content: createStub(),
  Text: createStub(),
  Subject: createStub(),
  Body: createStub(),
  DefaultActions: createStub(),
  CustomActions: createStub(),
  Date: createStub(),
  Dot: createStub(),
});

export function Preferences() {}

export function Bell() {}

export function NovuProvider(props: NovuProviderProps) {
  return <>{props.children}</>;
}

export function Subscription() {
  return <ShadowRootDetector />;
}

export function SubscriptionButton() {}

export function SubscriptionPreferences() {}

export function SlackConnectButton() {
  return <ShadowRootDetector />;
}

export function SlackLinkUser() {
  return <ShadowRootDetector />;
}

export function MsTeamsConnectButton() {
  return <ShadowRootDetector />;
}

export function MsTeamsLinkUser() {
  return <ShadowRootDetector />;
}

export function TelegramConnectButton() {
  return <ShadowRootDetector />;
}

export function useNovu() {
  return null;
}

export function useWebChat(_: UseWebChatProps): UseWebChatResult {
  return {
    messages: [],
    pendingActions: [],
    isLoading: true,
    isRunning: false,
    isStopping: false,
    typing: undefined,
    conversationStatus: 'active',
    run: { isRunning: false, isStopping: false },
    pagination: {
      status: 'idle',
      hasMore: false,
      fetchMore: () => Promise.resolve({ data: undefined, error: undefined }),
    },
    isRecovering: false,
    catchUpError: undefined,
    refetch: () => Promise.resolve(),
    sendMessage: () => Promise.resolve({ data: undefined, error: undefined }),
    respondToAction: () => Promise.resolve({ data: undefined, error: undefined }),
    sendAction: () => Promise.resolve({ data: undefined, error: undefined }),
    retryMessage: () => Promise.resolve({ data: undefined, error: undefined }),
    stop: () => Promise.resolve({ data: undefined, error: undefined }),
    startNewConversation: () => {},
  };
}

export function useCounts(_: UseCountsProps): UseCountsResult {
  return {
    isLoading: false,
    isFetching: false,
    refetch: () => Promise.resolve(),
  };
}

export function useNotifications(_: UseNotificationsProps): UseNotificationsResult {
  return {
    isLoading: false,
    isFetching: false,
    hasMore: false,
    readAll: () => Promise.resolve({ data: undefined, error: undefined }),
    seenAll: () => Promise.resolve({ data: undefined, error: undefined }),
    archiveAll: () => Promise.resolve({ data: undefined, error: undefined }),
    archiveAllRead: () => Promise.resolve({ data: undefined, error: undefined }),
    refetch: () => Promise.resolve(),
    fetchMore: () => Promise.resolve(),
  };
}

export function usePreferences(_: UsePreferencesProps): UsePreferencesResult {
  return {
    isLoading: false,
    isFetching: false,
    refetch: () => Promise.resolve(),
  };
}

export function useSchedule(_: UseScheduleProps): UseScheduleResult {
  return {
    isLoading: false,
    isFetching: false,
    refetch: () => Promise.resolve(),
  };
}

export function useSubscription(_: UseSubscriptionProps): UseSubscriptionResult {
  return {
    isLoading: false,
    isFetching: false,
    refetch: () => Promise.resolve(),
  };
}

export function useCreateSubscription(_: UseCreateSubscriptionProps = {}): UseCreateSubscriptionResult {
  return {
    isCreating: false,
    error: undefined,
    create: () => Promise.resolve({ data: undefined, error: undefined }),
  };
}

export function useUpdateSubscription(_: UseUpdateSubscriptionProps = {}): UseUpdateSubscriptionResult {
  return {
    isUpdating: false,
    error: undefined,
    update: () => Promise.resolve({ data: undefined, error: undefined }),
  };
}

export function useRemoveSubscription(_: UseRemoveSubscriptionProps = {}): UseRemoveSubscriptionResult {
  return {
    isRemoving: false,
    error: undefined,
    remove: () => Promise.resolve({ data: undefined, error: undefined }),
  };
}

export function useSubscriptions(_: UseSubscriptionsProps): UseSubscriptionsResult {
  return {
    isLoading: false,
    isFetching: false,
    refetch: () => Promise.resolve(),
  };
}

export type * from '@novu/js';
export {
  NovuError,
  PreferenceLevel,
  pendingActionKey,
  SeverityLevelEnum,
  SignedOutError,
  SubscriberTokenRequiredError,
  SubscriptionNotAllowedError,
  WebChatPlanLimitError,
  WorkflowCriticalityEnum,
} from '@novu/js';

export type {
  AllLocalization,
  AllLocalizationKey,
  ElementStyles,
  InboxAppearance,
  InboxAppearanceCallback,
  InboxAppearanceCallbackFunction,
  InboxAppearanceCallbackKeys,
  InboxAppearanceKey,
  InboxElements,
  InboxLocalization,
  InboxLocalizationKey,
  InboxTheme,
  NotificationActionClickHandler,
  NotificationClickHandler,
  NotificationRenderer,
  PreferenceGroups,
  PreferencesFilter,
  RouterPush,
  SubscriptionAppearance,
  SubscriptionAppearanceCallback,
  SubscriptionAppearanceCallbackFunction,
  SubscriptionAppearanceCallbackKeys,
  SubscriptionAppearanceKey,
  SubscriptionElements,
  SubscriptionLocalization,
  SubscriptionLocalizationKey,
  SubscriptionTheme,
  Tab,
  Variables,
} from '@novu/js/ui';

export type {
  BellProps,
  InboxContentProps,
  InboxProps,
  NotificationItemProps,
  NotificationProps,
  NovuProviderProps,
} from '../components';

export type {
  UseCountsProps,
  UseCountsResult,
  UseNotificationsProps,
  UseNotificationsResult,
  UsePreferencesResult,
  UseScheduleProps as UsePreferencesProps,
  UseWebChatProps,
  UseWebChatResult,
} from '../hooks';

export type {
  BaseProps,
  BellRenderer,
  BodyRenderer,
  DefaultInboxProps,
  DefaultProps,
  NoRendererProps,
  NotificationRendererProps,
  NotificationsRenderer,
  SubjectBodyRendererProps,
  SubjectRenderer,
  WithChildrenProps,
} from '../utils/types';
