import { type DashboardSubscriberIdentity, IApiKey, IEnvironment, ITagsResponse } from '@novu/shared';
import { del, get, getV2, post, postV2, put } from './api.client';

export interface IDiffSummary {
  added: number;
  modified: number;
  deleted: number;
  unchanged: number;
}

export interface IUserInfo {
  _id: string;
  firstName?: string | null;
  lastName?: string | null;
  externalId?: string;
  email?: string | null;
}

export interface IResourceInfo {
  id: string | null;
  name: string | null;
  updatedBy?: IUserInfo | null;
  updatedAt?: string | null;
}

export interface IResourceDependency {
  resourceType: string;
  resourceId: string;
  resourceName: string;
  isBlocking: boolean;
  reason:
    | 'LAYOUT_REQUIRED_FOR_WORKFLOW'
    | 'LAYOUT_EXISTS_IN_TARGET'
    | 'AGENT_REQUIRED_FOR_WORKFLOW'
    | 'AGENT_EXISTS_IN_TARGET';
}

export interface IResourceDiffResult {
  resourceType: string;
  sourceResource?: IResourceInfo | null;
  targetResource?: IResourceInfo | null;
  // biome-ignore lint/suspicious/noExplicitAny: the change shape is defined by the API sync types and not shared with the dashboard
  changes: any[];
  summary: IDiffSummary;
  dependencies?: IResourceDependency[];
}

export interface IEnvironmentDiffResponse {
  sourceEnvironmentId: string;
  targetEnvironmentId: string;
  resources: IResourceDiffResult[];
  summary: {
    totalEntities: number;
    totalChanges: number;
    hasChanges: boolean;
  };
}

export interface IEnvironmentPublishResponse {
  sourceEnvironmentId?: string;
  targetEnvironmentId?: string;
  results: Array<{
    resourceType: string;
    successful: Array<{
      resourceType: string;
      resourceId: string;
      resourceName: string;
      action: string;
    }>;
    failed: Array<{
      resourceType: string;
      resourceId: string;
      resourceName: string;
      error: string;
    }>;
    skipped: Array<{
      resourceType: string;
      resourceId: string;
      resourceName: string;
      reason: string;
    }>;
    totalProcessed: number;
  }>;
  summary: {
    resources: number;
    successful: number;
    failed: number;
    skipped: number;
  };
}

export type ResourceToPublish = {
  resourceType: 'workflow' | 'layout' | 'localization_group' | 'step' | 'agent';
  resourceId: string;
};

export async function getEnvironments() {
  const { data } = await get<{ data: IEnvironment[] }>('/environments');
  return data;
}

export async function updateEnvironment({
  environment,
  name,
  color,
}: {
  environment: IEnvironment;
  name: string;
  color?: string;
}) {
  return put<{ data: IEnvironment }>(`/environments/${environment._id}`, { body: { name, color } });
}

export async function updateBridgeUrl({ environment, url }: { environment: IEnvironment; url?: string }) {
  return put(`/environments/${environment._id}`, { body: { bridge: { url } } });
}

export type SubscriberTokensSetting = {
  required: boolean;
  requiredAt?: string;
  lockedAt?: string;
};

export async function updateSubscriberTokensSetting({
  environment,
  required,
}: {
  environment: IEnvironment;
  required: boolean;
}): Promise<SubscriberTokensSetting> {
  const { data } = await put<{ data: SubscriberTokensSetting }>(`/environments/${environment._id}/subscriber-tokens`, {
    body: { required },
  });

  return data;
}

export type SubscriberSessionClientStats = {
  client: string;
  token: number;
  withoutToken: number;
  lastSeenWithoutTokenDaysAgo: number | null;
  /** Logins refused because the environment requires signed subscriber tokens and none was sent. */
  refused: number;
  lastRefusedDaysAgo: number | null;
};

export type SubscriberSessionStats = {
  days: number;
  available: boolean;
  lastTokenLoginDaysAgo: number | null;
  clients: SubscriberSessionClientStats[];
};

export async function getSubscriberSessionStats({
  environment,
  days,
  signal,
}: {
  environment: IEnvironment;
  days: number;
  signal?: AbortSignal;
}): Promise<SubscriberSessionStats> {
  const { data } = await get<{ data: SubscriberSessionStats }>(
    `/environments/me/subscriber-session-stats?days=${days}`,
    {
      environment,
      signal,
    }
  );

  return data;
}

export async function getApiKeys({ environment }: { environment: IEnvironment }): Promise<{ data: IApiKey[] }> {
  // TODO: This is a technical debt on the API side.
  // This endpoints should be /environments/:environmentId/api-keys
  return get<{ data: IApiKey[] }>(`/environments/api-keys`, { environment });
}

export type DashboardInboxHashes = {
  subscriberHash: string;
  webChatSubscriberHash: string;
};

export async function getDashboardInboxHashes({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<DashboardInboxHashes> {
  const { data } = await get<{ data: DashboardInboxHashes }>(`/environments/me/dashboard-inbox-hashes`, {
    environment,
    signal,
  });

  return data;
}

export async function createDashboardSubscriberToken({
  environment,
  identity,
  signal,
}: {
  environment: IEnvironment;
  identity: DashboardSubscriberIdentity;
  signal?: AbortSignal;
}): Promise<string> {
  const { data } = await post<{ data: { token: string; expiresAt: string } }>(
    `/environments/me/dashboard-inbox-token`,
    { environment, signal, body: { identity, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }
  );

  return data.token;
}

export async function getTags({ environment }: { environment: IEnvironment }): Promise<ITagsResponse> {
  const { data } = await getV2<{ data: ITagsResponse }>(`/environments/${environment._id}/tags`);
  return data;
}

export async function createEnvironment(payload: { name: string; color: string }): Promise<IEnvironment> {
  const response = await post<{ data: IEnvironment }>('/environments', { body: payload });

  return response.data;
}

export async function deleteEnvironment({ environment }: { environment: IEnvironment }): Promise<void> {
  return del(`/environments/${environment._id}`);
}

export async function regenerateApiKeys({ environment }: { environment: IEnvironment }): Promise<{ data: IApiKey[] }> {
  return post<{ data: IApiKey[] }>(`/environments/api-keys/regenerate`, { environment });
}

export async function createApiKey({ environment }: { environment: IEnvironment }): Promise<{ data: IApiKey[] }> {
  return post<{ data: IApiKey[] }>(`/environments/api-keys`, { environment });
}

export async function deleteApiKey({ environment, hash }: { environment: IEnvironment; hash: string }): Promise<void> {
  return del<void>(`/environments/api-keys/${hash}`, { environment });
}

export async function diffEnvironments({
  sourceEnvironmentId,
  targetEnvironmentId,
}: {
  sourceEnvironmentId: string;
  targetEnvironmentId: string;
}): Promise<IEnvironmentDiffResponse> {
  const { data } = await postV2<{ data: IEnvironmentDiffResponse }>(`/environments/${targetEnvironmentId}/diff`, {
    body: { sourceEnvironmentId },
  });
  return data;
}

export async function publishEnvironments({
  sourceEnvironmentId,
  targetEnvironmentId,
  resources,
}: {
  sourceEnvironmentId: string;
  targetEnvironmentId: string;
  resources?: ResourceToPublish[];
}): Promise<IEnvironmentPublishResponse> {
  const { data } = await postV2<{ data: IEnvironmentPublishResponse }>(`/environments/${targetEnvironmentId}/publish`, {
    body: {
      sourceEnvironmentId,
      dryRun: false,
      ...(resources && { resources }),
    },
  });
  return data;
}
