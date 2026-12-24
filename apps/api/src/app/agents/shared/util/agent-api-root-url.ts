import { env } from '../../../../config/env';

/**
 * The api address chat platforms and other third parties call back to, for webhooks and OAuth callbacks:
 * API_WEBHOOK_URL (usually a tunnel in local development), otherwise API_ROOT_URL.
 */
export function buildAgentApiRootUrl(): string {
  const rootUrl = env.API_WEBHOOK_URL?.trim() || env.API_ROOT_URL?.trim();
  if (!rootUrl) {
    throw new Error('API_WEBHOOK_URL or API_ROOT_URL environment variable is required');
  }

  return rootUrl.replace(/\/+$/, '');
}
