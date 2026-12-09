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
import { PlatformEventsAccess, platformEventsIneligibleReason } from '../platform-events-access.service';
import type { PlatformApiProxyRequestDto, PlatformApiProxyResponseDto } from './platform-api.dto';
import {
  type PlatformApiOutcome,
  type PlatformApiTarget,
  platformApiStrategyFor,
  resolvePlatformApiUrl,
} from './platform-api.strategies';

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

/** What the proxy learned about a call, for its API Logs row. Filled as the call goes; read once it ends. */
export interface PlatformApiCallInfo {
  platform?: AgentPlatformEnum;
  platformStatus?: number;
  outcome?: PlatformApiOutcome;
  /** The platform did not answer, or did not answer in time. */
  timedOut?: boolean;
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

class ResponseTooLargeError extends Error {}

/** Reads the body as it streams in and stops as soon as it passes the cap, so a large reply is never buffered whole. */
async function readCapped(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new ResponseTooLargeError();
  }

  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    received += value.byteLength;
    if (received > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new ResponseTooLargeError();
    }

    chunks.push(value);
  }

  return Buffer.concat(chunks).toString('utf8');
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
    private readonly platformEventsAccess: PlatformEventsAccess
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async call(
    scope: PlatformApiScope,
    request: PlatformApiProxyRequestDto,
    info: PlatformApiCallInfo = {}
  ): Promise<PlatformApiProxyResponseDto> {
    const { platform, agentId } = await this.resolveScope(scope);
    info.platform = platform;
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
    let text: string;
    try {
      // The timeout covers reading the body too: a platform that sends headers and then stalls is still a timeout.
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
      // Before the body: an oversized or stalled body still shows what the platform answered.
      info.platformStatus = response.status;
      text = await readCapped(response);
    } catch (err) {
      if (err instanceof ResponseTooLargeError) {
        throw new UnprocessableEntityException('The platform response is larger than 5 MB.');
      }

      info.timedOut = true;
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err), agentId, platform, path: url.pathname },
        'Platform API call failed'
      );
      throw new UnprocessableEntityException('The platform did not answer in time.');
    }

    let parsed: unknown = text;
    if ((response.headers.get('content-type') ?? '').includes('json')) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    const outcome = strategy.outcomeOf(parsed);
    info.outcome = outcome;

    this.logCall(scope, {
      agentId,
      platform,
      method: request.method,
      path: url.pathname,
      status: response.status,
      outcome,
      latencyMs: Date.now() - startedAt,
    });

    return { status: response.status, headers: pickResponseHeaders(response.headers), body: parsed };
  }

  /** A call the platform rejected (`ok: false`, often inside an HTTP 200) is a warning. */
  private logCall(
    scope: PlatformApiScope,
    call: {
      agentId: string;
      platform: AgentPlatformEnum;
      method: string;
      path: string;
      status: number;
      outcome: PlatformApiOutcome;
      latencyMs: number;
    }
  ): void {
    const { outcome, ...fields } = call;

    this.logger[outcome.ok === false ? 'warn' : 'info'](
      {
        ...fields,
        integrationIdentifier: scope.integrationIdentifier,
        environmentId: scope.environmentId,
        platformOk: outcome.ok,
        platformError: outcome.error,
        platformWarning: outcome.warning,
      },
      'Platform API call'
    );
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
