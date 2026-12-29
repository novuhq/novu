import type { RulesLogic } from 'json-logic-js';
import type { GetToken } from './session/token-source';
import { NovuError } from './utils/errors';

export type { FiltersCountResponse, ListNotificationsResponse } from './notifications';
export type { Notification } from './notifications/notification';
export type { Preference } from './preferences/preference';
export type { Schedule } from './preferences/schedule';
export type { NovuError } from './utils/errors';

declare global {
  /**
   * If you want to provide custom types for the notification.data object,
   * simply redeclare this rule in the global namespace.
   * Every notification object will use the provided type.
   */
  interface NotificationData {
    [k: string]: unknown;
  }
}

export enum NotificationStatus {
  READ = 'read',
  SEEN = 'seen',
  SNOOZED = 'snoozed',
  UNREAD = 'unread',
  UNSEEN = 'unseen',
  UNSNOOZED = 'unsnoozed',
}

export enum NotificationButton {
  PRIMARY = 'primary',
  SECONDARY = 'secondary',
}

export enum NotificationActionStatus {
  PENDING = 'pending',
  DONE = 'done',
}

export enum PreferenceLevel {
  GLOBAL = 'global',
  TEMPLATE = 'template',
}

export enum ChannelType {
  IN_APP = 'in_app',
  EMAIL = 'email',
  SMS = 'sms',
  CHAT = 'chat',
  PUSH = 'push',
  TOOL = 'tool',
}

export enum WebSocketEvent {
  RECEIVED = 'notification_received',
  ARCHIVED = 'notification_archived',
  DELETED = 'notification_deleted',
  UPDATED = 'notification_updated',
  UNREAD = 'unread_count_changed',
  UNSEEN = 'unseen_count_changed',
  AGENT_EVENT = 'agent_event',
}

export enum SocketType {
  SOCKET_IO = 'socket.io',
  PARTY_SOCKET = 'partysocket',
}

export type SocketTypeOption = 'cloud' | 'self-hosted';

export type NovuSocketOptions = {
  socketType?: SocketTypeOption;
  [key: string]: unknown;
};

export enum SeverityLevelEnum {
  HIGH = 'high',
  MEDIUM = 'medium',
  LOW = 'low',
  NONE = 'none',
}

export enum WorkflowCriticalityEnum {
  CRITICAL = 'critical',
  NON_CRITICAL = 'nonCritical',
  ALL = 'all',
}

export type UnreadCount = {
  total: number;
  severity: Record<SeverityLevelEnum, number>;
};

export type Session = {
  token: string;
  /** @deprecated Use unreadCount.total instead */
  totalUnreadCount: number;
  unreadCount: UnreadCount;
  removeNovuBranding: boolean;
  isDevelopmentMode: boolean;
  maxSnoozeDurationHours: number;
  applicationIdentifier?: string;
  contextKeys?: string[];
  /** @internal Set when Novu asks this app to report the look of its Inbox, for the preview in the dashboard. */
  reportTheme?: boolean;
};

/** The look of the Inbox in plain values: its appearance variables and the font family of the page. */
export type InboxThemeReport = {
  variables: Record<string, string>;
  fontFamily?: string;
};

export type Subscriber = {
  id?: string;
  subscriberId: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  avatar?: string;
  locale?: string;
  data?: Record<string, unknown>;
  timezone?: string;
};

export type Redirect = {
  url: string;
  target?: '_self' | '_blank' | '_parent' | '_top' | '_unfencedTop';
};

export enum ActionTypeEnum {
  PRIMARY = 'primary',
  SECONDARY = 'secondary',
}

export type Action = {
  label: string;
  isCompleted: boolean;
  redirect?: Redirect;
};

export type Workflow = {
  id: string;
  identifier: string;
  name: string;
  critical: boolean;
  tags?: string[];
  severity: SeverityLevelEnum;
};

export type TagsFilterOrGroup = { or: string[] };

export type TagsFilterAndForm = { and: TagsFilterOrGroup[] };

