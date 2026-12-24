import { env } from '../../../../config/env';

export function buildAgentApiRootUrl(): string {
  const rootUrl = env.API_WEBHOOK_URL?.trim() || env.API_ROOT_URL?.trim();
  if (!rootUrl) {
    throw new Error('AGENT_API_HOSTNAME or API_ROOT_URL environment variable is required');
  }

  return rootUrl.replace(/\/+$/, '');
}
