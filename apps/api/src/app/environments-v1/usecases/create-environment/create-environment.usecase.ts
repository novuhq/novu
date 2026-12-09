import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import {
  AuditLogService,
  encryptApiKey,
  FeatureFlagsService,
  isSubscriberTokensEnabled,
  runWithoutAuditRecording,
  SYSTEM_LIMITS,
} from '@novu/application-generic';
import { EnvironmentEntity, EnvironmentRepository, NotificationGroupRepository } from '@novu/dal';
import {
  AuditActionEnum,
  EnvironmentEnum,
  EnvironmentTypeEnum,
  FeatureFlagsKeysEnum,
  PROTECTED_ENVIRONMENTS,
} from '@novu/shared';
import { createHash } from 'crypto';
import { nanoid } from 'nanoid';
import { CreateNovuIntegrationsCommand } from '../../../integrations/usecases/create-novu-integrations/create-novu-integrations.command';
import { CreateNovuIntegrations } from '../../../integrations/usecases/create-novu-integrations/create-novu-integrations.usecase';
import { CreateDefaultLayout, CreateDefaultLayoutCommand } from '../../../layouts-v1/usecases';
import { EnvironmentResponseDto } from '../../dtos/environment-response.dto';
import { environmentResource } from '../environment-audit';
import { GenerateUniqueApiKey } from '../generate-unique-api-key/generate-unique-api-key.usecase';
import { CreateEnvironmentCommand } from './create-environment.command';

@Injectable()
export class CreateEnvironment {
  constructor(
    private environmentRepository: EnvironmentRepository,
    private notificationGroupRepository: NotificationGroupRepository,
    private generateUniqueApiKey: GenerateUniqueApiKey,
    private createDefaultLayoutUsecase: CreateDefaultLayout,
    private createNovuIntegrationsUsecase: CreateNovuIntegrations,
    private featureFlagsService: FeatureFlagsService,
    private auditLogService: AuditLogService
  ) {}

  /**
   * One created environment: its first key, default layout and Novu integrations record nothing on their own. It
   * records once the environment is saved, even when that setup fails after it. The environments a new organization
   * starts with (`system`) belong to creating it, so they aren't recorded at all.
   */
  async execute(command: CreateEnvironmentCommand): Promise<EnvironmentResponseDto> {
    const saved: { environment?: EnvironmentEntity } = {};

    try {
      return await runWithoutAuditRecording(() =>
        this.create(command, (environment) => {
          saved.environment = environment;
        })
      );
    } finally {
      if (saved.environment && !command.system) {
        const { environment } = saved;

        await this.auditLogService.record(command.organizationId, () => ({
          action: AuditActionEnum.ENVIRONMENT_CREATED,
          environmentId: environment._id,
          resource: environmentResource(environment),
        }));
      }
    }
  }

