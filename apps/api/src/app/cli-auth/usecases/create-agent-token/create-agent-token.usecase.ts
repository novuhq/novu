import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, FeatureFlagsService } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import {
  AuditActionEnum,
  AuditResourceTypeEnum,
  type CreateAgentTokenResponse,
  EnvironmentEnum,
  FeatureFlagsKeysEnum,
  isDevelopmentEnvironment,
} from '@novu/shared';

import { isAgentAuthEnabled, mintAgentToken } from '../../utils/agent-token';
import { CreateAgentTokenCommand } from './create-agent-token.command';

export const AGENT_SETUP_UNAVAILABLE_MESSAGE = 'Agent setup is not available for this organization.';

/**
 * A signed-in member gets a token to put in the setup prompt they copy to their coding agent. The agent's CLI
 * sends it as `Authorization: Agent <token>` and acts as the member, in their organization's Development
 * environment only, until the token expires. Each call mints a new one; nothing is stored.
 */
@Injectable()
export class CreateAgentToken {
  constructor(
    private readonly environmentRepository: EnvironmentRepository,
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: CreateAgentTokenCommand): Promise<CreateAgentTokenResponse> {
    await this.assertAvailableFor(command);

    const environment = await this.environmentRepository.findOne(
      { _organizationId: command.organizationId, name: EnvironmentEnum.DEVELOPMENT },
      '_id name type _organizationId'
    );
    // The same check the `Agent` strategy makes on every request, so a token is never minted that it refuses.
    if (!environment || !isDevelopmentEnvironment(environment)) {
      throw new NotFoundException('This organization has no Development environment');
    }

    const token = mintAgentToken({
      userId: command.userId,
      organizationId: command.organizationId,
      environmentId: environment._id,
      impersonatorId: command.impersonatorId,
    });

    // The token is a credential, so the event keeps only its hash.
    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.CLI_LOGIN_APPROVED,
      environmentId: environment._id,
      resource: {
        type: AuditResourceTypeEnum.CLI_LOGIN,
        id: createHash('sha256').update(token.accessToken).digest('hex'),
        name: 'Coding agent',
      },
      details: { credential: 'agent token', expiresAt: token.accessTokenExpiresAt },
    }));

    return { ...token, environmentId: environment._id, organizationId: command.organizationId };
  }

  /** Off deployments and organizations without agent setup get the same answer. */
  private async assertAvailableFor(command: CreateAgentTokenCommand): Promise<void> {
    const isEnabled =
      isAgentAuthEnabled() &&
      (await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_AGENT_SETUP_ONBOARDING_ENABLED,
        defaultValue: false,
        organization: { _id: command.organizationId },
        user: { _id: command.userId },
      }));

    if (!isEnabled) {
      throw new NotFoundException(AGENT_SETUP_UNAVAILABLE_MESSAGE);
    }
  }
}