/**
 * Inbox tag filter: a **single** OR-group as `string[]` or `{ or: string[] }`, or **multiple** OR-groups (AND of OR) as `{ and: [{ or: string[] }, ...] }`.
 *
 * @example Single OR-group — match notifications tagged `promo` **or** `sale`
 * ```ts
 * const tags: TagsFilter = ['promo', 'sale'];
 * ```
 *
 * @example AND of OR-groups — match (`urgent` **or** `critical`) **and** (`billing`)
 * ```ts
 * const tags: TagsFilter = {
 *   and: [{ or: ['urgent', 'critical'] }, { or: ['billing'] }],
 * };
 * ```
 */
export type TagsFilter = string[] | TagsFilterOrGroup | TagsFilterAndForm;

export type InboxNotification = {
  id: string;
  transactionId: string;
  subject?: string;
  body: string;
  to: Subscriber;
  isRead: boolean;
  isSeen: boolean;
  isArchived: boolean;
  isSnoozed: boolean;
  snoozedUntil?: string | null;
  deliveredAt?: string[];
  createdAt: string;
  readAt?: string | null;
  firstSeenAt?: string | null;
  archivedAt?: string | null;
  avatar?: string;
  primaryAction?: Action;
  secondaryAction?: Action;
  channelType: ChannelType;
  tags?: string[];
  data?: NotificationData;
  redirect?: Redirect;
  workflow?: Workflow;
  severity: SeverityLevelEnum;
};

/** The status fields that changed on a notification, with their new values. A value that was cleared is `null`. */
export type NotificationChanges = Partial<
  Pick<InboxNotification, 'isSeen' | 'isRead' | 'isArchived' | 'isSnoozed' | 'readAt' | 'archivedAt' | 'snoozedUntil'>
>;

export type NotificationFilter = {
  tags?: TagsFilter;
  read?: boolean;
  archived?: boolean;
  snoozed?: boolean;
  seen?: boolean;
  /**
   * Filter notifications by keys in their `data` object.
   *
   * Each top-level key value can be:
   *  - a scalar (exact equality)
   *  - `Scalar[]` (OR — match any of the listed values)
   *  - `{ or: Scalar[] }` (explicit OR)
   *  - `{ and: [{ or: Scalar[] }, ...] }` (AND of OR-groups)
   *  - a 1-level nested object whose sub-keys follow the same rules
   *
   * Across keys clauses are AND-ed together.
   */
  data?: Record<string, unknown>;
  severity?: SeverityLevelEnum | SeverityLevelEnum[];
  createdGte?: number;
  createdLte?: number;
};

export type ChannelPreference = {
  email?: boolean;
  sms?: boolean;
  in_app?: boolean;
  chat?: boolean;
  push?: boolean;
  tool?: boolean;
};

export type PaginatedResponse<T = unknown> = {
  data: T[];
  hasMore: boolean;
  totalCount: number;
  pageSize: number;
  page: number;
};

export type TimeRange = {
  start: string;
  end: string;
};

export type DaySchedule = {
  isEnabled: boolean;
  hours?: Array<TimeRange>;
};

export type WeeklySchedule = {
  monday?: DaySchedule;
  tuesday?: DaySchedule;
  wednesday?: DaySchedule;
  thursday?: DaySchedule;
  friday?: DaySchedule;
  saturday?: DaySchedule;
  sunday?: DaySchedule;
};

export type DefaultSchedule = {
  isEnabled?: boolean;
  weeklySchedule?: WeeklySchedule;
};

export type ContextValue =
  | string
  | {
      id: string;
      data?: Record<string, unknown>;
    };

export type Context = Partial<Record<string, ContextValue>>;

/** A context without `data`, by type: `{ tenant: 'acme' }` or `{ tenant: { id: 'acme' } }`. */
export type ContextIdsInput = Partial<Record<string, string | { id: string; data?: never }>>;

export type PreferencesResponse = {
  level: PreferenceLevel;
  enabled: boolean;
  condition?: RulesLogic;
  subscriptionId?: string;
  channels: ChannelPreference;
  overrides?: IPreferenceOverride[];
  workflow?: Workflow;
  schedule?: {
    isEnabled: boolean;
    weeklySchedule?: WeeklySchedule;
  };
};

