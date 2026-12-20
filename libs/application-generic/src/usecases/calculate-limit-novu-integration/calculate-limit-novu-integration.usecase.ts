import { Injectable, Optional } from '@nestjs/common';
import { MessageRepository, NovuIntegrationUsageKey, NovuIntegrationUsageRepository } from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, EmailProviderIdEnum, SmsProviderIdEnum } from '@novu/shared';
import { addMonths, endOfMonth, format, startOfMonth } from 'date-fns';

import { areNovuEmailCredentialsSet, areNovuSmsCredentialsSet } from '../../utils/novu-integrations';
import { CalculateLimitNovuIntegrationCommand } from './calculate-limit-novu-integration.command';

@Injectable()
export class CalculateLimitNovuIntegration {
  constructor(
    private messageRepository: MessageRepository,
    @Optional()
    private novuIntegrationUsageRepository: NovuIntegrationUsageRepository = new NovuIntegrationUsageRepository()
  ) {}

  static MAX_NOVU_INTEGRATION_MAIL_REQUESTS = parseInt(process.env.MAX_NOVU_INTEGRATION_MAIL_REQUESTS || '300', 10);

  static MAX_NOVU_INTEGRATION_SMS_REQUESTS = parseInt(process.env.MAX_NOVU_INTEGRATION_SMS_REQUESTS || '20', 10);

  static MAX_NOVU_INTEGRATION_CHAT_REQUESTS = parseInt(process.env.MAX_NOVU_INTEGRATION_CHAT_REQUESTS || '300', 10);

  async execute(command: CalculateLimitNovuIntegrationCommand): Promise<{ limit: number; count: number } | undefined> {
    const quota = CalculateLimitNovuIntegration.resolveQuota(command.channelType);

    if (!quota) {
      return;
    }

    const messagesCount = await this.countMonthlyMessages(command, quota.providerId, new Date(), quota.limit);

    return {
      limit: quota.limit,
      count: messagesCount,
    };
  }

  /**
   * Takes one unit of this month's quota for Novu's shared provider. Callers must
   * hold a successful reservation before using the shared credentials.
   */
  async reserve(
    command: CalculateLimitNovuIntegrationCommand
  ): Promise<{ limit: number; count: number; reserved: boolean } | undefined> {
    const quota = CalculateLimitNovuIntegration.resolveQuota(command.channelType);

    if (!quota) {
      return;
    }

    const now = new Date();
    const { reserved, count } = await this.novuIntegrationUsageRepository.reserve({
      key: this.buildUsageKey(command, quota.providerId, now),
      limit: quota.limit,
      expireAt: addMonths(startOfMonth(now), 2),
      getInitialCount: () => this.countMonthlyMessages(command, quota.providerId, now),
    });

    return { limit: quota.limit, count, reserved };
  }

  /**
   * Gives back a unit taken by {@link reserve}. Only for sends that stopped before
   * reaching the provider.
   */
  async release(command: CalculateLimitNovuIntegrationCommand): Promise<void> {
    const quota = CalculateLimitNovuIntegration.resolveQuota(command.channelType);

    if (!quota) {
      return;
    }

    await this.novuIntegrationUsageRepository.release(this.buildUsageKey(command, quota.providerId, new Date()));
  }

  private buildUsageKey(
    command: CalculateLimitNovuIntegrationCommand,
    providerId: string,
    now: Date
  ): NovuIntegrationUsageKey {
    return {
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      providerId,
      channel: command.channelType,
      period: format(now, 'yyyy-MM'),
    };
  }

  private async countMonthlyMessages(
    command: CalculateLimitNovuIntegrationCommand,
    providerId: string,
    now: Date,
    limit?: number
  ): Promise<number> {
    return this.messageRepository.count(
      {
        channel: command.channelType,
        _environmentId: command.environmentId,
        providerId,
        createdAt: {
          $gte: startOfMonth(now),
          $lte: endOfMonth(now),
        },
      },
      limit
    );
  }

  private static resolveQuota(channelType: ChannelTypeEnum): { providerId: string; limit: number } | undefined {
    if (channelType === ChannelTypeEnum.EMAIL && !areNovuEmailCredentialsSet()) {
      return;
    }

    if (channelType === ChannelTypeEnum.SMS && !areNovuSmsCredentialsSet()) {
      return;
    }

    const providerId = CalculateLimitNovuIntegration.getProviderId(channelType);

    if (providerId === undefined) {
      return;
    }

    return { providerId, limit: CalculateLimitNovuIntegration.getLimit(channelType) };
  }

  static getProviderId(type: ChannelTypeEnum) {
    switch (type) {
      case ChannelTypeEnum.EMAIL:
        return EmailProviderIdEnum.Novu;
      case ChannelTypeEnum.SMS:
        return SmsProviderIdEnum.Novu;
      case ChannelTypeEnum.CHAT:
        return ChatProviderIdEnum.Novu;
      default:
        return undefined;
    }
  }

  static getLimit(type: ChannelTypeEnum): number {
    switch (type) {
      case ChannelTypeEnum.EMAIL:
        return CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_MAIL_REQUESTS;
      case ChannelTypeEnum.SMS:
        return CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_SMS_REQUESTS;
      case ChannelTypeEnum.CHAT:
        return CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_CHAT_REQUESTS;
      default:
        return 0;
    }
  }
}
