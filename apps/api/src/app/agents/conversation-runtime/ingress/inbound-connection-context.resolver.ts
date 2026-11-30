import { Injectable } from '@nestjs/common';
import { PinoLogger } from '@novu/application-generic';
import {
  type ChannelConnectionEntity,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  type ContextEntity,
  ContextRepository,
  IntegrationRepository,
} from '@novu/dal';
import type { AgentContextPayload, AgentContextValue } from '@novu/framework';
import {
  ChannelTypeEnum,
  type ContextPayload,
  createContextKey,
  InAppProviderIdEnum,
  isValidContextPayload,
} from '@novu/shared';
import { ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { captureAgentWarning } from '../../shared/errors/capture-agent-sentry';
import { PLATFORM_ENDPOINT_CONFIG } from '../../shared/util/platform-endpoint-config';
import { WORKSPACE_ID_EXTRACTORS } from '../../shared/util/workspace-id';

function toContextValue(context: ContextEntity): AgentContextValue {
  if (context.data && Object.keys(context.data).length > 0) {
    return { id: context.id, data: context.data };
  }

  return context.id;
}

/** A token that signed no context leaves `{}`, which `isValidContextPayload` rejects. */
function isSignedContext(value: unknown): value is ContextPayload {
  return (
    isValidContextPayload(value) ||
    (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0)
  );
}

/** The agent context a token session signed: an entry with data keeps it, like `toContextValue`; any other gives the id. */
function toSignedAgentContext(signedContext: ContextPayload): AgentContextPayload {
  const context: AgentContextPayload = {};

  for (const [type, value] of Object.entries(signedContext)) {
    if (typeof value === 'string') {
      context[type] = value;
    } else if (value) {
      context[type] = value.data && Object.keys(value.data).length > 0 ? { id: value.id, data: value.data } : value.id;
    }
  }

  return context;
}

/**
 * The connect-time context resolved for an inbound turn, plus an optional per-context bridge URL
 * override. When `bridgeUrl` is set, the bridge executor routes this turn's bridge call there
 * instead of the agent's default bridge URL.
 */
export interface ResolvedInboundContext {
  context: AgentContextPayload | null;
  bridgeUrl?: string;
  lookupFailed?: true;
}

const EMPTY_RESOLVED_CONTEXT: ResolvedInboundContext = { context: null };
const FAILED_RESOLVED_CONTEXT: ResolvedInboundContext = { context: null, lookupFailed: true };

/**
 * Resolves the connect-time context bound to an inbound chat so a Novu-hosted multi-tenant agent
 * (e.g. NovuCopilot) can learn which customer tenant a turn belongs to. Three scopes are supported,
 * matching where the connect flow persisted the context:
 *
 *  - **Workspace scope** (Slack, Teams): one Novu-hosted app is installed across many customer
 *    workspaces, so the tenant rides on a per-workspace `ChannelConnection` (owned by Novu's prod
 *    org) keyed by `workspace.id`. Matched by (`integrationIdentifier`, workspace id from payload).
 *    Additionally the *author's* own `SLACK_USER` / `MS_TEAMS_USER` endpoint is resolved and its
 *    verified per-user context takes precedence over the workspace hint on conflict — the connection
 *    is only a tenant/routing fallback for unlinked authors.
 *
 *  - **Session scope** (web chat): a token session's context is the one its token signed (`signedContext`);
 *    any other session's tenant rides on its `contextKeys`.
 *
 *  - **Endpoint scope** (Telegram): there is no workspace — the subscriber links their chat via a
 *    `/start` deep link that binds the tenant to their per-subscriber `ChannelEndpoint`. Matched by
 *    the sender's platform identity (`endpoint.<identityField>` = `platformUserId`).
 *
 * The matched entity's `contextKeys` are rebuilt into the original `ContextPayload` and forwarded to
 * the bridge as `ctx.context`. Platforms with neither scope (WhatsApp, email) short-circuit to
 * `null`.
 *
 * Fails soft to `null`: a missing connection/endpoint or a lookup error must never crash the inbound
 * webhook — it just means the agent has no tenant and can fall back to a connect prompt.
 */
@Injectable()
export class InboundConnectionContextResolver {
  constructor(
    private readonly channelConnectionRepository: ChannelConnectionRepository,
    private readonly channelEndpointRepository: ChannelEndpointRepository,
    private readonly contextRepository: ContextRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * @param rawEvent Raw inbound platform payload — used for workspace-scoped platforms.
   * @param platformUserId The sender's platform identity (e.g. Telegram `chat.id`) — used for
   *   endpoint-scoped platforms.
   * @param storedWorkspaceId The workspace id captured on the conversation — used when the payload
   *   carries none (Slack reaction and delete events).
   */
  async resolve(
    config: ResolvedAgentConfig,
    rawEvent: unknown,
    platformUserId?: string | null,
    storedWorkspaceId?: string
  ): Promise<ResolvedInboundContext> {
    if (config.platform === AgentPlatformEnum.WEB_CHAT) {
      return this.resolveBySessionContextKeys(config, rawEvent);
    }

    const extractWorkspaceId = WORKSPACE_ID_EXTRACTORS[config.platform];

    if (extractWorkspaceId) {
      return this.resolveByWorkspaceAndEndpoint(
        config,
        extractWorkspaceId(rawEvent) ?? storedWorkspaceId ?? null,
        platformUserId ?? null
      );
    }

    return this.resolveByEndpoint(config, platformUserId ?? null);
  }

  /**
   * Web chat has no connection or endpoint. The adapter stamps the session's tenant on every inbound
   * raw payload (messages and actions): its `contextKeys`, and `signedContext`, which is non-null
   * exactly for a session started with a subscriber token.
   *
   *  - Token session: the context is what the customer signed, read from `signedContext` only. The
   *    stored context records are not read for it, because unsigned sessions, triggers and the API
   *    also write them. An id-only entry gives the id without data. The bridge URL still comes from
   *    the records of the signed keys, since only the API key can set it.
   *  - Any other session: session init verified the context hash only when every in-app integration
   *    of the environment enforces HMAC, so the keys and their stored data are trusted only then.
   */
  private async resolveBySessionContextKeys(
    config: ResolvedAgentConfig,
    rawEvent: unknown
  ): Promise<ResolvedInboundContext> {
    const raw = rawEvent as { contextKeys?: unknown; signedContext?: unknown } | null | undefined;
    if (raw?.signedContext !== undefined && raw.signedContext !== null) {
      return isSignedContext(raw.signedContext)
        ? this.resolveSignedSessionContext(config, raw.signedContext)
        : FAILED_RESOLVED_CONTEXT;
    }

    const contextKeys = raw?.contextKeys;
    if (!Array.isArray(contextKeys) || contextKeys.length === 0) {
      return EMPTY_RESOLVED_CONTEXT;
    }

    try {
      if (!(await this.isSessionContextSigned(config))) {
        this.logger.warn(
          { integrationIdentifier: config.integrationIdentifier, environmentId: config.environmentId },
          'Ignoring web chat session context: the in-app integration does not enforce HMAC'
        );

        return EMPTY_RESOLVED_CONTEXT;
      }

      return await this.buildContextFromKeys(
        config,
        contextKeys.filter((key): key is string => typeof key === 'string')
      );
    } catch (err) {
      this.logResolveFailure(err, config, { scope: 'session' });

      return FAILED_RESOLVED_CONTEXT;
    }
  }

  private async resolveSignedSessionContext(
    config: ResolvedAgentConfig,
    signedContext: ContextPayload
  ): Promise<ResolvedInboundContext> {
    const context = toSignedAgentContext(signedContext);
    const keys = Object.entries(context).map(([type, value]) =>
      createContextKey(type, typeof value === 'string' ? value : value.id)
    );
    if (keys.length === 0) {
      return EMPTY_RESOLVED_CONTEXT;
    }

    try {
      const records = await this.contextRepository.findByKeys(config.environmentId, config.organizationId, keys);

      return {
        context,
        bridgeUrl: this.selectBridgeUrlOverride(
          config,
          [...records].sort((a, b) => a.key.localeCompare(b.key))
        ),
      };
    } catch (err) {
      this.logResolveFailure(err, config, { scope: 'session' });

      return { context, lookupFailed: true };
    }
  }

  /** Every active Novu in-app integration of the environment enforces HMAC, so session init verified the context. */
  private async isSessionContextSigned(config: ResolvedAgentConfig): Promise<boolean> {
    const inAppIntegrations = await this.integrationRepository.find(
      {
        _environmentId: config.environmentId,
        _organizationId: config.organizationId,
        channel: ChannelTypeEnum.IN_APP,
        providerId: InAppProviderIdEnum.Novu,
        active: true,
      },
      'credentials'
    );

    return (
      inAppIntegrations.length > 0 && inAppIntegrations.every((integration) => integration.credentials?.hmac === true)
    );
  }

  /**
   * Endpoint-aware resolution for workspace-scoped platforms (Slack, Teams). The
   * acting identity and its per-user context come from the *author's* own
   * `SLACK_USER` / `MS_TEAMS_USER` endpoint (written with a verified context at
   * link time). The per-workspace `ChannelConnection` is demoted to a
   * tenant/routing hint and only fills keys the endpoint didn't provide, so an
   * unlinked author (no endpoint) still resolves the workspace tenant hint while
   * a linked author's verified per-user context always wins on conflict.
   */
  private async resolveByWorkspaceAndEndpoint(
    config: ResolvedAgentConfig,
    workspaceId: string | null,
    platformUserId: string | null
  ): Promise<ResolvedInboundContext> {
    // Resolve the workspace connection first so the per-user endpoint lookup can be scoped to it.
    const { connection, lookupFailed: connectionLookupFailed } = await this.findWorkspaceConnection(
      config,
      workspaceId
    );

    const [workspaceResult, endpointResult] = await Promise.all([
      this.buildWorkspaceContext(config, connection, workspaceId),
      // Scope the per-user endpoint to the resolved workspace connection. Without it, a platform
      // user (e.g. a Slack `userId`) linked in another customer org — which shares Novu's hosted
      // env/integration — could match here and override the current workspace's tenant.
      platformUserId && connection
        ? this.resolveByEndpoint(config, platformUserId, connection.identifier)
        : Promise.resolve(EMPTY_RESOLVED_CONTEXT),
    ]);
    const lookupFailed = connectionLookupFailed || workspaceResult.lookupFailed || endpointResult.lookupFailed;

    if (!workspaceResult.context && !endpointResult.context) {
      return lookupFailed ? FAILED_RESOLVED_CONTEXT : EMPTY_RESOLVED_CONTEXT;
    }

    return {
      context: { ...(workspaceResult.context ?? {}), ...(endpointResult.context ?? {}) },
      // The verified per-user endpoint context takes precedence over the workspace hint, so its
      // bridge URL override wins on conflict; the workspace override is the fallback.
      bridgeUrl: endpointResult.bridgeUrl ?? workspaceResult.bridgeUrl,
      ...(lookupFailed && { lookupFailed }),
    };
  }

  private async findWorkspaceConnection(
    config: ResolvedAgentConfig,
    workspaceId: string | null
  ): Promise<{ connection: ChannelConnectionEntity | null; lookupFailed?: true }> {
    if (!workspaceId) {
      return { connection: null };
    }

    try {
      const connection = await this.channelConnectionRepository.findOne({
        _environmentId: config.environmentId,
        _organizationId: config.organizationId,
        integrationIdentifier: config.integrationIdentifier,
        'workspace.id': workspaceId,
      });

      return { connection };
    } catch (err) {
      this.logResolveFailure(err, config, { scope: 'workspace', workspaceId });

      return { connection: null, lookupFailed: true as const };
    }
  }

  private async buildWorkspaceContext(
    config: ResolvedAgentConfig,
    connection: ChannelConnectionEntity | null,
    workspaceId: string | null
  ): Promise<ResolvedInboundContext> {
    if (!connection) {
      return EMPTY_RESOLVED_CONTEXT;
    }

    try {
      return await this.buildContextFromKeys(config, connection.contextKeys);
    } catch (err) {
      this.logResolveFailure(err, config, { scope: 'workspace', workspaceId });

      return FAILED_RESOLVED_CONTEXT;
    }
  }

  /**
   * Endpoint-scoped resolution for single-tenant platforms (Telegram): the tenant is bound to the
   * subscriber's `ChannelEndpoint` at link time, so we look it up by the sender's platform identity.
   * Only platforms with a {@link PLATFORM_ENDPOINT_CONFIG} entry are eligible; others return `null`.
   */
  private async resolveByEndpoint(
    config: ResolvedAgentConfig,
    platformUserId: string | null,
    connectionIdentifier?: string
  ): Promise<ResolvedInboundContext> {
    const endpointConfig = PLATFORM_ENDPOINT_CONFIG[config.platform];

    if (!endpointConfig || !platformUserId) {
      return EMPTY_RESOLVED_CONTEXT;
    }

    try {
      const endpoint = await this.channelEndpointRepository.findByPlatformIdentity({
        _environmentId: config.environmentId,
        _organizationId: config.organizationId,
        integrationIdentifier: config.integrationIdentifier,
        type: endpointConfig.endpointType,
        endpointField: endpointConfig.identityField,
        endpointValue: platformUserId,
        connectionIdentifier,
      });

      return await this.buildContextFromKeys(config, endpoint?.contextKeys);
    } catch (err) {
      this.logResolveFailure(err, config, { scope: 'endpoint', platformUserId });

      return FAILED_RESOLVED_CONTEXT;
    }
  }

  private async buildContextFromKeys(
    config: ResolvedAgentConfig,
    contextKeys: string[] | undefined
  ): Promise<ResolvedInboundContext> {
    if (!contextKeys?.length) {
      return EMPTY_RESOLVED_CONTEXT;
    }

    const contexts = await this.contextRepository.findByKeys(config.environmentId, config.organizationId, contextKeys);

    if (!contexts.length) {
      return EMPTY_RESOLVED_CONTEXT;
    }

    // Deterministic order so bridge URL selection and conflict logging are stable across turns.
    const sorted = [...contexts].sort((a, b) => a.key.localeCompare(b.key));

    const payload: AgentContextPayload = {};

    for (const context of sorted) {
      payload[context.type] = toContextValue(context);
    }

    return {
      context: payload,
      bridgeUrl: this.selectBridgeUrlOverride(config, sorted),
    };
  }

  /**
   * Any resolved context may carry a `bridgeUrl` override. When several within the same scope set
   * one, pick the first by sorted key (stable) and warn on divergent values so misconfiguration is
   * diagnosable.
   */
  private selectBridgeUrlOverride(config: ResolvedAgentConfig, sortedContexts: ContextEntity[]): string | undefined {
    const withBridgeUrl = sortedContexts.filter((context) => !!context.bridgeUrl);

    if (!withBridgeUrl.length) {
      return undefined;
    }

    const selected = withBridgeUrl[0];
    const distinct = new Set(withBridgeUrl.map((context) => context.bridgeUrl));

    if (distinct.size > 1) {
      this.logger.warn(
        {
          platform: config.platform,
          integrationIdentifier: config.integrationIdentifier,
          selectedContextKey: selected.key,
          conflictingContextKeys: withBridgeUrl.map((context) => context.key),
        },
        'Multiple resolved contexts define different bridge URLs; using the first by sorted key'
      );
      captureAgentWarning(new Error('Conflicting context bridge URL overrides'), {
        component: 'inbound-connection-context-resolver',
        operation: 'select-bridge-url-override',
        platform: config.platform,
        integrationIdentifier: config.integrationIdentifier,
      });
    }

    return selected.bridgeUrl;
  }

  private logResolveFailure(err: unknown, config: ResolvedAgentConfig, extra: Record<string, unknown>): void {
    this.logger.warn(
      { err, platform: config.platform, integrationIdentifier: config.integrationIdentifier, ...extra },
      'Failed to resolve inbound connection context; continuing without a tenant'
    );
    captureAgentWarning(err, {
      component: 'inbound-connection-context-resolver',
      operation: 'resolve-context',
      platform: config.platform,
      integrationIdentifier: config.integrationIdentifier,
    });
  }
}