  private async create(
    command: CreateEnvironmentCommand,
    onSaved: (environment: EnvironmentEntity) => void
  ): Promise<EnvironmentResponseDto> {
    if (command.returnApiKeys === undefined) {
      command.returnApiKeys = command.system === true;
    }

    const environmentCount = await this.environmentRepository.count({
      _organizationId: command.organizationId,
    });

    const maxEnvironmentCount = await this.getMaxEnvironmentCount(command.organizationId);
    if (environmentCount >= maxEnvironmentCount) {
      throw new BadRequestException(`Organization cannot have more than ${maxEnvironmentCount} environments`);
    }
    const normalizedName = command.name.trim();

    if (!command.system) {
      const { name } = command;

      if (PROTECTED_ENVIRONMENTS?.map((env) => env.toLowerCase()).includes(normalizedName.toLowerCase())) {
        throw new UnprocessableEntityException('Environment name cannot be Development or Production');
      }

      const environment = await this.environmentRepository.findOne({
        _organizationId: command.organizationId,
        name,
      });

      if (environment) {
        throw new BadRequestException('Environment name must be unique');
      }
    }

    const key = await this.generateUniqueApiKey.execute();
    const encryptedApiKey = encryptApiKey(key);
    const hashedApiKey = createHash('sha256').update(key).digest('hex');
    const color = this.getEnvironmentColor(command.name, command.color);

    if (!color) {
      throw new BadRequestException('Color property is required');
    }

    const type = await this.getEnvironmentType(command.name, command.type);
    const subscriberTokens = await this.lockedSubscriberTokens(command.organizationId, type);

    const environment = await this.environmentRepository.create({
      _organizationId: command.organizationId,
      name: normalizedName,
      identifier: nanoid(12),
      _parentId: command.parentEnvironmentId,
      color,
      type,
      ...(subscriberTokens && { subscriberTokens }),
      apiKeys: [
        {
          key: encryptedApiKey,
          _userId: command.userId,
          hash: hashedApiKey,
        },
      ],
    });

    // The environment exists now: it records, whatever happens in the setup below.
    onSaved(environment);

    if (!command.parentEnvironmentId) {
      await this.notificationGroupRepository.create({
        _environmentId: environment._id,
        _organizationId: command.organizationId,
        name: 'General',
      });

      await this.createDefaultLayoutUsecase.execute(
        CreateDefaultLayoutCommand.create({
          organizationId: command.organizationId,
          environmentId: environment._id,
          userId: command.userId,
        })
      );
    }

    if (command.parentEnvironmentId) {
      const group = await this.notificationGroupRepository.findOne({
        _organizationId: command.organizationId,
        _environmentId: command.parentEnvironmentId,
      });

      await this.notificationGroupRepository.create({
        _environmentId: environment._id,
        _organizationId: command.organizationId,
        name: group?.name,
        _parentId: group?._id,
      });
    }

    await this.createNovuIntegrationsUsecase.execute(
      CreateNovuIntegrationsCommand.create({
        environmentId: environment._id,
        organizationId: environment._organizationId,
        userId: command.userId,
        name: environment.name,
        environmentType: environment.type,
      })
    );

    return this.convertEnvironmentEntityToDto(environment, command.returnApiKeys);
  }

  private convertEnvironmentEntityToDto(environment: EnvironmentEntity, returnApiKeys: boolean) {
    const dto = new EnvironmentResponseDto();

    dto._id = environment._id;
    dto.name = environment.name;
    dto._organizationId = environment._organizationId;
    dto.identifier = environment.identifier;
    dto._parentId = environment._parentId;
    dto.type = environment.type;

    if (environment.apiKeys && environment.apiKeys.length > 0 && returnApiKeys) {
      dto.apiKeys = environment.apiKeys.map((apiKey) => ({
        key: apiKey.key,
        hash: apiKey.hash,
        _userId: apiKey._userId,
      }));
    }

    return dto;
  }

  private getEnvironmentColor(name: string, commandColor?: string): string | undefined {
    if (name === EnvironmentEnum.DEVELOPMENT) return '#ff8547';
    if (name === EnvironmentEnum.PRODUCTION) return '#7e52f4';

    return commandColor;
  }

  private async getEnvironmentType(name: string, commandType?: EnvironmentTypeEnum): Promise<EnvironmentTypeEnum> {
    if (commandType) return commandType;

    if (name === EnvironmentEnum.DEVELOPMENT) return EnvironmentTypeEnum.DEV;
    if (name === EnvironmentEnum.PRODUCTION) return EnvironmentTypeEnum.PROD;

    return EnvironmentTypeEnum.PROD;
  }

  /**
   * A Production environment created while signed subscriber tokens are on for the organization requires them from the
   * start, and only Novu support can turn that off. The flag is the general-availability switch.
   */
  private async lockedSubscriberTokens(
    organizationId: string,
    type: EnvironmentTypeEnum
  ): Promise<EnvironmentEntity['subscriberTokens']> {
    if (type !== EnvironmentTypeEnum.PROD) {
      return undefined;
    }
    if (!(await isSubscriberTokensEnabled({ featureFlagsService: this.featureFlagsService, organizationId }))) {
      return undefined;
    }
    const now = new Date();

    return { requiredAt: now, lockedAt: now };
  }

  private async getMaxEnvironmentCount(organizationId: string): Promise<number> {
    return await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.MAX_ENVIRONMENT_COUNT,
      organization: { _id: organizationId },
      defaultValue: SYSTEM_LIMITS.ENVIRONMENTS,
    });
  }
}
