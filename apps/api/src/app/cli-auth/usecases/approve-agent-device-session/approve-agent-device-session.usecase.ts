import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, buildSlug, FeatureFlagsService, shortenEnvironmentName } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import {
  AuditActionEnum,
  AuditResourceTypeEnum,
  CLI_DEVICE_SESSION_NAME_AGENT_SETUP,
  EnvironmentEnum,
  FeatureFlagsKeysEnum,
  isDevelopmentEnvironment,
  ShortIsPrefixEnum,
} from '@novu/shared';

import { CliDeviceSessionNotFoundError, CliDeviceSessionService } from '../../services/cli-device-session.service';
import { isAgentAuthEnabled, mintAgentToken } from '../../utils/agent-token';
import { ApproveAgentDeviceSessionCommand } from './approve-agent-device-session.command';

/** Approved, expired and never-issued codes all look the same from here, as do codes of another CLI. */
export const AGENT_SESSION_NOT_FOUND_MESSAGE = 'No agent sign-in is waiting for this code. Start setup again.';

/**
 * A signed-in member lets the coding agent that showed them this code act for them. The agent's CLI then
 * collects a token for the member's organization and its Development environment, never an API key.
 */
@Injectable()
export class ApproveAgentDeviceSession {
  constructor(
    private readonly cliDeviceSessionService: CliDeviceSessionService,
    private readonly environmentRepository: EnvironmentRepository,
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: ApproveAgentDeviceSessionCommand): Promise<{ ok: true }> {
    await this.assertAvailableFor(command);

    const pending = await this.cliDeviceSessionService.getPendingByUserCode(command.userCode);
    if (pending?.name !== CLI_DEVICE_SESSION_NAME_AGENT_SETUP) {
      throw new NotFoundException(AGENT_SESSION_NOT_FOUND_MESSAGE);
    }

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

    try {
      await this.cliDeviceSessionService.approve({
        deviceCode: pending.deviceCode,
        approvedByUserId: command.userId,
        credential: token,
        environmentId: environment._id,
        environmentSlug: buildSlug(
          shortenEnvironmentName(environment.name),
          ShortIsPrefixEnum.ENVIRONMENT,
          environment._id
        ),
        environmentName: environment.name ?? null,
        organizationId: command.organizationId,
        user: {
          id: command.userId,
          email: command.userEmail ?? null,
          firstName: command.userFirstName ?? null,
          lastName: command.userLastName ?? null,
        },
      });
    } catch (error) {
      if (error instanceof CliDeviceSessionNotFoundError) {
        throw new NotFoundException(AGENT_SESSION_NOT_FOUND_MESSAGE);
      }

      throw error;
    }

    // The device code lets the CLI collect the token, so the event keeps only its hash. The token is never kept.
    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.CLI_LOGIN_APPROVED,
      environmentId: environment._id,
      resource: {
        type: AuditResourceTypeEnum.CLI_LOGIN,
        id: createHash('sha256').update(pending.deviceCode).digest('hex'),
        name: pending.machineName ?? 'Coding agent',
      },
      details: { credential: 'agent token', expiresAt: token.accessTokenExpiresAt },
    }));

    return { ok: true };
  }

  /** Off deployments and organizations without agent setup answer as if the code didn't exist. */
  private async assertAvailableFor(command: ApproveAgentDeviceSessionCommand): Promise<void> {
    const isEnabled =
      isAgentAuthEnabled() &&
      (await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_AGENT_SETUP_ONBOARDING_ENABLED,
        defaultValue: false,
        organization: { _id: command.organizationId },
        user: { _id: command.userId },
      }));

    if (!isEnabled) {
      throw new NotFoundException(AGENT_SESSION_NOT_FOUND_MESSAGE);
    }
  }
}
