import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, PinoLogger, SubscriberTokensRequirement } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, isSubscriberTokensLocked } from '@novu/shared';
import { SubscriberTokensSettingResponseDto } from '../../dtos/subscriber-tokens-setting.dto';
import { environmentResource } from '../environment-audit';
import { UpdateSubscriberTokensSettingCommand } from './update-subscriber-tokens-setting.command';

@Injectable()
export class UpdateSubscriberTokensSetting {
  constructor(
    private environmentRepository: EnvironmentRepository,
    private subscriberTokensRequirement: SubscriberTokensRequirement,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: UpdateSubscriberTokensSettingCommand): Promise<SubscriberTokensSettingResponseDto> {
    const scope = { _id: command.environmentId, _organizationId: command.organizationId };
    const previous = await this.environmentRepository.findOne(scope, '_id name subscriberTokens');

    if (!previous) {
      throw new NotFoundException(`Environment ${command.environmentId} not found`);
    }

    const previousRequiredAt = previous.subscriberTokens?.requiredAt;
    let requiredAt: Date | undefined;
    let lockedAt: Date | undefined;
    let changed: boolean;

    if (command.required) {
      // Only an environment that is still off gets a timestamp, so repeated or concurrent turn-ons keep the first one.
      const turnedOn = await this.environmentRepository.findOneAndUpdate(
        { ...scope, 'subscriberTokens.requiredAt': { $exists: false } },
        { $set: { 'subscriberTokens.requiredAt': new Date() } },
        { new: true, projection: { subscriberTokens: 1 } }
      );
      // A null result means it was already on, possibly set by a concurrent request after the read above.
      const current = turnedOn ?? (await this.environmentRepository.findOne(scope, 'subscriberTokens'));
      requiredAt = current?.subscriberTokens?.requiredAt;
      lockedAt = current?.subscriberTokens?.lockedAt;
      changed = Boolean(turnedOn);
    } else {
      // Only Novu support may remove a lock; the filter keeps a lock set after the read above too.
      const { modified } = await this.environmentRepository.update(
        {
          ...scope,
          subscriberTokens: { $exists: true },
          ...(!command.impersonatorId && { 'subscriberTokens.lockedAt': { $exists: false } }),
        },
        { $unset: { subscriberTokens: '' } }
      );
      changed = modified > 0;

      if (!changed && !command.impersonatorId) {
        const current = await this.environmentRepository.findOne(scope, 'subscriberTokens');
        if (isSubscriberTokensLocked(current)) {
          throw subscriberTokensLockedError();
        }
      }
    }

    this.subscriberTokensRequirement.invalidate({
      organizationId: command.organizationId,
      environmentId: command.environmentId,
    });

    if (changed) {
      await this.auditLogService.record(command.organizationId, () => ({
        action: AuditActionEnum.ENVIRONMENT_UPDATED,
        environmentId: command.environmentId,
        resource: environmentResource(previous),
        before: {
          subscriberTokensRequired: Boolean(previousRequiredAt),
          subscriberTokensLocked: isSubscriberTokensLocked(previous),
        },
        after: { subscriberTokensRequired: command.required, subscriberTokensLocked: Boolean(lockedAt) },
      }));
    }

    this.logger.info(
      {
        event: 'environment.subscriber_tokens.updated',
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        userId: command.userId,
        impersonatorId: command.impersonatorId,
        required: command.required,
        changed,
        requiredAt: requiredAt ?? null,
        previousRequiredAt: previousRequiredAt ?? null,
      },
      'Updated the require signed subscriber tokens setting'
    );

    return { required: command.required, requiredAt, lockedAt };
  }
}

function subscriberTokensLockedError(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    error: 'subscriber_tokens_locked',
    message:
      'This Production environment was created with signed subscriber tokens required, so they cannot be turned off. Contact Novu support if you need them off.',
  });
}
