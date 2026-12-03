import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PinoLogger } from '@novu/application-generic';
import { AgentIntegrationRepository, AgentRepository, IntegrationRepository } from '@novu/dal';
import { isKeylessOrganization } from '../../../../keyless/keyless-organization.helpers';
import { AgentConfigResolver } from '../../../channels/agent-config-resolver.service';
import { AgentPlatformEnum } from '../../../shared/enums/agent-platform.enum';
import { resolveAgentPlatform } from '../../../shared/util/provider-to-platform';
import { AgentSubscriberResolver } from '../../conversation/agent-subscriber-resolver.service';
import { PlatformEventsAccess, platformEventsIneligibleReason } from '../platform-events-access.service';
import type { PlatformApiProxyRequestDto, PlatformApiProxyResponseDto } from './platform-api.dto';
import { type PlatformApiTarget, platformApiStrategyFor, resolvePlatformApiUrl } from './platform-api.strategies';

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'retry-after'];

export interface PlatformApiScope {
  environmentId: string;
  organizationId: string;
  agentIdentifier: string;
  integrationIdentifier: string;
}

interface ResolvedScope {
  platform: AgentPlatformEnum;
  agentId: string;
}

function pickResponseHeaders(headers: Headers): Record<string, string> {
  const picked: Record<string, string> = {};
  headers.forEach((value, key) => {
    const name = key.toLowerCase();
    if (FORWARDED_RESPONSE_HEADERS.includes(name) || name.startsWith('x-ratelimit-')) {
      picked[name] = value;
    }
  });

  return picked;
}

async function readCapped(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_RESPONSE_BYTES) {
    throw new UnprocessableEntityException('The platform response is larger than 5 MB.');
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_RESPONSE_BYTES) {
    throw new UnprocessableEntityException('The platform response is larger than 5 MB.');
  }

  return buffer.toString('utf8');
}

/**
 * Calls a platform's own API for an agent integration, with the credentials Novu holds. The customer chooses the
 * path; the host, the credentials and the blocklist are Novu's. Bodies are never logged.
 */
@Injectable()
export class PlatformApiProxyService {
  constructor(
    private readonly logger: PinoLogger,
    private readonly agentRepository: AgentRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly agentConfigResolver: AgentConfigResolver,
    private readonly subscriberResolver: AgentSubscriberResolver,
    private readonly platformEventsAccess: PlatformEventsAccess
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async call(scope: PlatformApiScope, request: PlatformApiProxyRequestDto): Promise<PlatformApiProxyResponseDto> {
    const { platform, agentId } = await this.resolveScope(scope);
    const strategy = platformApiStrategyFor(platform);
    if (!strategy) {
      throw new UnprocessableEntityException(`The platform API proxy does not support ${platform} yet.`);
    }

    const blocked = strategy.blockedReason(request.method, request.path);
    if (blocked) {
      throw new ForbiddenException(blocked);
    }

    const url = resolvePlatformApiUrl(strategy, request.path, request.query);
    if (!url) {
      throw new UnprocessableEntityException(`\`path\` is not a ${platform} API path (e.g. \`/chat.unfurl\`).`);
    }

    const body = request.body === undefined || request.method === 'GET' ? undefined : JSON.stringify(request.body);
    if (body && Buffer.byteLength(body) > MAX_REQUEST_BYTES) {
      throw new PayloadTooLargeException('The request body is larger than 1 MB.');
    }

    const target: PlatformApiTarget = {
      environmentId: scope.environmentId,
      organizationId: scope.organizationId,
      integrationIdentifier: scope.integrationIdentifier,
      workspaceId: request.workspaceId,
    };
    const authHeaders = await strategy.authorize(target, (t) =>
      this.agentConfigResolver.resolveSlackBotToken(
        t.environmentId,
        t.organizationId,
        t.integrationIdentifier,
        t.workspaceId
      )
    );
    if (!authHeaders) {
      throw new UnprocessableEntityException(
        request.workspaceId
          ? `No installation with a bot token was found for workspace ${request.workspaceId}.`
          : 'No installation with a bot token was found for this integration.'
      );
    }

    const startedAt = Date.now();
    let response: Response;
    try {
      response = await fetch(url, {
        method: request.method,
        headers: {
          ...authHeaders,
          ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err), agentId, platform, path: url.pathname },
        'Platform API call failed'
      );
      throw new UnprocessableEntityException('The platform did not answer in time.');
    }

    const text = await readCapped(response);
    let parsed: unknown = text;
    if ((response.headers.get('content-type') ?? '').includes('json')) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    this.logger.info(
      {
        agentId,
        integrationIdentifier: scope.integrationIdentifier,
        environmentId: scope.environmentId,
        platform,
        method: request.method,
        path: url.pathname,
        status: response.status,
        latencyMs: Date.now() - startedAt,
      },
      'Platform API call'
    );

    return { status: response.status, headers: pickResponseHeaders(response.headers), body: parsed };
  }

  async resolveSubscriber(scope: PlatformApiScope, platformUserId: string): Promise<{ subscriberId: string }> {
    const { platform } = await this.resolveScope(scope);
    const resolution = await this.subscriberResolver.resolveSubscriber({
      environmentId: scope.environmentId,
      organizationId: scope.organizationId,
      platform,
      platformUserId,
      integrationIdentifier: scope.integrationIdentifier,
    });

    if (resolution.outcome !== 'resolved' || !('subscriberId' in resolution) || !resolution.subscriberId) {
      throw new NotFoundException('No subscriber is linked to this platform user.');
    }

    return { subscriberId: resolution.subscriberId };
  }

  /** The agent, its link to the integration, and whether this integration may use the proxy. */
  private async resolveScope(scope: PlatformApiScope): Promise<ResolvedScope> {
    const agent = (await this.agentRepository.findOne(
      {
        identifier: scope.agentIdentifier,
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
      },
      ['_id', 'runtime', 'managedRuntime']
    )) as { _id: string; runtime?: string; managedRuntime?: unknown } | null;
    if (!agent) {
      throw new NotFoundException(`Agent "${scope.agentIdentifier}" was not found.`);
    }

    const integration = await this.integrationRepository.findOne(
      {
        identifier: scope.integrationIdentifier,
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
      },
      '_id providerId'
    );
    if (!integration) {
      throw new NotFoundException(`Integration "${scope.integrationIdentifier}" was not found.`);
    }

    const link = await this.agentIntegrationRepository.findOne(
      {
        _agentId: agent._id,
        _integrationId: integration._id,
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
      },
      ['_id']
    );
    if (!link) {
      throw new NotFoundException(`Integration "${scope.integrationIdentifier}" is not connected to this agent.`);
    }

    const platform = resolveAgentPlatform(integration.providerId);
    if (!platform) {
      throw new UnprocessableEntityException(`Provider ${integration.providerId} is not an agent platform.`);
    }

    if (!(await this.platformEventsAccess.isEnabled(scope.organizationId, scope.environmentId))) {
      throw new ForbiddenException('Platform events are not enabled for this organization.');
    }

    const ineligible = platformEventsIneligibleReason({
      platform,
      isKeyless: isKeylessOrganization(scope.organizationId),
      isHumanRelay: agent.runtime === 'human_relay',
      isManaged: agent.runtime === 'managed' && !!agent.managedRuntime,
    });
    if (ineligible) {
      throw new ForbiddenException(ineligible);
    }

    return { platform, agentId: agent._id };
  }
}
