import { AgentPlatformEnum } from '../../../shared/enums/agent-platform.enum';

export interface PlatformApiTarget {
  environmentId: string;
  organizationId: string;
  integrationIdentifier: string;
  workspaceId?: string;
}

export type PlatformTokenResolver = (target: PlatformApiTarget) => Promise<string | undefined>;

/** How the proxy reaches one platform's API: a fixed root, a blocklist, and how credentials are attached. */
export interface PlatformApiStrategy {
  /** The API root every proxied path is resolved against; the customer never chooses the host. */
  baseUrl(): string;
  /**
   * The only paths the platform accepts, with the part appended to `baseUrl` as the first capture group. Anything
   * else is refused before a request is built, so a caller can never steer the request to another resource.
   */
  pathPattern: RegExp;
  /** Why the call is refused, or `null`. Blocks calls that would break Novu's own setup or the install. */
  blockedReason(method: string, path: string): string | null;
  /** Headers that authenticate the call. `undefined` when the integration has no usable credentials. */
  authorize(
    target: PlatformApiTarget,
    resolveToken: PlatformTokenResolver
  ): Promise<Record<string, string> | undefined>;
}

const SLACK_BLOCKED_METHODS = ['apps.uninstall', 'auth.revoke'];
const SLACK_BLOCKED_PREFIXES = ['oauth.', 'admin.', 'apps.manifest.', 'apps.connections.', 'openid.'];

export function isBlockedSlackMethod(slackMethod: string): boolean {
  const normalized = slackMethod.toLowerCase();

  return (
    SLACK_BLOCKED_METHODS.includes(normalized) || SLACK_BLOCKED_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}

const slackStrategy: PlatformApiStrategy = {
  // Same API root as the Chat SDK adapter: a Slack emulator in tests, a proxy in the Novu Box, or GovSlack.
  baseUrl: () => process.env.SLACK_API_URL || 'https://slack.com/api/',
  // One Web API method name: `/chat.unfurl`, `/conversations.info`.
  pathPattern: /^\/([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+)$/,
  blockedReason(_method, path) {
    const slackMethod = path.replace(/^\/+/, '').split(/[/?#]/)[0] ?? '';

    return isBlockedSlackMethod(slackMethod) ? `Slack method "${slackMethod}" cannot be called through Novu.` : null;
  },
  async authorize(target, resolveToken) {
    const token = await resolveToken(target);

    return token ? { Authorization: `Bearer ${token}` } : undefined;
  },
};

const STRATEGIES: Partial<Record<AgentPlatformEnum, PlatformApiStrategy>> = {
  [AgentPlatformEnum.SLACK]: slackStrategy,
};

export function platformApiStrategyFor(platform: string): PlatformApiStrategy | undefined {
  return STRATEGIES[platform as AgentPlatformEnum];
}

/**
 * Builds the request URL from the platform's API root and a path the strategy allows. `null` when the path does not
 * match the strategy's pattern, so the credentials only ever go to the platform's own API.
 */
export function resolvePlatformApiUrl(
  strategy: Pick<PlatformApiStrategy, 'baseUrl' | 'pathPattern'>,
  path: string,
  query?: Record<string, string>
): URL | null {
  const match = strategy.pathPattern.exec(path);
  const resource = match?.[1];
  if (!resource) {
    return null;
  }

  const base = new URL(strategy.baseUrl().endsWith('/') ? strategy.baseUrl() : `${strategy.baseUrl()}/`);
  const url = new URL(`${base.origin}${base.pathname}${resource}`);

  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }

  return url;
}
