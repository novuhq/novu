import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AnalyticsService,
  CreateOrUpdateSubscriberCommand,
  CreateOrUpdateSubscriberUseCase,
  PinoLogger,
} from '@novu/application-generic';
import {
  AgentRepository,
  ChannelConnectionRepository,
  type ChannelEndpointEntity,
  ChannelEndpointRepository,
  HumanContactRepository,
  isDuplicateKeyError,
  SubscriberEntity,
  SubscriberRepository,
} from '@novu/dal';
import {
  AGENT_PLATFORM_PROVISION_SOURCE,
  AGENT_PROVISION_DATA_KEYS,
  type ChannelEndpointByType,
  ENDPOINT_TYPES,
} from '@novu/shared';
import { CreateChannelEndpointCommand } from '../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.command';
import { CreateChannelEndpoint } from '../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.usecase';
import { provedWhatsAppNumberOf } from '../../human-relay/whatsapp-number-proof';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { captureAgentWarning } from '../../shared/errors/capture-agent-sentry';
import type { SubscriberResolution } from '../../shared/types/subscriber-resolution';
import { isValidEmailForLookup, normalizeEmailForLookup } from '../../shared/util/email-normalization';
import {
  buildPhoneDigitFlexibleRegexSource,
  getPhoneLookupCandidates,
  toCanonicalE164Phone,
} from '../../shared/util/phone-normalization';
import {
  AUTO_PROVISION_PLATFORMS,
  type AutoProvisionEndpointType,
  getAutoProvisionEndpointConfig,
  isAutoProvisionPlatform,
  isOpenAccessIdentityPlatform,
  PLATFORM_ENDPOINT_CONFIG,
} from '../../shared/util/platform-endpoint-config';
import { NEWEST_WORKSPACE_CONNECTION_FIRST } from '../../shared/util/workspace-id';
import { AgentSubscriberAdoptionService } from './agent-subscriber-adoption.service';

export interface ResolveSubscriberParams {
  environmentId: string;
  organizationId: string;
  platform: AgentPlatformEnum;
  platformUserId: string;
  integrationIdentifier: string;
  /** Set on inbound turns so a typed, still-unverified address resolves to its contact. */
  agentIdentifier?: string;
  /**
   * An Agent Inbox relay: its WhatsApp senders resolve only by a number they proved with a wa.me code, never by
   * `Subscriber.phone`. Anyone else on WhatsApp is a stranger.
   */
  isHumanRelay?: boolean;
  /**
   * Limits Slack-style endpoint lookups to one workspace (Slack `team_id`), or `null` when the event named none. An
   * endpoint linked under any connection of that workspace matches, then one linked to no connection; an endpoint
   * linked under another workspace's connection never does. Omit for the integration-wide lookup.
   */
  platformWorkspaceId?: string | null;
  /**
   * Slack and Teams inbound turns: the workspace or tenant the turn happened in. A link made under another workspace's
   * connection is not used, as that workspace can belong to another customer. A link that names no workspace (no
   * connection, or one since deleted) is still used. Omit when unknown.
   */
  inboundWorkspaceId?: string;
  /**
   * The agent admits anyone. Only then is a user with no link usable here found by the subscriber provisioned for them
   * in this workspace: a found subscriber counts as known, so elsewhere it would let an unlinked user in.
   */
  isOpenAccess?: boolean;
}

export interface ResolveOrProvisionParams extends ResolveSubscriberParams {
  /** External agent identifier; persisted on the provenance blob. */
  agentIdentifier: string;
  /** Platform-supplied display name; used as `firstName` on the new Subscriber. */
  authorFullName?: string | null;
  /** Platform-supplied username (Slack handle, Teams userPrincipalName); fallback for `firstName`. */
  authorUserName?: string | null;
  /** True when the inbound message is itself from another bot — resolver short-circuits. */
  authorIsBot?: boolean;
  /**
   * MS Teams only: the Azure AD tenant the inbound user belongs to. For multi-tenant distribution
   * this can be a customer tenant different from the bot's home tenant, and is persisted on the
   * endpoint so deliveries target the right tenant. Ignored for other platforms.
   */
  platformTenantId?: string | null;
}

/**
 * Thrown when the inbound author is itself a bot. `AgentInboundHandler` swallows
 * this and no-ops the turn — bots reacting to other bots are not a useful
 * provisioning signal and the LLM dispatch would just burn tokens.
 */
export class BotAuthorSkippedError extends Error {
  constructor(
    public readonly platform: AgentPlatformEnum,
    public readonly platformUserId: string
  ) {
    super(`Inbound from bot author skipped: platform=${platform} userId=${platformUserId}`);
    this.name = 'BotAuthorSkippedError';
  }
}

/**
 * Thrown when a Connect-product org has hit the auto-provisioned-subscriber
 * cap. `AgentInboundHandler` catches this and surfaces a tier-upgrade message
 * to the inbound user; no LLM dispatch fires.
 */
export class ConnectOrgSubscriberCapExceededError extends Error {
  constructor(
    public readonly organizationId: string,
    public readonly count: number,
    public readonly limit: number
  ) {
    super(`Connect organization ${organizationId} reached auto-provisioned subscriber cap (${count}/${limit}).`);
    this.name = 'ConnectOrgSubscriberCapExceededError';
  }
}

