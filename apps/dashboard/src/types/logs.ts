export const RequestLogSource = {
  HTTP: 'http',
  INBOUND_EMAIL: 'inbound_email',
  AGENT_WEBHOOK: 'agent_webhook',
} as const;

export type RequestLogSourceType = (typeof RequestLogSource)[keyof typeof RequestLogSource];

export type RequestLog = {
  id: string;
  createdAt: string;
  url: string;
  urlPattern: string;
  method: string;
  statusCode: number;
  path: string;
  hostname: string;
  transactionId: string | null;
  ip: string;
  userAgent: string;
  requestBody: string;
  responseBody: string;
  userId: string;
  organizationId: string;
  environmentId: string;
  authType: string;
  durationMs: number;
  source: RequestLogSourceType;
  /** The last 4 characters of the secret key that made the request; null without one, such as inbound email. */
  apiKeyLast4: string | null;
};

export type ApiTrace = {
  id: string;
  createdAt: string;
  eventType: string;
  title: string;
  message?: string | null;
  rawData?: string | null;
  status: 'success' | 'error' | 'warning' | 'pending';
  entityType: string;
  entityId: string;
  organizationId: string;
  environmentId: string;
  userId?: string | null;
  externalSubscriberId?: string | null;
  subscriberId?: string | null;
};

export type RequestTraces = {
  request: RequestLog;
  traces: ApiTrace[];
};
