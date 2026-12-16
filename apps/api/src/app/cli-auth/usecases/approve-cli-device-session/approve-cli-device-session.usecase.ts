import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, buildSlug, shortenEnvironmentName } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, ShortIsPrefixEnum } from '@novu/shared';

import { apiKeyDisplayName } from '../../../environments-v1/usecases/api-key-audit';
import { CliDeviceSessionNotFoundError, CliDeviceSessionService } from '../../services/cli-device-session.service';
import { ApproveCliDeviceSessionCommand } from './approve-cli-device-session.command';

@Injectable()
export class ApproveCliDeviceSession {
  constructor(
    private readonly cliDeviceSessionService: CliDeviceSessionService,
    private readonly environmentRepository: EnvironmentRepository,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: ApproveCliDeviceSessionCommand): Promise<{ ok: true }> {
    const environment = await this.environmentRepository.findOne({
      _id: command.environmentId,
      _organizationId: command.organizationId,
    });

    if (!environment) {
      throw new NotFoundException('Environment not found');
    }

    const hashedApiKey = createHash('sha256').update(command.apiKey).digest('hex');
    const keyEnvironment = await this.environmentRepository.findByApiKey({ hash: hashedApiKey });

    if (!keyEnvironment || keyEnvironment._id !== environment._id) {
      throw new BadRequestException('Invalid API key for the selected environment');
    }

    let session: { name?: string; machineName?: string };

    try {
      session = await this.cliDeviceSessionService.approve({
        deviceCode: command.deviceCode,
        approvedByUserId: command.userId,
        credential: { apiKey: command.apiKey },
        environmentId: environment._id,
        environmentSlug: buildSlug(
          shortenEnvironmentName(environment.name),
          ShortIsPrefixEnum.ENVIRONMENT,
          environment._id
        ),
        environmentName: environment.name ?? null,
        organizationId: environment._organizationId,
        user: {
          id: command.userId,
          email: command.userEmail ?? null,
          firstName: command.userFirstName ?? null,
          lastName: command.userLastName ?? null,
        },
        approvalHoldId: command.approvalHoldId,
      });
    } catch (error) {
      if (error instanceof CliDeviceSessionNotFoundError) {
        throw new NotFoundException(error.message);
      }

      throw error;
    }

    // The device code lets the CLI collect the key, so the event keeps only its hash.
    await this.auditLogService.record(environment._organizationId, () => ({
      action: AuditActionEnum.CLI_LOGIN_APPROVED,
      environmentId: environment._id,
      resource: {
        type: AuditResourceTypeEnum.CLI_LOGIN,
        id: createHash('sha256').update(command.deviceCode).digest('hex'),
        name: session.machineName ?? session.name ?? 'CLI',
      },
      details: { secretKey: apiKeyDisplayName(command.apiKey) },
    }));

    return { ok: true };
  }
}
