import type {
  IAuditActorSummary,
  IAuditEvent,
  IAuditEventsPage,
  IAuditResourceSummary,
  IEnvironment,
} from '@novu/shared';
import { getV2, postV2 } from './api.client';

/** What the audit log can be narrowed to; every list matches any of its values. */
export type AuditEventsQuery = {
  limit: number;
  cursor?: string;
  environmentIds?: string[];
  /** Also organization-wide events; alone, only those. */
  organizationWide?: boolean;
  actions?: string[];
  sources?: string[];
  actorIds?: string[];
  actorTypes?: string[];
  resourceId?: string;
  ip?: string;
  occurredGte?: string;
  occurredLte?: string;
};

export type AuditActorsQuery = Pick<
  AuditEventsQuery,
  'environmentIds' | 'organizationWide' | 'occurredGte' | 'occurredLte'
>;

export type AuditWebhookPortalToken = { url: string; token: string; appId: string };

/** Lists repeat their key (`actions=a&actions=b`), the way the API reads them. */
export function toAuditLogSearchParams(query: Partial<AuditEventsQuery>): URLSearchParams {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        params.append(key, item);
      }
    } else if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  }

  return params;
}

/**
 * The organization's audit log. It is organization-wide, so the environment only signs the request; the events come
 * from every environment unless `environmentIds` says otherwise.
 */
export function getAuditEvents(
  environment: IEnvironment,
  query: AuditEventsQuery,
  signal?: AbortSignal
): Promise<IAuditEventsPage> {
  return getV2<IAuditEventsPage>(`/audit-logs?${toAuditLogSearchParams(query)}`, { environment, signal });
}

export async function getAuditEvent(
  environment: IEnvironment,
  eventId: string,
  signal?: AbortSignal
): Promise<IAuditEvent> {
  const { data } = await getV2<{ data: IAuditEvent }>(`/audit-logs/${encodeURIComponent(eventId)}`, {
    environment,
    signal,
  });

  return data;
}

export async function getAuditActors(
  environment: IEnvironment,
  query: AuditActorsQuery,
  signal?: AbortSignal
): Promise<IAuditActorSummary[]> {
  const { data } = await getV2<{ data: IAuditActorSummary[] }>(`/audit-logs/actors?${toAuditLogSearchParams(query)}`, {
    environment,
    signal,
  });

  return data;
}

/** Where a resource's changes were made, when it last changed and whether it's gone, for the resource card. */
export async function getAuditResourceSummary(
  environment: IEnvironment,
  resourceId: string,
  signal?: AbortSignal
): Promise<IAuditResourceSummary> {
  const { data } = await getV2<{ data: IAuditResourceSummary }>(
    `/audit-logs/resources/${encodeURIComponent(resourceId)}`,
    { environment, signal }
  );

  return data;
}

/** Creates the organization's audit webhook application in Svix, or finds the one it has. */
export async function setUpAuditWebhooks(environment: IEnvironment): Promise<{ appId: string }> {
  const { data } = await postV2<{ data: { appId: string } }>('/audit-logs/webhooks', { environment, body: {} });

  return data;
}

/** A token for Svix's App Portal; the API answers 404 until audit webhooks are set up. */
export async function getAuditWebhookPortalToken(environment: IEnvironment): Promise<AuditWebhookPortalToken> {
  const { data } = await getV2<{ data: AuditWebhookPortalToken }>('/audit-logs/webhooks/portal-token', {
    environment,
  });

  return data;
}
