import type { CopilotSwitches, IEnvironment, UpdateExternalOrganizationDto } from '@novu/shared';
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

// Writes onboarding metadata (e.g. productUseCases) onto the external (Clerk) organization
// and the internal Mongo organization. Org context is resolved server-side from the session.
export async function updateExternalOrganization(data: UpdateExternalOrganizationDto): Promise<void> {
  await post('/clerk/organization', { body: data });
}
