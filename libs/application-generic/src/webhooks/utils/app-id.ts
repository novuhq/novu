import { EnvironmentId, OrganizationId } from '@novu/shared';

/**
 * Generates a standardized app ID format for webhook applications
 * Format: o-${organizationId}-e-${environmentId}
 */
export function generateWebhookAppId(organizationId: OrganizationId, environmentId: EnvironmentId): string {
  return `o-${organizationId}-e-${environmentId}`;
}

/**
 * The Svix feature flag the environment webhook event types carry, so an environment's webhook portal, which is
 * opened with it, offers them, while the organization's audit webhook portal, opened without it, doesn't.
 */
export const ENVIRONMENT_WEBHOOKS_SVIX_FEATURE_FLAG = 'environment-webhooks';
