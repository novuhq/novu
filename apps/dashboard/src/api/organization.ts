import type {
  CopilotSwitches,
  DataPrivacySettings,
  IEnvironment,
  IOrganizationDataPrivacyUpdatedBy,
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

/** The organization's Data privacy settings, who saved them last and when, and whether RBAC is on, which they need. */
export type DataPrivacySettingsResponse = DataPrivacySettings & {
  updatedBy?: IOrganizationDataPrivacyUpdatedBy;
  /** ISO date. */
  updatedAt?: string;
  isRbacEnabled: boolean;
};

/** What a save changes. The API merges it onto the saved settings. */
export type DataPrivacySettingsChanges = {
  hide?: Partial<DataPrivacySettings['hide']>;
  filter?: Partial<DataPrivacySettings['filter']>;
  sensitiveFields?: string[];
};

/** Owners and admins only: the API refuses other members, and organizations without Data privacy. */
export async function getDataPrivacySettings({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<{ data: DataPrivacySettingsResponse }> {
  return get('/organizations/settings/data-privacy', { environment, signal });
}

export async function updateDataPrivacySettings({
  data,
  environment,
}: {
  data: DataPrivacySettingsChanges;
  environment: IEnvironment;
}): Promise<{ data: DataPrivacySettingsResponse }> {
  return patch('/organizations/settings/data-privacy', { environment, body: data });
}

/** The words matched against field names, for any member. Empty while no setting uses them. */
export async function getSensitiveFields({
  environment,
  signal,
}: {
  environment: IEnvironment;
  signal?: AbortSignal;
}): Promise<{ data: { words: string[] } }> {
  return get('/organizations/settings/sensitive-fields', { environment, signal });
}

// Writes onboarding metadata (e.g. productUseCases) onto the external (Clerk) organization
// and the internal Mongo organization. Org context is resolved server-side from the session.
export async function updateExternalOrganization(data: UpdateExternalOrganizationDto): Promise<void> {
  await post('/clerk/organization', { body: data });
}
