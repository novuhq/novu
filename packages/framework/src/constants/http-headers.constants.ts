export enum HttpHeaderKeysEnum {
  NOVU_SIGNATURE = 'novu-signature',
  NOVU_ANONYMOUS = 'novu-anonymous',
  NOVU_FRAMEWORK_SDK = 'novu-framework-sdk',
  NOVU_FRAMEWORK_SERVER = 'novu-framework-server',
  NOVU_FRAMEWORK_VERSION = 'novu-framework-version',
  NOVU_FRAMEWORK_AGENT_EVENTS = 'novu-framework-agent-events',
  /** Sent on `ctx.platformApi` calls: the API Logs transaction id of the webhook that raised the platform event. */
  NOVU_TRANSACTION_ID = 'novu-transaction-id',
  USER_AGENT = 'user-agent',
  ACCEPT = 'accept',
  CONTENT_TYPE = 'content-type',
  CACHE_CONTROL = 'cache-control',
  ACCESS_CONTROL_ALLOW_ORIGIN = 'access-control-allow-origin',
  ACCESS_CONTROL_ALLOW_METHODS = 'access-control-allow-methods',
  ACCESS_CONTROL_ALLOW_HEADERS = 'access-control-allow-headers',
  ACCESS_CONTROL_MAX_AGE = 'access-control-max-age',
  ACCESS_CONTROL_ALLOW_PRIVATE_NETWORK = 'access-control-allow-private-network',
}
