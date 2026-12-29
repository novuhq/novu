import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  decryptChannelConnectionAuth,
  decryptCredentials,
  PinoLogger,
  RotatingConnectionTokenService,
} from '@novu/application-generic';
import {
  type AgentInboxReach,
  AgentIntegrationEntity,
  AgentIntegrationRepository,
  AgentRepository,
  ChannelConnectionEntity,
  ChannelConnectionRepository,
  CommunityOrganizationRepository,
  ICredentialsEntity,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import {
  type AgentAccessRule,
  type AgentAnalyticsSource,
  AgentReplyPolicyEnum,
  AgentSubscriberAccessEnum,
  isAgentInboxProvider,
} from '@novu/shared';
import axios from 'axios';
import type { WellKnownEmoji } from 'chat';
import { isKeylessOrganization } from '../../keyless/keyless-organization.helpers';
import { relayAcknowledgesMessages } from '../human-relay/relay-acknowledges-messages';
import { AgentPlatformEnum } from '../shared/enums/agent-platform.enum';
import { AgentInactiveException } from '../shared/errors/agent-inactive.exception';
import { AgentIntegrationDisconnectedException } from '../shared/errors/agent-integration-disconnected.exception';
import { esmImport } from '../shared/util/esm-import';
import { resolveAgentPlatform } from '../shared/util/provider-to-platform';
import { NEWEST_WORKSPACE_CONNECTION_FIRST } from '../shared/util/workspace-id';

let cachedEmojiNames: Set<string> | null = null;

async function loadEmojiNames(): Promise<Set<string>> {
  if (cachedEmojiNames) return cachedEmojiNames;

  const { DEFAULT_EMOJI_MAP } = await esmImport('chat');
  cachedEmojiNames = new Set<string>(Object.keys(DEFAULT_EMOJI_MAP));

  return cachedEmojiNames;
}

/**
 * Where the call into `AgentConfigResolver.resolve` is coming from.
 *
 * - `'webhook_verification'` — platform is performing a verification
 *   handshake (e.g. WhatsApp/Meta GET challenge). No real event yet.
 * - `'webhook_message'` — platform is delivering a real inbound webhook
 *   message. Used to mark the agent–integration link as connected.
 *
 * Outbound flows (replies, DMs, reactions) call `resolve` without a source.
 */
export type AgentConfigResolveSource = 'webhook_verification' | 'webhook_message';

export interface ResolvedAgentConfig {
  platform: AgentPlatformEnum;
  credentials: ICredentialsEntity;
  connectionAccessToken?: string;
  environmentId: string;
  organizationId: string;
  isKeyless: boolean;
  /**
   * The Human relay is delivery infrastructure. Inbound turns skip Novu plan
   * limits so a signed-up Human user never sees an upgrade card.
   */
  isHumanRelay: boolean;
  /** Who can write to a Human relay: anyone, or only its contacts. Set for Human relays only. */
  inboxReach?: AgentInboxReach;
  isManaged: boolean;
  agentId: string;
  agentIdentifier: string;
  /** Human-readable display name; used in email-action confirmation UI. */
  agentName: string;
  integrationIdentifier: string;
  integrationId: string;
  /**
   * Provider id of the resolved integration (e.g. `slack`, `msteams`). Identifies
   * the channel type for active-channel plan-limit enforcement, where multiple
   * integrations of the same provider count as a single channel.
   */
  providerId: string;
  /**
   * Whether the organization removed Novu branding (Pro and above). Drives the
   * "Powered by Novu" watermark applied by the outbound gateway on every
   * delivery path.
   */
  removeNovuBranding: boolean;
  /**
   * Whether a message gets a signal as it arrives: typing, or an `eyes` reaction where the platform has no typing.
   * On unless the agent turned it off. A Human relay is the other way around: off until its operator turns it on,
   * and off while it is paused, when it sends nothing at all.
   */
  acknowledgeOnReceived: boolean;
  reactionOnResolved: WellKnownEmoji | null;
  /**
   * Whether unknown senders are auto-provisioned as subscribers (`open`),
   * gated (`restricted`), or admitted only when `accessRule` matches (`rule`).
   * Resolved from persisted `agent.behavior.subscriberAccess`.
   * Legacy rows missing the field (pre-migration self-hosted) fall back to `open`
   * so inbound webhooks keep working until the backfill migration runs.
   */
  subscriberAccess: AgentSubscriberAccessEnum;
  accessRule?: AgentAccessRule;
  replyPolicy: AgentReplyPolicyEnum;
  /** `agent.behavior.welcomeMessage`: undefined means the default text, null means off. */
  welcomeMessage?: string | null;
  bridgeUrl?: string;
  devBridgeUrl?: string;
  devBridgeActive?: boolean;
  /** Where the agent was created from; drives CLI vs dashboard no-bridge replies. */
  creationSource?: AgentAnalyticsSource;
  /** Platform event types forwarded to the bridge as `onPlatformEvent` (`AgentIntegration.platformEvents.forward`). */
  platformEventsForward?: string[];
  /**
   * Set when an inbound webhook targets a never-linked integration that no other agent holds.
   * Nothing is written during resolve: the caller saves the link with `persistPendingAgentIntegrationLink`
   * only after the platform signature has been verified, so an unsigned request cannot create it.
   */
  pendingAgentIntegrationLink?: boolean;
}

const DEFAULT_REACTION_ON_RESOLVED: WellKnownEmoji = 'check';

/**
 * Extract log-safe fields from an error thrown by an axios request. Raw axios errors carry the full
 * request `config` — including the `Authorization: Bearer <token>` header — plus `request`/`response`
 * objects, so they must never be logged directly. Returns only the HTTP status, the Slack error code
 * (when present) and a short message string.
 */
function toLogSafeError(err: unknown): { status?: number; slackError?: string; message: string } {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: string } | undefined;

    return { status: err.response?.status, slackError: data?.error, message: err.message };
  }

  return { message: err instanceof Error ? err.message : String(err) };
}