export enum PreferenceOverrideSourceEnum {
  SUBSCRIBER = 'subscriber',
  TEMPLATE = 'template',
  WORKFLOW_OVERRIDE = 'workflowOverride',
}

export type IPreferenceOverride = {
  channel: ChannelType;
  source: PreferenceOverrideSourceEnum;
};

export type SubscriptionPreferenceResponse = Omit<
  PreferencesResponse,
  'subscriptionId' | 'workflow' | 'schedule' | 'level' | 'channels'
> & {
  subscriptionId: string;
  workflow: Workflow;
};

export type SubscriptionResponse = {
  id: string;
  identifier: string;
  name?: string;
  preferences?: Array<SubscriptionPreferenceResponse>;
};

export type Options = {
  refetch?: boolean;
  useCache?: boolean;
};

export type Result<D = undefined, E = NovuError> = Promise<{
  data?: D;
  error?: E;
}>;

type KeylessNovuOptions = {} & { [K in string]?: never }; // empty object,disallows all unknown keys

type CommonNovuOptions = {
  /** @deprecated Use apiUrl instead  */
  backendUrl?: string;
  apiUrl?: string;
  socketUrl?: string;
  /**
   * Custom socket configuration options. These options will be merged with the default socket configuration.
   * Use `socketType` to explicitly select the socket implementation: `'cloud'` for PartySocket or `'self-hosted'` for socket.io.
   * For socket.io-client connections, supports all socket.io-client options (e.g., `path`, `reconnectionDelay`, `timeout`, etc.).
   * For PartySocket connections, options are applied to the WebSocket instance.
   */
  socketOptions?: NovuSocketOptions;
  useCache?: boolean;
  defaultSchedule?: DefaultSchedule;
};

export type StandardNovuOptions = CommonNovuOptions & {
  applicationIdentifier: string;
  /**
   * HMAC-SHA256 of the subscriber id, signed with your environment secret key.
   * @deprecated Sign in with subscriber tokens (`tokenEndpoint` or `getToken`) instead.
   * See https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac
   */
  subscriberHash?: string;
  /**
   * HMAC-SHA256 of the canonicalized `context`, signed with your environment secret key.
   * @deprecated Sign in with subscriber tokens (`tokenEndpoint` or `getToken`) instead; the token signs the context.
   * See https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac
   */
  contextHash?: string;
  context?: Context;
  /** Pass `tokenEndpoint` or `getToken` to sign in with subscriber tokens; then drop `subscriberHash`. */
  tokenEndpoint?: never;
  /** Pass `tokenEndpoint` or `getToken` to sign in with subscriber tokens; then drop `subscriberHash`. */
  getToken?: never;
  /** `initialToken` needs `tokenEndpoint` or `getToken`. */
  initialToken?: never;
} & (
    | {
        // TODO: Backward compatibility support - remove in future versions (see NV-5801)
        /** @deprecated Use subscriber prop instead */
        subscriberId: string;
        subscriber?: never;
      }
    | {
        subscriber: Subscriber | string;
        subscriberId?: never;
      }
  );

