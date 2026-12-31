import type {
  CopilotSwitches,
  DataPrivacySettings,
  IBrandEnrichment,
  IEnvironment,
  UpdateExternalOrganizationDto,
} from '@novu/shared';
import { get, patch, post } from './api.client';

export type GetOrganizationSettingsDto = {
  removeNovuBranding: boolean;
  defaultLocale: string;
  targetLocales: string[];
};

export type UpdateOrganizationSettingsDto = {
  removeNovuBranding?: boolean;
  defaultLocale?: string;
  targetLocales?: string[];
};

export async function getOrganizationSettings({
  environment,
}: {
  environment: IEnvironment;
}): Promise<{ data: GetOrganizationSettingsDto }> {
  return get('/organizations/settings', { environment });
}

/** The brand the API looked up from the organization's domain. Absent when it was never looked up. */
export async function getOrganizationBrandEnrichment({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<IBrandEnrichment | undefined> {
  const { data } = await get<{ data: { brandEnrichment?: IBrandEnrichment } }>('/organizations/me', {
    environment,
    signal,
  });

  return data.brandEnrichment;
}

export async function updateOrganizationSettings({
  data,
  environment,
}: {
  data: UpdateOrganizationSettingsDto;
  environment: IEnvironment;
}): Promise<{ data: GetOrganizationSettingsDto }> {
  return patch('/organizations/settings', { environment, body: data });
}

/** The organization's Copilot switches, plus who turned Copilot on and when while the dashboard switch is on. */
export type CopilotSettings = CopilotSwitches & {
  enabledBy?: { name: string };
  /** ISO date. */
  enabledAt?: string;
};

/** The switches a save changes. The API records who turned the dashboard switch on. */
export type CopilotSettingsChanges = Partial<CopilotSwitches>;

export async function getCopilotSettings({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<{ data: CopilotSettings }> {
  return get('/organizations/settings/copilot', { environment, signal });
}

export async function updateCopilotSettings({
  data,
  environment,
}: {
  data: CopilotSettingsChanges;
  environment: IEnvironment;
}): Promise<{ data: CopilotSettings }> {
  return patch('/organizations/settings/copilot', { environment, body: data });
}

/** How many members can turn Copilot on: the organization's owners and admins. Any member may ask. */
export async function getCopilotAdminCount({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<{ data: { count: number } }> {
  return get('/organizations/settings/copilot/admins', { environment, signal });
}

/** Whether the signed-in member chatted with the previous Copilot, the workflow editor's, in this organization. */
export async function getCopilotPreviousUse({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<{ data: { hasUsedPreviousCopilot: boolean } }> {
  return get('/organizations/settings/copilot/previous-use', { environment, signal });
}

/** What a save changes. The API merges it onto the saved settings. */
export type DataPrivacySettingsChanges = {
  hide?: Partial<DataPrivacySettings['hide']>;
  filter?: Partial<DataPrivacySettings['filter']>;
  sensitiveFields?: string[];
};

/** For every member. The API refuses organizations where Data privacy isn't usable, RBAC off included. */
export async function getDataPrivacySettings({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<{ data: DataPrivacySettings }> {
  return get('/organizations/settings/data-privacy', { environment, signal });
}

/** Owners and Admins only. */
export async function updateDataPrivacySettings({
  data,
  environment,
}: {
  data: DataPrivacySettingsChanges;
  environment: IEnvironment;
}): Promise<{ data: DataPrivacySettings }> {
  return patch('/organizations/settings/data-privacy', { environment, body: data });
}

// Writes onboarding metadata (e.g. productUseCases) onto the external (Clerk) organization
// and the internal Mongo organization. Org context is resolved server-side from the session.
export async function updateExternalOrganization(data: UpdateExternalOrganizationDto): Promise<void> {
  await post('/clerk/organization', { body: data });
}
