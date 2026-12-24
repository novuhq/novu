import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { BaseRepository, EnvironmentEntity, EnvironmentRepository } from '@novu/dal';
import { EnvironmentEnum, UserSessionData } from '@novu/shared';
import { isEnvironmentScopedAuthScheme } from '../../shared/utils/auth.utils';

export interface IEnvironmentValidationParams {
  sourceEnvironmentId: string;
  targetEnvironmentId: string;
  user: UserSessionData;
}

@Injectable()
export class EnvironmentValidationService {
  constructor(private environmentRepository: EnvironmentRepository) {}

  async validateEnvironments(
    params: IEnvironmentValidationParams
  ): Promise<{ sourceEnvironment: EnvironmentEntity; targetEnvironment: EnvironmentEntity }> {
    const { sourceEnvironmentId, targetEnvironmentId, user } = params;

    if (sourceEnvironmentId === targetEnvironmentId) {
      throw new BadRequestException('Source and target environments cannot be the same');
    }

    if (!BaseRepository.isInternalId(sourceEnvironmentId) || !BaseRepository.isInternalId(targetEnvironmentId)) {
      throw new BadRequestException('Invalid environment ID format');
    }

    try {
      const [sourceEnv, targetEnv] = await Promise.all([
        this.environmentRepository.findOne({
          _id: sourceEnvironmentId,
          _organizationId: user.organizationId,
        }),
        this.environmentRepository.findOne({
          _id: targetEnvironmentId,
          _organizationId: user.organizationId,
        }),
      ]);

      if (!sourceEnv) {
        throw new BadRequestException('Source environment not found');
      }

      if (!targetEnv) {
        throw new BadRequestException('Target environment not found');
      }

      this.assertScopedCredentialsCanSync(user, sourceEnv, targetEnv);

      return { sourceEnvironment: sourceEnv, targetEnvironment: targetEnv };
    } catch (error) {
      if (error.name === 'CastError') {
        throw new BadRequestException('Invalid environment ID format');
      }
      throw error;
    }
  }

  /**
   * An API key belongs to one environment, so it may only write to that environment: a leaked Development key must
   * never reach Production. The caller therefore authenticates with the target environment's key, which can already
   * write there, and may read from the organization's Development environment only, never from a sibling.
   */
  private assertScopedCredentialsCanSync(
    user: UserSessionData,
    sourceEnvironment: EnvironmentEntity,
    targetEnvironment: EnvironmentEntity
  ): void {
    if (!isEnvironmentScopedAuthScheme(user.scheme)) {
      return;
    }

    if (String(targetEnvironment._id) !== String(user.environmentId)) {
      throw new ForbiddenException(
        'This authentication scheme is scoped to a single environment and can only publish to or diff against its own environment. ' +
          'Use the API key of the target environment, or authenticate with a session token.'
      );
    }

    if (sourceEnvironment.name !== EnvironmentEnum.DEVELOPMENT) {
      throw new ForbiddenException(
        'This authentication scheme is scoped to a single environment and can only read from the Development environment. ' +
          'Omit sourceEnvironmentId, or authenticate with a session token.'
      );
    }
  }

  async getDevelopmentEnvironmentId(organizationId: string): Promise<string> {
    const developmentEnvironment = await this.environmentRepository.findOne({
      _organizationId: organizationId,
      name: EnvironmentEnum.DEVELOPMENT,
    });

    if (!developmentEnvironment) {
      throw new BadRequestException('Development environment not found');
    }

    return developmentEnvironment._id;
  }
}
