export const NOVU_CLOUD_SERVERS = ['https://api.novu.co', 'https://eu.api.novu.co'] as const;

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Self-hosted instances list their own API_ROOT_URL first (Swagger UI selects the first server by default)
 * so "Try it out" targets the instance serving the page. Novu Cloud and SDK spec generation keep the defaults.
 */
// biome-ignore lint/plugin: tests pass their own environment
export function getSwaggerServerUrls(env: Record<string, string | undefined> = process.env): string[] {
  const isSelfHosted = env.IS_SELF_HOSTED === 'true';
  const isSdkSpecGeneration = env.LOCAL_SWAGGER_GENERATION === 'true';
  const apiRootUrl = env.API_ROOT_URL ? normalizeUrl(env.API_ROOT_URL) : '';

  if (!isSelfHosted || isSdkSpecGeneration || !apiRootUrl) {
    return [...NOVU_CLOUD_SERVERS];
  }

  return [apiRootUrl, ...NOVU_CLOUD_SERVERS.filter((server) => server !== apiRootUrl)];
}
