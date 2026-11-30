import { BadRequestException, forwardRef, Inject, Injectable } from '@nestjs/common';
import { IntegrationEntity, IntegrationRepository, SubscriberEntity, SubscriberRepository } from '@novu/dal';
import { FeatureFlagsKeysEnum, IChannelSettings } from '@novu/shared';
import {
  assertSafeOutboundUrl,
  normalizeOutboundHttpUrl,
  resolvePublicAddresses,
  SsrfBlockedError,
} from '@novu/shared/utils/ssrf-url-validation';
import { isEqual } from 'lodash';
import { buildSubscriberKey, InvalidateCacheService } from '../../../services';
import { FeatureFlagsService } from '../../../services/feature-flags';
import { SYSTEM_LIMITS } from '../../../services/resource-validator.service';
import { UpdateSubscriberChannelCommand } from './update-subscriber-channel.command';

@Injectable()
export class UpdateSubscriberChannel {
  constructor(
    @Inject(forwardRef(() => InvalidateCacheService))
    private invalidateCache: InvalidateCacheService,
    private subscriberRepository: SubscriberRepository,
    private integrationRepository: IntegrationRepository,
    private featureFlagsService: FeatureFlagsService
  ) {}

  async execute(command: UpdateSubscriberChannelCommand) {
    const foundSubscriber =
      command.subscriber ??
      (await this.subscriberRepository.findBySubscriberId(command.environmentId, command.subscriberId));

    if (!foundSubscriber) {
      throw new BadRequestException(`SubscriberId: ${command.subscriberId} not found`);
    }

    const query: Partial<IntegrationEntity> & { _environmentId: string } = {
      _environmentId: command.environmentId,
      providerId: command.providerId,
      active: true,
    };
    if (command.integrationIdentifier) {
      query.identifier = command.integrationIdentifier;
    }

    const foundIntegration = await this.integrationRepository.findOne(query, undefined, {
      query: { sort: { createdAt: -1 } },
    });

    if (!foundIntegration) {
      throw new BadRequestException(
        `Subscribers environment (${command.environmentId}) do not have active ${command.providerId} integration.`
      );
    }
    const updatePayload = this.createUpdatePayload(command);

    if (updatePayload.credentials?.webhookUrl) {
      await this.assertSafeWebhookUrl(updatePayload.credentials.webhookUrl);
    }

    const existingChannel = foundSubscriber?.channels?.find(
      (subscriberChannel) =>
        subscriberChannel.providerId === command.providerId && subscriberChannel._integrationId === foundIntegration._id
    );

    if (existingChannel) {
      await this.updateExistingSubscriberChannel(
        command.environmentId,
        existingChannel,
        updatePayload,
        foundSubscriber,
        command.isIdempotentOperation,
        command.organizationId
      );
    } else {
      await this.addChannelToSubscriber(updatePayload, foundIntegration, command, foundSubscriber);
    }

    return (await this.subscriberRepository.findBySubscriberId(
      command.environmentId,
      command.subscriberId
    )) as SubscriberEntity;
  }

  private async addChannelToSubscriber(
    updatePayload: Partial<IChannelSettings>,
    foundIntegration,
    command: UpdateSubscriberChannelCommand,
    foundSubscriber
  ) {
    updatePayload._integrationId = foundIntegration._id;
    updatePayload.providerId = command.providerId;

    if (updatePayload.credentials?.deviceTokens?.length) {
      await this.validateDeviceTokensLimit(
        updatePayload.credentials.deviceTokens,
        command.environmentId,
        command.organizationId
      );
    }

    await this.invalidateCache.invalidateByKey({
      key: buildSubscriberKey({
        subscriberId: command.subscriberId,
        _environmentId: command.environmentId,
      }),
    });

    await this.subscriberRepository.update(
      { _environmentId: command.environmentId, _id: foundSubscriber },
      {
        $push: {
          channels: updatePayload,
        },
      }
    );
  }