function isDuplicateKeyError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && (err as { code: unknown }).code === 11000);
}

async function resolveReaction(
  value: string | null | undefined,
  defaultEmoji: WellKnownEmoji,
  log: PinoLogger
): Promise<WellKnownEmoji | null> {
  if (value === null) return null;
  if (value === undefined) return defaultEmoji;

  const known = await loadEmojiNames();
  if (!known.has(value)) {
    log.warn(`Unknown emoji "${value}" in agent config, falling back to default "${defaultEmoji}"`);

    return defaultEmoji;
  }

  return value as WellKnownEmoji;
}

const WEBHOOK_SECRET_REJECTIONS: Partial<Record<AgentPlatformEnum, string>> = {
  [AgentPlatformEnum.TELEGRAM]:
    'Telegram inbound webhook rejected: secret_token not yet configured for this integration',
  [AgentPlatformEnum.SENDBLUE]:
    'Sendblue inbound webhook rejected: webhook secret not yet configured for this integration',
  [AgentPlatformEnum.PHOTON_IMESSAGE]:
    'Photon inbound webhook rejected: webhook signing secret not yet configured for this integration',
};

@Injectable()
export class AgentConfigResolver {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly channelConnectionRepository: ChannelConnectionRepository,
    private readonly organizationRepository: CommunityOrganizationRepository,
    private readonly rotatingConnectionTokenService: RotatingConnectionTokenService,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Defense in depth: reject inbound webhooks for platforms whose Configure step has not yet
   * provisioned `credentials.token` (Telegram secret_token, Sendblue sb-signing-secret, Photon
   * Spectrum v0 signing secret). Without it the adapter has nothing to verify inbound deliveries
   * against (Telegram's handleWebhook is even fail-open). Throwing NotFoundException keeps this
   * public endpoint indistinguishable from "unknown agent / unknown integration" so callers
   * cannot fingerprint which integrations are mid-setup.
   */
  private rejectUnconfiguredWebhookSecret(
    platform: AgentPlatformEnum,
    credentials: ICredentialsEntity,
    agentId: string,
    integrationIdentifier: string
  ): void {
    const rejection = WEBHOOK_SECRET_REJECTIONS[platform];

    if (!rejection || credentials.token) {
      return;
    }

    this.logger.warn({ agentId, integrationIdentifier }, rejection);
    throw new NotFoundException();
  }

  private async resolveConnectionAccessToken(
    platform: AgentPlatformEnum,
    credentials: ICredentialsEntity,
    environmentId: string,
    organizationId: string,
    integrationIdentifier: string,
    source: AgentConfigResolveSource | undefined,
    allowMissingSlackBotToken: boolean
  ): Promise<string | undefined> {
    if (platform !== AgentPlatformEnum.SLACK) {
      const connection = await this.channelConnectionRepository.findOne({
        _environmentId: environmentId,
        _organizationId: organizationId,
        integrationIdentifier,
      });

      return connection ? decryptChannelConnectionAuth(connection.auth)?.accessToken : undefined;
    }

    const botToken = await this.findStoredSlackBotToken(environmentId, organizationId, integrationIdentifier);

    if (source === 'webhook_message') {
      if (!credentials.signingSecret) {
        throw new UnprocessableEntityException(
          'Slack signing secret is missing. Complete Slack app setup (quick setup or paste credentials) for this integration.'
        );
      }

      if (!botToken && !allowMissingSlackBotToken) {
        throw new UnprocessableEntityException(
          'Slack workspace is not installed. Open the agent Slack setup guide and click Install to connect your workspace via OAuth.'
        );
      }
    }

    return botToken;
  }

  /**
   * The stored token of an installed workspace, not refreshed. `resolve` only needs to know that a workspace is
   * installed, and keys the adapter on it; each event and send refreshes the token of its own workspace. A refresh here
   * would hit any connection of the integration, so one with a revoked refresh token would fail every webhook.
   */
  private async findStoredSlackBotToken(
    environmentId: string,
    organizationId: string,
    integrationIdentifier: string
  ): Promise<string | undefined> {
    const connection = await this.findSlackConnectionWithToken(environmentId, organizationId, integrationIdentifier);

    return connection ? decryptChannelConnectionAuth(connection.auth)?.accessToken : undefined;
  }

  async resolve(
    agentId: string,
    integrationIdentifier: string,
    options: {
      source?: AgentConfigResolveSource;
      /** Resolve a Slack integration with no installed workspace yet, for events that handle that themselves. */
      allowMissingSlackBotToken?: boolean;
    } = {}
  ): Promise<ResolvedAgentConfig> {
    const agent = await this.agentRepository.findByIdForWebhook(agentId);
    if (!agent) {
      throw new NotFoundException(`Agent ${agentId} not found`);
    }

    if (agent.active === false) {
      throw new AgentInactiveException(agentId);
    }

    const { _environmentId: environmentId, _organizationId: organizationId } = agent;

    const integration = await this.integrationRepository.findOne({
      _environmentId: environmentId,
      _organizationId: organizationId,
      identifier: integrationIdentifier,
    });
    if (!integration) {
      throw new NotFoundException(`Integration ${integrationIdentifier} not found for agent ${agentId}`);
    }

    // The NovuAgent integration's `active` flag is the per-agent email kill switch
    // ("Enable email inbox" toggle in the dashboard). When false the email channel
    // for this agent is disabled - reject resolve here so both inbound webhook and
    // outbound chat paths fail fast with a clear error.
    if (isAgentInboxProvider(integration.providerId) && integration.active === false) {
      throw new UnprocessableEntityException(`Email channel is disabled for agent ${agentId}`);
    }

    // Before any link handling, so an integration that is not an agent channel never gets a link.
    const platform = resolveAgentPlatform(integration.providerId);
    if (!platform) {
      throw new UnprocessableEntityException(
        `Provider ${integration.providerId} is not supported as an agent platform`
      );
    }

    const agentIntegration = await this.agentIntegrationRepository.findOne(
      {
        _environmentId: environmentId,
        _organizationId: organizationId,
        _agentId: agentId,
        _integrationId: integration._id,
      },
      '*'
    );
    if (!agentIntegration) {
      await this.assertMissingLinkCanHeal({
        agentId,
        integration,
        integrationIdentifier,
        environmentId,
        organizationId,
        source: options.source,
      });
    }

    const credentials = decryptCredentials(integration.credentials);

    this.rejectUnconfiguredWebhookSecret(platform, credentials, agentId, integrationIdentifier);

    const connectionAccessToken = await this.resolveConnectionAccessToken(
      platform,
      credentials,
      environmentId,
      organizationId,
      integrationIdentifier,
      options.source,
      options.allowMissingSlackBotToken === true
    );

    // NOTE: `connectedAt` is intentionally NOT written here. Marking the link
    // connected on any inbound webhook POST is too eager: every webhook event
    // hits `resolve` first, including the agent's own outbound messages that the
    // platform echoes back (e.g. the post-install welcome DM Slack delivers as a
    // `message.im` event). That echo would mark the integration connected — and
    // complete onboarding — before the user ever sends a message. Connection is
    // now recorded only when a genuine, non-bot user message is dispatched, in
    // `AgentInboundHandler.handle` (after the bot-author filter).

    const isHumanRelay = agent.runtime === 'human_relay';

    return {
      platform,
      credentials,
      connectionAccessToken,
      environmentId,
      organizationId,
      isKeyless: isKeylessOrganization(organizationId),
      isHumanRelay,
      ...(isHumanRelay ? { inboxReach: agent.reach ?? 'anyone' } : {}),
      isManaged: agent.runtime === 'managed' && !!agent.managedRuntime,
      agentId: agent._id,
      agentIdentifier: agent.identifier,
      agentName: agent.name,
      integrationIdentifier,
      integrationId: integration._id,
      providerId: integration.providerId,
      // Human-relay messages are utility traffic between a person and their own
      // agents — never consumer-facing web chat — so they always ship unbranded.
      removeNovuBranding: isHumanRelay ? true : await this.resolveRemoveNovuBranding(organizationId),
      acknowledgeOnReceived: isHumanRelay
        ? relayAcknowledgesMessages(agent) && !agent.pausedAt
        : agent.behavior?.acknowledgeOnReceived !== false,
      reactionOnResolved: await resolveReaction(
        agent.behavior?.reactionOnResolved,
        DEFAULT_REACTION_ON_RESOLVED,
        this.logger
      ),
      subscriberAccess: agent.behavior?.subscriberAccess ?? AgentSubscriberAccessEnum.OPEN,
      accessRule: agent.behavior?.accessRule,
      replyPolicy: agent.behavior?.replyPolicy ?? AgentReplyPolicyEnum.AUTO_REPLY,
      welcomeMessage: agent.behavior?.welcomeMessage,
      bridgeUrl: agent.bridgeUrl,
      devBridgeUrl: agent.devBridgeUrl,
      devBridgeActive: agent.devBridgeActive,
      creationSource: agent.creationSource,
      ...(agentIntegration?.platformEvents?.forward?.length
        ? { platformEventsForward: agentIntegration.platformEvents.forward }
        : {}),
      ...(agentIntegration ? {} : { pendingAgentIntegrationLink: true }),
    };
  }

  /**
   * Fails open to "branded" (`false`) so a transient organization-lookup error
   * never strips the free-plan watermark — and never breaks delivery.
   */
  private async resolveRemoveNovuBranding(organizationId: string): Promise<boolean> {
    try {
      const organization = await this.organizationRepository.findById(organizationId, '_id removeNovuBranding');

      return organization?.removeNovuBranding === true;
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err), organizationId },
        'Failed to resolve removeNovuBranding; defaulting to branded'
      );

