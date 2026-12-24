import { Injectable, NotFoundException } from '@nestjs/common';
import { decryptCredentials } from '@novu/application-generic';
import { AgentRepository, IntegrationRepository } from '@novu/dal';
import { Request as ExpressRequest } from 'express';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { resolveAgentPlatform } from '../../shared/util/provider-to-platform';
import { verifySlackWebhookBody } from './slack-webhook-verification';

interface SlackUrlVerificationPayload {
  type?: string;
  challenge?: string;
}

/** Cheap check on the parsed body, before any lookup or signature check. */
export function isSlackUrlVerificationBody(body: unknown): boolean {
  const payload = body as SlackUrlVerificationPayload | undefined;

  return payload?.type === 'url_verification' && typeof payload.challenge === 'string';
}

/**
 * Answers Slack's request URL check before the agent is resolved. Saving a request URL in the
 * Slack app settings must work before the agent is usable: publishing creates the target
 * environment's agent inactive, and the workspace may not be installed yet. The integration's
 * signing secret is enough to trust the request.
 */
@Injectable()
export class SlackUrlVerificationIngress {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly integrationRepository: IntegrationRepository
  ) {}

  /**
   * Returns the challenge to echo, or null when the target integration is not Slack or has no
   * signing secret yet, so the caller takes the normal webhook path (and its setup errors).
   */
  async handle(agentId: string, integrationIdentifier: string, req: ExpressRequest): Promise<string | null> {
    const agent = await this.agentRepository.findByIdForWebhook(agentId);
    if (!agent) {
      throw new NotFoundException(`Agent ${agentId} not found`);
    }

    const integration = await this.integrationRepository.findOne({
      _environmentId: agent._environmentId,
      _organizationId: agent._organizationId,
      identifier: integrationIdentifier,
    });
    if (!integration) {
      throw new NotFoundException(`Integration ${integrationIdentifier} not found for agent ${agentId}`);
    }

    if (resolveAgentPlatform(integration.providerId) !== AgentPlatformEnum.SLACK) {
      return null;
    }

    const { signingSecret } = decryptCredentials(integration.credentials);
    if (!signingSecret) {
      return null;
    }

    const payload = await verifySlackWebhookBody<SlackUrlVerificationPayload>(req, signingSecret);

    return payload.challenge ?? null;
  }
}