type TokenSourceOptions =
  | {
      /**
       * Your backend route that answers `POST` with `{ token }` for the signed-in user, called whenever a new token is
       * needed. Only `token` is read: its own expiry decides when it is renewed.
       *
       * The request sends the browser's cookies (`credentials: 'include'`), so an endpoint on another origin needs
       * CORS that allows credentials. If it needs a header (a CSRF token, a bearer token), use `getToken` instead.
       * Answer 401 or 403 when nobody is signed in: the client signs out and stays signed out until `novu.signIn()`.
       * Any other failure surfaces as a session error, and the client tries again 10 seconds later.
       *
       * The body says what is asked for: `{}` for a login token (`{ "context": { "tenant": "…" } }` when `context` is
       * set; mint the token for it if the user may use it), `{ "topicKey": "…" }` when the user subscribes to a topic.
       * Answer a topic request with a grant minted by `tokens.create({ topic: topicKey })`, or with a non-2xx status to
       * refuse; subscribing then fails with `SubscriptionNotAllowedError` and the user stays signed in. With a grant,
       * Novu ignores `topicName`: the browser never names a topic.
       */
      tokenEndpoint: string;
      /** Pass either `tokenEndpoint` or `getToken`, not both. */
      getToken?: never;
    }
  | {
      /**
       * Returns a subscriber token from your backend whenever one is needed. Use it when your endpoint needs custom
       * headers (CSRF, bearer).
       *
       * Return a newly minted token on every call. A cached token keeps failing with 401 once it expires, and the
       * client asks again every 10 seconds.
       *
       * Return `null` when nobody is signed in: the client signs out until `novu.signIn()`. An error thrown for a login token means the
       * token could not be fetched; it surfaces as a session error and the client tries again 10 seconds later. A call
       * that does not answer within 10 seconds counts as such an error, and its late answer is ignored.
       *
       * It receives `{}` for a login token (`{ context }` when `context` is set; mint the token for it if the user may
       * use it) and `{ topicKey }` when the user subscribes to a topic. Answer a topic request with a grant minted by
       * `tokens.create({ topic: topicKey })`, or return `null` or throw to refuse; subscribing then fails with
       * `SubscriptionNotAllowedError`. With a grant, Novu ignores `topicName`: the browser never names a topic.
       */
      getToken: GetToken;
      /** Pass either `tokenEndpoint` or `getToken`, not both. */
      tokenEndpoint?: never;
    };

/**
 * Signs in with subscriber tokens minted by your backend, renewed before they expire.
 *
 * A token is renewed 60 seconds before it expires, so mint tokens that live well over 2 minutes (`expiresIn`);
 * shorter ones are renewed on almost every request.
 *
 * When getting a token fails (a 5xx, a network error, a thrown error, or no answer within 10 seconds), calls made in
 * the next 10 seconds fail at once with a session error and a console warning. The user and their data stay, and the
 * first call after that tries again.
 *
 * On sign-out, call `novu.signOut()` (`useNovu().signOut()` in React), or drop the `Novu` instance (unmount
 * `NovuProvider` or change its `key`). A token route that answers 401 or 403, or a `getToken` that returns `null`,
 * signs the client out the same way: it drops the user's data, closes the socket and stops renewing in the background.
 * Calls made while signed out fail with a `NovuError` whose `originalError` is a `SignedOutError`, and
 * `session.initialize.resolved` fires with a `SignedOutError`. The client stays signed out until `novu.signIn()`: no
 * call, socket or poll asks the token source meanwhile. When the next user logs in without a reload, call
 * `novu.signIn()`. It asks the token source at once, and the Inbox and hooks show the new user.
 */
export type TokenNovuOptions = CommonNovuOptions &
  TokenSourceOptions & {
    applicationIdentifier: string;
    /**
     * A subscriber token your server rendered with the page: the same kind of token `getToken` returns. It is used
     * once, for the first session, so the Inbox loads without a round trip; later tokens come from `getToken` or
     * `tokenEndpoint`. An expired or rejected one is skipped.
     */
    initialToken?: string;
    /** Not allowed with a token source: the token decides who the user is. Remove `subscriber`. */
    subscriber?: never;
    /** Not allowed with a token source: the token decides who the user is. Remove `subscriberId`. */
    subscriberId?: never;
    /**
     * The context ids to ask the token source for (`{ tenant: 'acme' }`). Your token route checks them and sets any
     * context `data` when it mints the token. The token decides the context: one minted for another context is used,
     * with a warning. To switch context, call `novu.changeContext()` (in React, change this prop).
     */
    context?: ContextIdsInput;
    /** @deprecated Not allowed with a token source: the token replaces HMAC hashes. Remove `subscriberHash`. */
    subscriberHash?: never;
    /** @deprecated Not allowed with a token source: the token replaces HMAC hashes. Remove `contextHash`. */
    contextHash?: never;
  };

export type NovuOptions = KeylessNovuOptions | StandardNovuOptions | TokenNovuOptions;

export type Prettify<T> = { [K in keyof T]: T[K] } & {};