      return false;
    }
  }

  /**
   * Resolve the Slack workspace bot token for this integration.
   *
   * Workspace bot tokens live on channel connections (created by Slack OAuth), one per installed
   * workspace. A single Novu-hosted Slack app can be installed across many customer workspaces
   * (the NovuCopilot distribution model), so the token must be resolved per workspace:
   *
   *  1. When a `workspaceId` (Slack `team_id`) is provided, return the token of the connection
   *     created for that exact workspace. Without one, fall back only to a legacy connection
   *     created before `workspace.id` was persisted — never to another workspace's connection,
   *     whose bot cannot see this workspace (Slack answers `channel_not_found`).
   *  2. Without a `workspaceId`, return the first connection that carries a token (the historical
   *     single-workspace behavior).
   *
   * Rotation-enabled apps get the resolved connection's token refreshed by
   * `RotatingConnectionTokenService` before it expires; legacy long-lived tokens pass through unchanged.
   */
  async resolveSlackBotToken(
    environmentId: string,
    organizationId: string,
    integrationIdentifier: string,
    workspaceId?: string
  ): Promise<string | undefined> {
    const connection = await this.findSlackConnectionWithToken(
      environmentId,
      organizationId,
      integrationIdentifier,
      workspaceId
    );

    if (!connection) {
      return undefined;
    }

    return await this.rotatingConnectionTokenService.getConnectionToken(connection);
  }

  /**
   * Resolve the Slack workspace installation (bot token + bot user id) for an inbound event.
   *
   * In multi-workspace mode the adapter has no default bot token, so `auth.test` is never called at
   * init and the bot's own user id is unknown — which breaks channel-mention detection (the SDK looks
   * for `<@botUserId>` / `@botUserId` in the message text). We persist `bot_user_id` at OAuth install
   * time; for legacy connections created before that, this method lazily backfills it by calling
   * `auth.test` with the workspace bot token and writing the result onto the connection so subsequent
   * events skip the extra call.
   *
   * Fails soft: a missing/failed backfill returns the token with `botUserId` undefined — mention
   * detection then falls back to the `app_mention` event path rather than crashing the webhook.
   */
  async resolveSlackInstallation(
    environmentId: string,
    organizationId: string,
    integrationIdentifier: string,
    workspaceId?: string
  ): Promise<{ token: string; botUserId?: string } | undefined> {
    const connection = await this.findSlackConnectionWithToken(
      environmentId,
      organizationId,
      integrationIdentifier,
      workspaceId
    );

    if (!connection) {
      return undefined;
    }

    const token = await this.rotatingConnectionTokenService.getConnectionToken(connection);

    if (!token) {
      return undefined;
    }

    const botUserId =
      connection.workspace?.botUserId ??
      (await this.backfillSlackBotUserId(environmentId, organizationId, connection, token));

    return { token, botUserId };
  }

  /**
   * Select the Slack channel connection whose stored auth carries an access token: the newest one bound to
   * `workspaceId` when provided, else a legacy one with no workspace id. Token rotation/refresh is applied by the caller
   * via `RotatingConnectionTokenService`, so the projection includes the fields that service needs
   * (`providerId`, `_environmentId`, `_organizationId`).
   */
  private async findSlackConnectionWithToken(
    environmentId: string,
    organizationId: string,
    integrationIdentifier: string,
    workspaceId?: string
  ): Promise<ChannelConnectionEntity | undefined> {
    const projection = 'auth workspace identifier integrationIdentifier providerId _environmentId _organizationId';

    if (workspaceId) {
      const connection = await this.channelConnectionRepository.findOne(
        {
          _environmentId: environmentId,
          _organizationId: organizationId,
          integrationIdentifier,
          'workspace.id': workspaceId,
        },
        projection,
        { query: { sort: NEWEST_WORKSPACE_CONNECTION_FIRST } }
      );

      const decryptedAuth = connection ? decryptChannelConnectionAuth(connection.auth) : undefined;
      if (connection && decryptedAuth?.accessToken) {
        return connection;
      }
    }

    const connections = await this.channelConnectionRepository.find(
      {
        _environmentId: environmentId,
        _organizationId: organizationId,
        integrationIdentifier,
      },
      projection
    );

    for (const connection of connections) {
      // A connection bound to another workspace holds a token Slack rejects for this one.
      if (workspaceId && connection.workspace?.id) {
        continue;
      }

      const decryptedAuth = decryptChannelConnectionAuth(connection.auth);
      if (decryptedAuth?.accessToken) {
        return connection;
      }
    }

    return undefined;
  }

  /**
   * Resolve the bot's Slack user id for a workspace token via `auth.test` and persist it onto the
   * connection's `workspace.botUserId`. Best-effort: any failure returns `undefined` without throwing.
   */
  private async backfillSlackBotUserId(
    environmentId: string,
    organizationId: string,
    connection: ChannelConnectionEntity,
    token: string
  ): Promise<string | undefined> {
    try {
      const response = await axios.post<{ ok: boolean; user_id?: string; error?: string }>(
        'https://slack.com/api/auth.test',
        undefined,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      const botUserId = response.data?.ok ? response.data.user_id : undefined;
      if (!botUserId) {
        this.logger.warn(
          { integrationIdentifier: connection.integrationIdentifier, slackError: response.data?.error },
          'Slack auth.test did not return a bot user id; skipping botUserId backfill'
        );

        return undefined;
      }

      await this.channelConnectionRepository.update(
        {
          _environmentId: environmentId,
          _organizationId: organizationId,
          identifier: connection.identifier,
        },
        { $set: { 'workspace.botUserId': botUserId } }
      );

      return botUserId;
    } catch (err) {
      this.logger.warn(
        { err: toLogSafeError(err), integrationIdentifier: connection.integrationIdentifier },
        'Failed to backfill Slack botUserId; continuing without it'
      );

      return undefined;
    }
  }

  /**
   * The agent has no active link to the integration. Throws unless this inbound webhook may heal it:
   * never for a deliberately disconnected link, nor for one another agent holds.
   */
  private async assertMissingLinkCanHeal(params: {
    agentId: string;
    integration: IntegrationEntity;
    integrationIdentifier: string;
    environmentId: string;
    organizationId: string;
    source?: AgentConfigResolveSource;
  }): Promise<void> {
    // A tombstoned link means the user deliberately disconnected this channel.
    // Reject instead of consulting the heal, so a still-registered platform
    // webhook cannot resurrect the link. The explicit `disconnectedAt`
    // condition bypasses the schema-level tombstone exclusion.
    const disconnectedLink = await this.agentIntegrationRepository.findOne(
      {
        _environmentId: params.environmentId,
        _organizationId: params.organizationId,
        _agentId: params.agentId,
        _integrationId: params.integration._id,
        disconnectedAt: { $ne: null },
      },
      ['_id']
    );

    if (disconnectedLink) {
      this.logger.info(
        { agentId: params.agentId, integrationIdentifier: params.integrationIdentifier },
        'Rejecting resolve for an integration that was deliberately disconnected from the agent'
      );
      throw new AgentIntegrationDisconnectedException(params.agentId, params.integrationIdentifier);
    }

    const canHeal = await this.canHealMissingAgentIntegrationLink(params);

    if (!canHeal) {
      throw new UnprocessableEntityException(
        `Agent ${params.agentId} is not linked to integration ${params.integrationIdentifier}`
      );
    }
  }

  /**
   * Slack/Telegram setup can persist credentials and register a webhook URL before the
   * dashboard link step completes, leaving an orphaned integration. An inbound webhook may
   * attach it to the agent when it is not linked anywhere else in this environment.
   * This only checks; the link is written by `persistPendingAgentIntegrationLink` once the
   * request's platform signature has been verified.
   */
  private async canHealMissingAgentIntegrationLink(params: {
    agentId: string;
    integration: IntegrationEntity;
    integrationIdentifier: string;
    environmentId: string;
    organizationId: string;
    source?: AgentConfigResolveSource;
  }): Promise<boolean> {
    if (params.source !== 'webhook_message') {
      return false;
    }

    const existingForIntegration = await this.agentIntegrationRepository.findOne(
      {
        _integrationId: params.integration._id,
        _environmentId: params.environmentId,
        _organizationId: params.organizationId,
      },
      ['_id', '_agentId']
    );

    if (existingForIntegration) {
      this.logger.warn(
        {
          agentId: params.agentId,
          integrationIdentifier: params.integrationIdentifier,
          linkedAgentId: existingForIntegration._agentId,
        },
        'Inbound webhook targets an integration already linked to a different agent'
      );

      return false;
    }

    return true;
  }

  /**
   * Saves the link `resolve` marked as pending. Call it only after the platform signature of the
   * inbound request has been verified. Fail-soft: the verified message is already being handled,
   * so a failed write is logged and retried by the next inbound webhook.
   */
  async persistPendingAgentIntegrationLink(config: ResolvedAgentConfig): Promise<void> {
    if (!config.pendingAgentIntegrationLink) {
      return;
    }

    const logContext = {
      agentId: config.agentId,
      agentIdentifier: config.agentIdentifier,
      integrationIdentifier: config.integrationIdentifier,
      integrationId: config.integrationId,
    };

    let created: AgentIntegrationEntity;

    try {
      created = await this.agentIntegrationRepository.create({
        _agentId: config.agentId,
        _integrationId: config.integrationId,
        _environmentId: config.environmentId,
        _organizationId: config.organizationId,
      });
    } catch (err) {
      if (!isDuplicateKeyError(err)) {
        this.logger.warn({ ...logContext, err }, 'Could not auto-link orphaned integration to agent');
      }

      return;
    }

    try {
      // The unique index is per agent, so two agents healing the same integration at once can both
      // insert. The oldest link wins; a later one removes itself so the integration keeps one owner.
      const [owner] = await this.agentIntegrationRepository.find(
        {
          _integrationId: config.integrationId,
          _environmentId: config.environmentId,
          _organizationId: config.organizationId,
        },
        ['_id', '_agentId'],
        { sort: { _id: 1 }, limit: 1 }
      );

      if (owner && owner._agentId !== config.agentId) {
        await this.agentIntegrationRepository.delete({
          _id: created._id,
          _environmentId: config.environmentId,
          _organizationId: config.organizationId,
        });
        this.logger.warn(
          { ...logContext, linkedAgentId: owner._agentId },
          'Another agent linked this integration first; removed the concurrent auto-link'
        );

        return;
      }
    } catch (err) {
      this.logger.warn({ ...logContext, err }, 'Could not check for a concurrent auto-link of the integration');
    }

    this.logger.info(logContext, 'Auto-linked orphaned integration to agent on first verified inbound webhook');
  }
}