  private async updateExistingSubscriberChannel(
    environmentId: string,
    existingChannel: IChannelSettings,
    updatePayload: Partial<IChannelSettings>,
    foundSubscriber: SubscriberEntity,
    isIdempotentOperation: boolean,
    organizationId: string
  ) {
    const equal = isEqual(existingChannel.credentials, updatePayload.credentials);

    if (equal) {
      return;
    }

    let deviceTokens: string[] = [];

    if (updatePayload.credentials?.deviceTokens) {
      if (isIdempotentOperation) {
        deviceTokens = this.unionDeviceTokens([], updatePayload.credentials.deviceTokens);
      } else {
        deviceTokens = this.unionDeviceTokens(
          existingChannel.credentials.deviceTokens ?? [],
          updatePayload.credentials.deviceTokens
        );
      }

      await this.validateDeviceTokensLimit(deviceTokens, environmentId, organizationId);
    }

    await this.invalidateCache.invalidateByKey({
      key: buildSubscriberKey({
        subscriberId: foundSubscriber.subscriberId,
        _environmentId: foundSubscriber._environmentId,
      }),
    });

    const mappedChannel: IChannelSettings = this.mapChannel(updatePayload, existingChannel, deviceTokens);

    await this.subscriberRepository.update(
      {
        _environmentId: environmentId,
        _id: foundSubscriber,
        'channels._integrationId': existingChannel._integrationId,
      },
      { $set: { 'channels.$': mappedChannel } }
    );
  }

  private mapChannel(
    updatePayload: Partial<IChannelSettings>,
    existingChannel: IChannelSettings,
    deviceTokens: string[]
  ): IChannelSettings {
    return {
      _integrationId: updatePayload._integrationId || existingChannel._integrationId,
      providerId: updatePayload.providerId || existingChannel.providerId,
      credentials: {
        ...existingChannel.credentials,
        ...updatePayload.credentials,
        deviceTokens,
      },
    };
  }

  private unionDeviceTokens(existingDeviceTokens: string[], updateDeviceTokens: string[]): string[] {
    if (updateDeviceTokens?.length === 0) return [];

    return [...new Set([...existingDeviceTokens, ...updateDeviceTokens])];
  }

  private async validateDeviceTokensLimit(
    deviceTokens: string[],
    environmentId: string,
    organizationId: string
  ): Promise<void> {
    const maxTokens = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.MAX_SUBSCRIBER_DEVICE_TOKENS_NUMBER,
      environment: { _id: environmentId },
      organization: { _id: organizationId },
      defaultValue: SYSTEM_LIMITS.SUBSCRIBER_DEVICE_TOKENS,
    });

    if (deviceTokens.length > maxTokens) {
      throw new BadRequestException({
        message: `Device tokens limit exceeded. Maximum allowed tokens per subscriber channel is ${maxTokens}, but got ${deviceTokens.length} tokens.`,
        currentCount: deviceTokens.length,
        limit: maxTokens,
      });
    }
  }

  /**
   * Subscriber chat webhook URLs are later POSTed to by the worker. Reject URLs that point at
   * loopback / private / link-local (cloud metadata) targets up front, so a stored credential can't be
   * used for SSRF from our infrastructure. Providers re-validate with DNS pinning at send time; this is
   * the save-time gate. An unresolvable host is accepted (it may be created later) and re-checked then.
   * Operators that need internal targets use `NOVU_SAFE_OUTBOUND_ALLOW`.
   */
  private async assertSafeWebhookUrl(rawUrl: string): Promise<void> {
    const normalized = normalizeOutboundHttpUrl(rawUrl);

    if (!normalized) {
      throw new BadRequestException('credentials.webhookUrl must be a valid http(s) URL.');
    }

    try {
      const parsed = assertSafeOutboundUrl(normalized);
      await resolvePublicAddresses(parsed.hostname);
    } catch (error) {
      if (error instanceof SsrfBlockedError) {
        if (error.reason === 'DNS_LOOKUP_FAILED') {
          return;
        }

        throw new BadRequestException(`credentials.webhookUrl is not allowed: ${error.message}`);
      }

      throw error;
    }
  }

  private createUpdatePayload(command: UpdateSubscriberChannelCommand) {
    const updatePayload: Partial<IChannelSettings> = {
      credentials: {},
    };

    if (command.credentials != null) {
      if (command.credentials.webhookUrl != null && updatePayload.credentials) {
        updatePayload.credentials.webhookUrl = command.credentials.webhookUrl;
      }
      if (command.credentials.deviceTokens != null && updatePayload.credentials) {
        updatePayload.credentials.deviceTokens = [...new Set([...command.credentials.deviceTokens])];
      }
      if (command.credentials.channel != null && updatePayload.credentials) {
        updatePayload.credentials.channel = command.credentials.channel;
      }
    }

    return updatePayload;
  }
}