@Injectable()
export class AgentSubscriberResolver {
  constructor(
    private readonly channelEndpointRepository: ChannelEndpointRepository,
    private readonly subscriberRepository: SubscriberRepository,
    private readonly createOrUpdateSubscriber: CreateOrUpdateSubscriberUseCase,
    private readonly createChannelEndpoint: CreateChannelEndpoint,
    private readonly analyticsService: AnalyticsService,
    private readonly adoptionService: AgentSubscriberAdoptionService,
    private readonly logger: PinoLogger,
    private readonly humanContactRepository: HumanContactRepository,
    private readonly agentRepository: AgentRepository,
    private readonly channelConnectionRepository: ChannelConnectionRepository
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Pure platform-identity lookup returning a discriminated outcome, so callers
   * can tell a genuine miss (`not_found`) apart from an unusable identity
   * (`invalid_identity`). Never returns the `error` outcome — lookup failures
   * propagate as rejections for the caller to classify. Safe for read-only
   * callers (reactions, actions, and platforms outside the auto-provision scope).
   */
  async resolveSubscriber(
    params: ResolveSubscriberParams & { isProvisioning?: boolean }
  ): Promise<SubscriberResolution> {
    const { environmentId, organizationId, platform, platformUserId, integrationIdentifier } = params;

    if (!platformUserId.trim()) {
      return { outcome: 'invalid_identity' };
    }

    if (platform === AgentPlatformEnum.WHATSAPP && params.isHumanRelay) {
      return this.resolveProvedWhatsAppSubscriber({
        environmentId,
        organizationId,
        platformUserId,
        integrationIdentifier,
      });
    }

    // Phone-based platforms (WhatsApp, Sendblue, Photon) identify users by their phone number.
    if (
      platform === AgentPlatformEnum.WHATSAPP ||
      platform === AgentPlatformEnum.SENDBLUE ||
      platform === AgentPlatformEnum.PHOTON_IMESSAGE
    ) {
      return this.resolvePhoneSubscriber({
        environmentId,
        organizationId,
        platformUserId,
        platform,
      });
    }

    if (platform === AgentPlatformEnum.EMAIL) {
      return this.resolveEmailSubscriber({
        environmentId,
        organizationId,
        platformUserId,
        agentIdentifier: params.agentIdentifier,
      });
    }

    if (platform === AgentPlatformEnum.WEB_CHAT) {
      return this.resolveWebChatSubscriber({ environmentId, platformUserId });
    }

    const endpointConfig = PLATFORM_ENDPOINT_CONFIG[platform];

    if (!endpointConfig) {
      this.logger.debug(
        `No endpoint config for platform ${platform} — subscriber resolution skipped (integration: ${integrationIdentifier})`
      );

      return { outcome: 'not_found' };
    }

    const identity = {
      _environmentId: environmentId,
      _organizationId: organizationId,
      integrationIdentifier,
      type: endpointConfig.endpointType,
      endpointField: endpointConfig.identityField,
      endpointValue: platformUserId,
    };
    const endpoint =
      params.platformWorkspaceId === undefined
        ? await this.channelEndpointRepository.findByPlatformIdentity(identity)
        : await this.findEndpointInWorkspace(identity, params.platformWorkspaceId);

    const isHeldElsewhere = await this.isHeldByOtherWorkspace(endpoint, params.inboundWorkspaceId);

    if (endpoint && !isHeldElsewhere) {
      this.logger.debug(`Resolved platform user ${platform}:${platformUserId} → subscriber ${endpoint.subscriberId}`);

      return { outcome: 'resolved', subscriberId: endpoint.subscriberId };
    }

    // A user with no link at all is left to `resolveOrProvision`, which links them again.
    const isRelinkable = params.isProvisioning && !isHeldElsewhere;
    if (params.isOpenAccess && params.inboundWorkspaceId && !isRelinkable) {
      return this.resolveWorkspaceProvisionedSubscriber(params, params.inboundWorkspaceId);
    }

    this.logger.debug(
      `No subscriber linked for platform user ${platform}:${platformUserId} (integration: ${integrationIdentifier})`
    );

    return { outcome: 'not_found' };
  }

  /** Whether the link was made under a connection of a workspace that belongs to someone else than `workspaceId` does. */
  private async isHeldByOtherWorkspace(
    endpoint: ChannelEndpointEntity | null,
    workspaceId: string | undefined
  ): Promise<boolean> {
    if (!workspaceId || !endpoint?.connectionIdentifier) {
      return false;
    }

    // Teams: a user can be linked through a connection of the bot's home tenant while they belong to another one.
    const { tenantId } = (endpoint.endpoint ?? {}) as { tenantId?: string };
    if (tenantId && isSameWorkspace(tenantId, workspaceId)) {
      return false;
    }

    const scope = {
      _environmentId: endpoint._environmentId,
      _organizationId: endpoint._organizationId,
      integrationIdentifier: endpoint.integrationIdentifier,
    };
    const linkedThrough = await this.channelConnectionRepository.findOne(
      { ...scope, identifier: endpoint.connectionIdentifier },
      ['workspace', 'contextKeys']
    );
    if (!linkedThrough?.workspace?.id || isSameWorkspace(linkedThrough.workspace.id, workspaceId)) {
      return false;
    }

    // Connections with the same context belong to one tenant: its people stay linked across its workspaces.
    if (linkedThrough.contextKeys?.length) {
      const sameTenant = await this.channelConnectionRepository.findOne(
        {
          ...scope,
          'workspace.id': workspaceId,
          ...this.channelConnectionRepository.buildContextExactMatchQuery(linkedThrough.contextKeys),
        },
        ['_id']
      );
      if (sameTenant) {
        return false;
      }
    }

    this.logger.info(
      { environmentId: endpoint._environmentId, integrationIdentifier: endpoint.integrationIdentifier, workspaceId },
      'Platform user is linked in another workspace; not using that link here'
    );

    return true;
  }

  /**
   * The subscriber provisioned for this user in this workspace. An integration holds one endpoint per platform user, so
   * when another workspace has it, the subscriber made here has none and is found by its deterministic id.
   */
  private async resolveWorkspaceProvisionedSubscriber(
    params: ResolveSubscriberParams,
    workspaceId: string
  ): Promise<SubscriberResolution> {
    const subscriber = await this.subscriberRepository.findBySubscriberId(
      params.environmentId,
      buildPlatformSubscriberId({ ...params, workspaceId })
    );

    return subscriber && isAgentProvisionedSubscriber(subscriber)
      ? { outcome: 'resolved', subscriberId: subscriber.subscriberId }
      : { outcome: 'not_found' };
  }

  /**
   * The platform user's endpoint linked under the newest connection of the workspace that has one, else one linked to
   * no connection. The inbound context picks the same connection, so the tenant matches the subscriber. Starts from the
   * user's own endpoints, so a workspace with many connections (one per subscriber) costs nothing extra.
   */
  private async findEndpointInWorkspace(
    identity: Parameters<ChannelEndpointRepository['findByPlatformIdentity']>[0],
    platformWorkspaceId: string | null
  ) {
    const endpoints = await this.channelEndpointRepository.find(
      {
        _environmentId: identity._environmentId,
        _organizationId: identity._organizationId,
        integrationIdentifier: identity.integrationIdentifier,
        type: identity.type,
        [`endpoint.${identity.endpointField}`]: identity.endpointValue,
      },
      ['subscriberId', 'connectionIdentifier'],
      { limit: 50 }
    );

    const connectionIds = [
      ...new Set(
        endpoints.flatMap((endpoint) => (endpoint.connectionIdentifier ? [endpoint.connectionIdentifier] : []))
      ),
    ];
    if (platformWorkspaceId && connectionIds.length) {
      const inWorkspace = await this.channelConnectionRepository.find(
        {
          _environmentId: identity._environmentId,
          _organizationId: identity._organizationId,
          integrationIdentifier: identity.integrationIdentifier,
          identifier: { $in: connectionIds },
          'workspace.id': platformWorkspaceId,
        },
        ['identifier'],
        { sort: NEWEST_WORKSPACE_CONNECTION_FIRST }
      );
      for (const { identifier } of inWorkspace) {
        const linked = endpoints.find((endpoint) => endpoint.connectionIdentifier === identifier);
        if (linked) {
          return linked;
        }
      }
    }

    return endpoints.find((endpoint) => !endpoint.connectionIdentifier) ?? null;
  }

  /**
   * An Agent Inbox contact on WhatsApp: whoever proved this number with a wa.me code on this business number. A
   * number on a `phone` endpoint without that proof, or on a subscriber's profile, is no one's here.
   */
  private async resolveProvedWhatsAppSubscriber(params: {
    environmentId: string;
    organizationId: string;
    platformUserId: string;
    integrationIdentifier: string;
  }): Promise<SubscriberResolution> {
    const phoneNumber = toCanonicalE164Phone(params.platformUserId);
    if (!phoneNumber) {
      return { outcome: 'invalid_identity' };
    }

    // Every endpoint on the number, not just the first: one written through the channel-endpoints API can share it,
    // and must not hide the one that proved it.
    const endpoints = await this.channelEndpointRepository.find(
      {
        _environmentId: params.environmentId,
        _organizationId: params.organizationId,
        integrationIdentifier: params.integrationIdentifier,
        type: ENDPOINT_TYPES.PHONE,
        'endpoint.phoneNumber': phoneNumber,
      },
      'subscriberId type providerId endpoint'
    );
    const proved = endpoints.find((endpoint) => provedWhatsAppNumberOf(endpoint));

    return proved ? { outcome: 'resolved', subscriberId: proved.subscriberId } : { outcome: 'not_found' };
  }

  /**
   * Lookup-or-provision for inbound text on Slack/Teams/Telegram and open-access
   * email/WhatsApp/Sendblue (`subscriberAccess === 'open'`). Keyless exclusion and
   * Telegram DM-vs-group gating live in `shouldAutoProvisionInbound`.
   *
   * Branches:
   *   - Author is a bot → throw `BotAuthorSkippedError` (runs before lookup so
   *     bot-authored messages cannot reach the bridge even when the bot's
   *     identity is already linked to a subscriber).
   *   - Hit on lookup → return existing subscriberId.
   *   - Miss → provision and return the new subscriberId. The subscriberId is
   *     deterministic from `(orgId, integrationIdentifier, platform,
   *     platformUserId)`, plus the workspace when it has a connection or
   *     another workspace holds the user's link, so any retry — race-loss,
   *     transient error, redelivery — lands on the same `Subscriber` row instead of
   *     accumulating phantoms. Slack/Teams/Telegram also create the
   *     ChannelEndpoint binding; email/WhatsApp/Sendblue identity lives on
   *     `Subscriber.email` / `Subscriber.phone` alone.
   *
   * Slack/Teams/Telegram throw on provisioning failure (dispatch stays off);
   * the email/WhatsApp/Sendblue open-access branches soft-fail to an `error`
   * outcome so a provisioning hiccup never crashes the inbound webhook. Throws
   * for non-provisionable platforms; callers MUST route reactions, actions, and
   * other inbound through `resolveSubscriber`.
   */
  async resolveOrProvision(params: ResolveOrProvisionParams): Promise<SubscriberResolution> {
    if (!AUTO_PROVISION_PLATFORMS.has(params.platform) && !isOpenAccessIdentityPlatform(params.platform)) {
      throw new Error(
        `resolveOrProvision called for unsupported platform "${params.platform}". Route through resolveSubscriber instead.`
      );
    }

    if (params.authorIsBot) {
      this.analyticsService.track('[Agent Platform] - Bot author inbound skipped', params.organizationId, {
        _organization: params.organizationId,
        environmentId: params.environmentId,
        platform: params.platform,
        agentIdentifier: params.agentIdentifier,
      });
      throw new BotAuthorSkippedError(params.platform, params.platformUserId);
    }

    if (isOpenAccessIdentityPlatform(params.platform)) {
      return this.resolveOrProvisionOpenAccessIdentity(params);
    }

    // Only open-access agents provision.
    const existing = await this.resolveSubscriber({ ...params, isOpenAccess: true, isProvisioning: true });
    if (existing.outcome === 'resolved') {
      return existing;
    }

    return { outcome: 'resolved', subscriberId: await this.provisionSubscriberAndEndpoint(params) };
  }

  /**
   * Soft-fail lookup-or-provision for open-access email/WhatsApp/Sendblue. Identity
   * lives on Subscriber.email / Subscriber.phone (no ChannelEndpoint). Provisioning
   * errors become an `error` outcome so the inbound webhook keeps flowing.
   * Connect-org subscriber caps do not apply here.
   */
  private async resolveOrProvisionOpenAccessIdentity(params: ResolveOrProvisionParams): Promise<SubscriberResolution> {
    if (!isOpenAccessIdentityPlatform(params.platform)) {
      throw new Error(`resolveOrProvisionOpenAccessIdentity called for unsupported platform "${params.platform}".`);
    }

    const platform = params.platform;
    const { label, operation } = openAccessIdentityProvisionMeta(platform);

    try {
      const existing = await this.resolveSubscriber(params);
      if (existing.outcome !== 'not_found') {
        return existing;
      }

      let provisionedSubscriberId: string | null;

      switch (platform) {
        case AgentPlatformEnum.EMAIL:
          provisionedSubscriberId = await this.provisionEmailSubscriber({
            environmentId: params.environmentId,
            organizationId: params.organizationId,
            integrationIdentifier: params.integrationIdentifier,
            agentIdentifier: params.agentIdentifier,
            email: params.platformUserId,
          });
          break;
        case AgentPlatformEnum.WHATSAPP:
        case AgentPlatformEnum.SENDBLUE:
        case AgentPlatformEnum.PHOTON_IMESSAGE:
          provisionedSubscriberId = await this.provisionPhoneIdentitySubscriber({
            environmentId: params.environmentId,
            organizationId: params.organizationId,
            integrationIdentifier: params.integrationIdentifier,
            agentIdentifier: params.agentIdentifier,
            phone: params.platformUserId,
            platform,
          });
          break;
        default: {
          const _exhaustive: never = platform;

          throw new Error(`Unhandled open-access identity platform "${_exhaustive}"`);
        }
      }

      return provisionedSubscriberId
        ? { outcome: 'resolved', subscriberId: provisionedSubscriberId }
        : { outcome: 'invalid_identity' };
    } catch (err) {
      this.logger.warn(
        err,
        `Open-access ${label} subscriber resolution failed for agent ${params.agentIdentifier}, continuing without it`
      );
      captureAgentWarning(err, {
        component: 'agent-subscriber-resolver',
        operation,
        agentIdentifier: params.agentIdentifier,
        integrationIdentifier: params.integrationIdentifier,
      });

      return { outcome: 'error', err };
    }
  }

  /**
   * Lazily provision a Subscriber for a keyless email demo sender at the moment
   * an MCP connection is first needed. Email identity lives on `Subscriber.email`
   * (matched by `findByEmail` on subsequent turns) rather than a ChannelEndpoint,
   * so — unlike Slack/Teams — this creates only the Subscriber row, with the same
   * auto-provision provenance markers. Idempotent via the deterministic
   * subscriberId. Returns `null` when the address is unusable.
   */
  async provisionEmailSubscriber(params: {
    environmentId: string;
    organizationId: string;
    integrationIdentifier: string;
    agentIdentifier: string;
    email: string;
  }): Promise<string | null> {
    const email = normalizeEmailForLookup(params.email);

    if (!isValidEmailForLookup(email)) {
      this.logger.debug(`Skipping email subscriber provision for invalid address "${params.email}"`);

      return null;
    }

    // Keyless MCP path may call this without a prior resolveSubscriber miss -
    // reuse an existing agent-provisioned row when present.
    const existing = await this.resolveAgentProvisionedEmailSubscriber({
      environmentId: params.environmentId,
      organizationId: params.organizationId,
      email,
    });

    if (existing) {
      return existing;
    }

    return this.upsertOpenAccessIdentitySubscriber({
      environmentId: params.environmentId,
      organizationId: params.organizationId,
      integrationIdentifier: params.integrationIdentifier,
      agentIdentifier: params.agentIdentifier,
      platform: AgentPlatformEnum.EMAIL,
      identity: email,
      identityFields: { email },
    });
  }

  /**
   * Provision a Subscriber for an open-access WhatsApp, Sendblue, or Photon
   * sender. Phone identity lives on `Subscriber.phone` (canonical E.164 with
   * `+`) - no ChannelEndpoint. Idempotent via deterministic subscriberId.
   * Returns `null` when the phone is empty/unparseable.
   */
  private async provisionPhoneIdentitySubscriber(params: {
    environmentId: string;
    organizationId: string;
    integrationIdentifier: string;
    agentIdentifier: string;
    phone: string;
    platform: AgentPlatformEnum.WHATSAPP | AgentPlatformEnum.SENDBLUE | AgentPlatformEnum.PHOTON_IMESSAGE;
  }): Promise<string | null> {
    const phone = toCanonicalE164Phone(params.phone);

    if (!phone) {
      this.logger.debug(`Skipping ${params.platform} subscriber provision for invalid phone "${params.phone}"`);

      return null;
    }

    return this.upsertOpenAccessIdentitySubscriber({
      environmentId: params.environmentId,
      organizationId: params.organizationId,
      integrationIdentifier: params.integrationIdentifier,
      agentIdentifier: params.agentIdentifier,
      platform: params.platform,
      identity: phone,
      identityFields: { phone },
    });
  }

  private async upsertOpenAccessIdentitySubscriber(params: {
    environmentId: string;
    organizationId: string;
    integrationIdentifier: string;
    agentIdentifier: string;
    platform:
      | AgentPlatformEnum.EMAIL
      | AgentPlatformEnum.WHATSAPP
      | AgentPlatformEnum.SENDBLUE
      | AgentPlatformEnum.PHOTON_IMESSAGE;
    identity: string;
    identityFields: { email: string } | { phone: string };
  }): Promise<string> {
    const subscriberId = buildPlatformSubscriberId({
      organizationId: params.organizationId,
      integrationIdentifier: params.integrationIdentifier,
      platform: params.platform,
      platformUserId: params.identity,
    });

    await this.createOrUpdateSubscriber.execute(
      CreateOrUpdateSubscriberCommand.create({
        ...params.identityFields,
        environmentId: params.environmentId,
        organizationId: params.organizationId,
        subscriberId,
        data: {
          [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE,
          [AGENT_PROVISION_DATA_KEYS.platform]: params.platform,
          [AGENT_PROVISION_DATA_KEYS.platformUserId]: params.identity,
          [AGENT_PROVISION_DATA_KEYS.agentIdentifier]: params.agentIdentifier,
          [AGENT_PROVISION_DATA_KEYS.firstSeenAt]: new Date().toISOString(),
        },
      })
    );

    this.analyticsService.track('[Agent Platform] - Subscriber auto-provisioned', params.organizationId, {
      _organization: params.organizationId,
      environmentId: params.environmentId,
      platform: params.platform,
      agentIdentifier: params.agentIdentifier,
      subscriberId,
    });

    this.logger.debug(
      `Lazily provisioned ${params.platform} subscriber ${subscriberId} for ${params.identity} in org ${params.organizationId}`
    );

    return subscriberId;
  }

  private async resolveWebChatSubscriber(params: {
    environmentId: string;
    platformUserId: string;
  }): Promise<SubscriberResolution> {
    const subscriber = await this.subscriberRepository.findBySubscriberId(params.environmentId, params.platformUserId);

    if (!subscriber) {
      this.logger.debug(`No subscriber found for web chat identity ${params.platformUserId}`);

      return { outcome: 'not_found' };
    }

    this.logger.debug(`Resolved web chat identity ${params.platformUserId} → subscriber ${subscriber.subscriberId}`);

    return { outcome: 'resolved', subscriberId: subscriber.subscriberId };
  }

  private async resolvePhoneSubscriber(params: {
    environmentId: string;
    organizationId: string;
    platformUserId: string;
    platform: AgentPlatformEnum;
  }): Promise<SubscriberResolution> {
    const { environmentId, organizationId, platformUserId, platform } = params;
    const phone = toCanonicalE164Phone(platformUserId);

    if (!phone) {
      this.logger.debug(`Skipping ${platform} subscriber lookup for invalid phone "${platformUserId}"`);

      return { outcome: 'invalid_identity' };
    }

    const phoneCandidates = getPhoneLookupCandidates(platformUserId);
    const matches = await this.subscriberRepository.findByPhone(
      environmentId,
      organizationId,
      phoneCandidates,
      buildPhoneDigitFlexibleRegexSource(platformUserId)
    );

    if (matches.length === 0) {
      this.logger.debug(`No subscriber found for ${platform} phone ${platformUserId}`);

      return { outcome: 'not_found' };
    }

    // Partition matches into real (customer-created) vs auto-provisioned
    // "phantom" subscribers. A real subscriber always wins over a phantom so an
    // end user who signed up through the customer's app keeps their own identity
    // and history rather than fragmenting onto the phone-derived phantom.
    const phantoms = matches.filter(isAgentProvisionedSubscriber);
    const realSubscribers = matches.filter((m) => !isAgentProvisionedSubscriber(m));

    if (realSubscribers.length > 0) {
      const real = realSubscribers[0];

      if (realSubscribers.length > 1) {
        this.logger.warn(
          `Multiple customer-created subscribers (${realSubscribers.length}) share phone ${platformUserId} in environment ${environmentId} - using first match`
        );
      }

      if (phantoms.length > 0) {
        await this.adoptionService.adoptPhantomsInto({
          environmentId,
          organizationId,
          real: { _id: real._id, subscriberId: real.subscriberId },
          phantoms: phantoms.map((p) => ({ _id: p._id, subscriberId: p.subscriberId })),
        });
      }

      this.logger.debug(`Resolved ${platform} phone ${platformUserId} → subscriber ${real.subscriberId}`);

      return { outcome: 'resolved', subscriberId: real.subscriberId };
    }

    if (phantoms.length > 1) {
      this.logger.warn(
        `Multiple auto-provisioned subscribers (${phantoms.length}) share phone ${platformUserId} in environment ${environmentId} - using first match`
      );
    }

    const phantom = phantoms[0];
    this.logger.debug(
      `Resolved ${platform} phone ${platformUserId} → auto-provisioned subscriber ${phantom.subscriberId}`
    );

    return { outcome: 'resolved', subscriberId: phantom.subscriberId };
  }

  private async resolveAgentProvisionedEmailSubscriber(params: {
    environmentId: string;
    organizationId: string;
    email: string;
  }): Promise<string | null> {
    const { environmentId, organizationId, email } = params;

    const matches = await this.subscriberRepository.find(
      {
        _environmentId: environmentId,
        _organizationId: organizationId,
        email: { $regex: new RegExp(`^${escapeRegExp(email)}$`, 'i') },
        [`data.${AGENT_PROVISION_DATA_KEYS.source}`]: AGENT_PLATFORM_PROVISION_SOURCE,
      },
      'subscriberId',
      { limit: 2 }
    );

    if (matches.length > 1) {
      this.logger.warn(
        `Multiple agent-provisioned subscribers (${matches.length}) share email ${email} in environment ${environmentId} — using first match`
      );
    }

    const subscriber = matches[0];

    if (subscriber) {
      this.logger.debug(`Resolved agent-provisioned email ${email} → subscriber ${subscriber.subscriberId}`);

      return subscriber.subscriberId;
    }

    this.logger.debug(`No agent-provisioned subscriber found for email ${email}`);

    return null;
  }

  /**
   * A claimed org can mail an address it has only declared. That contact has no
   * `Subscriber.email`, so an authenticated reply has to resolve through the
   * contact or it lands on a different person and the question never settles.
   */
  private async resolveHumanContactEmail(params: {
    environmentId: string;
    organizationId: string;
    agentIdentifier?: string;
    email: string;
  }): Promise<string | null> {
    if (!params.agentIdentifier) {
      return null;
    }

    const agent = await this.agentRepository.findOne(
      {
        identifier: params.agentIdentifier,
        _environmentId: params.environmentId,
        _organizationId: params.organizationId,
      },
      ['_id']
    );
    if (!agent) {
      return null;
    }

    const matches = await this.humanContactRepository.findContactsByEmailAddress(
      params.environmentId,
      agent._id,
      params.email
    );
    const subscriberIds = [...new Set(matches.map((match) => match.subscriberId))];
    if (subscriberIds.length !== 1) {
      if (subscriberIds.length > 1) {
        this.logger.warn(
          `Email ${params.email} is stored for more than one human contact in environment ${params.environmentId} — not resolving a reply to it`
        );
      }

      return null;
    }

    return subscriberIds[0];
  }

  private async resolveEmailSubscriber(params: {
    environmentId: string;
    organizationId: string;
    platformUserId: string;
    agentIdentifier?: string;
  }): Promise<SubscriberResolution> {
    const { environmentId, organizationId, platformUserId } = params;
    const email = normalizeEmailForLookup(platformUserId);

    if (!isValidEmailForLookup(email)) {
      this.logger.debug(`Skipping email subscriber lookup for invalid address "${platformUserId}"`);

      return { outcome: 'invalid_identity' };
    }

    const matches = await this.subscriberRepository.findByEmail(environmentId, organizationId, email);

    if (matches.length === 0) {
      const contactId = await this.resolveHumanContactEmail({
        environmentId,
        organizationId,
        agentIdentifier: params.agentIdentifier,
        email,
      });
      if (contactId) {
        this.logger.debug(`Resolved email ${email} → human contact ${contactId}`);

        return { outcome: 'resolved', subscriberId: contactId };
      }

      this.logger.debug(`No subscriber found for email ${email}`);

      return { outcome: 'not_found' };
    }

    // Partition matches into real (customer-created) vs auto-provisioned
    // "phantom" subscribers. A real subscriber always wins over a phantom so an
    // end user who signed up through the customer's app keeps their own identity
    // and history rather than fragmenting onto the address-derived phantom.
    const phantoms = matches.filter(isAgentProvisionedSubscriber);
    const realSubscribers = matches.filter((m) => !isAgentProvisionedSubscriber(m));

    if (realSubscribers.length > 0) {
      const real = realSubscribers[0];

      if (realSubscribers.length > 1) {
        this.logger.warn(
          `Multiple customer-created subscribers (${realSubscribers.length}) share email ${email} in environment ${environmentId} — using first match`
        );
      }

      // Lazy adoption: fold any phantom(s) that share this address into the real
      // subscriber so their conversations and tool grants follow the surviving
      // identity. Best-effort and idempotent — never throws, so a merge hiccup
      // can't block the inbound turn (it retries on the next email).
      if (phantoms.length > 0) {
        await this.adoptionService.adoptPhantomsInto({
          environmentId,
          organizationId,
          real: { _id: real._id, subscriberId: real.subscriberId },
          phantoms: phantoms.map((p) => ({ _id: p._id, subscriberId: p.subscriberId })),
        });
      }

      this.logger.debug(`Resolved email ${email} → subscriber ${real.subscriberId}`);

      return { outcome: 'resolved', subscriberId: real.subscriberId };
    }

    // Only phantom(s) exist — no customer-created subscriber yet. Resolve to the
    // phantom so the open-access agent keeps replying under the same identity.
    if (phantoms.length > 1) {
      this.logger.warn(
        `Multiple auto-provisioned subscribers (${phantoms.length}) share email ${email} in environment ${environmentId} — using first match`
      );
    }

    const phantom = phantoms[0];
    this.logger.debug(`Resolved email ${email} → auto-provisioned subscriber ${phantom.subscriberId}`);

    return { outcome: 'resolved', subscriberId: phantom.subscriberId };
  }

  private async provisionSubscriberAndEndpoint(params: ResolveOrProvisionParams): Promise<string> {
    if (!isAutoProvisionPlatform(params.platform)) {
      throw new Error(`No endpoint config for auto-provision platform "${params.platform}"`);
    }

    const endpointConfig = getAutoProvisionEndpointConfig(params.platform);

    /**
     * Deterministic subscriberId derived from the platform identity tuple
     * keeps `createOrUpdateSubscriber` idempotent across retries — any
     * race-loser, transient error, or redelivered webhook lands on the
     * same `Subscriber` row instead of leaving orphan rows. The Subscriber
     * upsert runs first; the ChannelEndpoint write is gated by the partial
     * unique index, and on E11000 we read back the winner row, unless that
     * row links the user in another customer's workspace.
     */
    const identity = {
      _environmentId: params.environmentId,
      _organizationId: params.organizationId,
      integrationIdentifier: params.integrationIdentifier,
      type: endpointConfig.endpointType,
      endpointField: endpointConfig.identityField,
      endpointValue: params.platformUserId,
    };
    const connection = await this.findWorkspaceConnection(params);
    const hasOwnId = !!connection || (await this.needsOwnWorkspaceId(params, identity));
    const subscriberId = buildPlatformSubscriberId({
      organizationId: params.organizationId,
      integrationIdentifier: params.integrationIdentifier,
      platform: params.platform,
      platformUserId: params.platformUserId,
      workspaceId: hasOwnId ? params.inboundWorkspaceId : undefined,
    });
    const isNew = await this.createSubscriberIfMissing(params, subscriberId);

    /*
     * Only MS Teams endpoints carry a tenantId (the user's Azure AD tenant). Adding it to other
     * platform endpoints (e.g. Slack) would fail their strict endpoint validators, so it is gated
     * on the Teams endpoint type and the tenant being present.
     */
    const endpointType = endpointConfig.endpointType;
    const endpoint = buildAutoProvisionEndpoint(
      endpointType,
      params.platformUserId,
      params.platformTenantId ?? undefined
    );

    try {
      await this.createChannelEndpoint.execute(
        CreateChannelEndpointCommand.create({
          environmentId: params.environmentId,
          organizationId: params.organizationId,
          integrationIdentifier: params.integrationIdentifier,
          connectionIdentifier: connection?.identifier,
          subscriberId,
          type: endpointType,
          endpoint,
          // platformUserId is taken from the authenticated inbound webhook turn.
          platformIdentityVerified: true,
        })
      );
    } catch (err) {
      if (!isDuplicateKeyError(err)) {
        if (isNew) {
          await this.rollbackAutoProvisionedSubscriber(params.environmentId, subscriberId, err);
        }

        throw err;
      }

      const winner = await this.channelEndpointRepository.findByPlatformIdentity(identity);

      if (!winner) {
        // Duplicate key fired but no winning row visible — pathological
        // partial-index edge or transient read; surface the original error.
        throw err;
      }

      if (await this.isHeldByOtherWorkspace(winner, params.inboundWorkspaceId)) {
        // Linked there only just now: start again, to get an id of this workspace's own.
        return hasOwnId ? subscriberId : this.provisionSubscriberAndEndpoint(params);
      }

      this.logger.debug(
        `Auto-provision race loser converged on existing ChannelEndpoint for ${params.platform}:${params.platformUserId} (subscriberId=${winner.subscriberId})`
      );

      return winner.subscriberId;
    }

    this.analyticsService.track('[Agent Platform] - Subscriber auto-provisioned', params.organizationId, {
      _organization: params.organizationId,
      environmentId: params.environmentId,
      platform: params.platform,
      agentIdentifier: params.agentIdentifier,
      subscriberId,
    });

    this.logger.debug(
      `Auto-provisioned subscriber ${subscriberId} for ${params.platform}:${params.platformUserId} in org ${params.organizationId}`
    );

    return subscriberId;
  }

  /**
   * Creates the provisioned subscriber, and says whether it did. One provisioned before and unlinked since is kept as
   * is: the upsert would replace all of its `data`.
   */
  private async createSubscriberIfMissing(params: ResolveOrProvisionParams, subscriberId: string): Promise<boolean> {
    if (await this.subscriberRepository.findBySubscriberId(params.environmentId, subscriberId)) {
      return false;
    }

    const firstName = params.authorFullName?.trim() || params.authorUserName?.trim() || undefined;

    await this.createOrUpdateSubscriber.execute(
      CreateOrUpdateSubscriberCommand.create({
        environmentId: params.environmentId,
        organizationId: params.organizationId,
        subscriberId,
        ...(firstName ? { firstName } : {}),
        data: {
          [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE,
          [AGENT_PROVISION_DATA_KEYS.platform]: params.platform,
          [AGENT_PROVISION_DATA_KEYS.platformUserId]: params.platformUserId,
          [AGENT_PROVISION_DATA_KEYS.agentIdentifier]: params.agentIdentifier,
          [AGENT_PROVISION_DATA_KEYS.firstSeenAt]: new Date().toISOString(),
        },
      })
    );

    return true;
  }

  /**
   * Whether a user of a workspace with no connection gets the id `resolveWorkspaceProvisionedSubscriber` looks for:
   * another workspace holds their link, or held it when they were first provisioned here.
   */
  private async needsOwnWorkspaceId(
    params: ResolveOrProvisionParams,
    identity: Parameters<ChannelEndpointRepository['findByPlatformIdentity']>[0]
  ): Promise<boolean> {
    if (!params.inboundWorkspaceId) {
      return false;
    }

    const endpoint = await this.channelEndpointRepository.findByPlatformIdentity(identity);
    if (await this.isHeldByOtherWorkspace(endpoint, params.inboundWorkspaceId)) {
      return true;
    }

    const provisioned = await this.resolveWorkspaceProvisionedSubscriber(params, params.inboundWorkspaceId);

    return provisioned.outcome === 'resolved';
  }

  /**
   * The newest connection of the workspace the turn happened in, so the new link is tied to that workspace and to the
   * connection the inbound context picks for an unlinked user.
   */
  private async findWorkspaceConnection(params: ResolveOrProvisionParams) {
    if (!params.inboundWorkspaceId) {
      return null;
    }

    return this.channelConnectionRepository.findOne(
      {
        _environmentId: params.environmentId,
        _organizationId: params.organizationId,
        integrationIdentifier: params.integrationIdentifier,
        'workspace.id': params.inboundWorkspaceId,
      },
      ['identifier'],
      { query: { sort: NEWEST_WORKSPACE_CONNECTION_FIRST } }
    );
  }

  /**
   * Drops the Subscriber upserted above when ChannelEndpoint creation fails for
   * a reason other than E11000, so we are not left with a provisioned
   * Subscriber row that has no platform link.
   */
  private async rollbackAutoProvisionedSubscriber(
    environmentId: string,
    subscriberId: string,
    cause: unknown
  ): Promise<void> {
    try {
      await this.subscriberRepository.delete({
        _environmentId: environmentId,
        subscriberId,
        [`data.${AGENT_PROVISION_DATA_KEYS.source}`]: AGENT_PLATFORM_PROVISION_SOURCE,
      });
    } catch (deleteErr) {
      this.logger.warn(
        deleteErr,
        `Failed to roll back auto-provisioned subscriber ${subscriberId} after ChannelEndpoint error`
      );

      return;
    }

    this.logger.debug(
      `Rolled back auto-provisioned subscriber ${subscriberId} after ChannelEndpoint failure: ${cause instanceof Error ? cause.message : String(cause)}`
    );
  }
}

/** Prefix for auto-provisioned subscriberIds. Informational only — branch on `__novu_source`, not this prefix. */
const AUTO_PROVISIONED_SUBSCRIBER_ID_PREFIX = 'sub_ap_';

/** Teams tenant ids are GUIDs, which compare without case. */
function isSameWorkspace(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when a subscriber was auto-created from an inbound platform message
 * (identified by the `__novu_source` provenance marker on `Subscriber.data`)
 * rather than by the customer's API/dashboard. Used to prefer real subscribers
 * over phantoms and to target phantoms for adoption.
 */
export function isAgentProvisionedSubscriber(subscriber: Pick<SubscriberEntity, 'data'>): boolean {
  return subscriber.data?.[AGENT_PROVISION_DATA_KEYS.source] === AGENT_PLATFORM_PROVISION_SOURCE;
}

function openAccessIdentityProvisionMeta(
  platform:
    | AgentPlatformEnum.EMAIL
    | AgentPlatformEnum.WHATSAPP
    | AgentPlatformEnum.SENDBLUE
    | AgentPlatformEnum.PHOTON_IMESSAGE
): { label: string; operation: string } {
  switch (platform) {
    case AgentPlatformEnum.EMAIL:
      return { label: 'email', operation: 'provision-open-access-email-subscriber' };
    case AgentPlatformEnum.SENDBLUE:
      return { label: 'Sendblue', operation: 'provision-open-access-sendblue-subscriber' };
    case AgentPlatformEnum.PHOTON_IMESSAGE:
      return { label: 'Photon', operation: 'provision-open-access-photon-imessage-subscriber' };
    case AgentPlatformEnum.WHATSAPP:
      return { label: 'WhatsApp', operation: 'provision-open-access-whatsapp-subscriber' };
    default: {
      const _exhaustive: never = platform;

      throw new Error(`Unhandled open-access identity platform "${_exhaustive}"`);
    }
  }
}

/**
 * Deterministic auto-provisioned subscriberId: `sub_ap_` + 12 base64url chars from
 * a SHA-256 of the platform-identity tuple. ≈ 72 bits of entropy — collision-safe
 * within an environment against customer-created subscriberIds. The prefix is for
 * human readability only; provenance is `data.__novu_source`.
 */
function buildPlatformSubscriberId(params: {
  organizationId: string;
  integrationIdentifier: string;
  platform: AgentPlatformEnum;
  platformUserId: string;
  /** Set when the workspace has a connection or another one holds the user's link. Ids made without it must not change. */
  workspaceId?: string;
}): string {
  const identity = `${params.organizationId}:${params.integrationIdentifier}:${params.platform}:${params.platformUserId}`;
  const fingerprint = createHash('sha256')
    .update(params.workspaceId ? `${identity}:${params.workspaceId}` : identity)
    .digest('base64url');

  return `${AUTO_PROVISIONED_SUBSCRIBER_ID_PREFIX}${fingerprint.slice(0, 12)}`;
}

function buildAutoProvisionEndpoint(
  endpointType: AutoProvisionEndpointType,
  platformUserId: string,
  platformTenantId?: string
): ChannelEndpointByType[AutoProvisionEndpointType] {
  switch (endpointType) {
    case ENDPOINT_TYPES.TELEGRAM_CHAT:
      return { chatId: platformUserId };
    case ENDPOINT_TYPES.MS_TEAMS_USER:
      return platformTenantId ? { userId: platformUserId, tenantId: platformTenantId } : { userId: platformUserId };
    case ENDPOINT_TYPES.SLACK_USER:
      return { userId: platformUserId };
    default: {
      const _exhaustive: never = endpointType;

      throw new Error(`Unhandled auto-provision endpoint type "${_exhaustive}"`);
    }
  }
}
