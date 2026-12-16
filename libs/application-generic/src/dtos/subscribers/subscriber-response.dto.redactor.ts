import { DataClassEnum } from '@novu/shared';
import { arrayOf, defineRedactor, type Redactor } from '../../services/data-privacy/redaction/redactor';
import { ChannelSettingsDto } from './channelSettingsDto';
import { SubscriberResponseDto } from './subscriber-response.dto';

const ChannelSettingsDtoRedactor = defineRedactor<ChannelSettingsDto>(
  {
    providerId: 'visible',
    integrationIdentifier: 'visible',
    _integrationId: 'visible',
    credentials: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
  },
  'ChannelSettingsDto'
);

/**
 * Names, email, phone, avatar and custom data follow Subscriber details; channel credentials are hidden as a block.
 * Typed as `Redactor<...>` so the build declares it by that name, which is how the route check finds it.
 */
export const SubscriberResponseDtoRedactor: Redactor<SubscriberResponseDto> = defineRedactor<SubscriberResponseDto>(
  {
    _id: 'visible',
    subscriberId: 'visible',
    _organizationId: 'visible',
    _environmentId: 'visible',
    firstName: DataClassEnum.SUBSCRIBER_PROFILE,
    lastName: DataClassEnum.SUBSCRIBER_PROFILE,
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
    avatar: DataClassEnum.SUBSCRIBER_PROFILE,
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
    channels: arrayOf(ChannelSettingsDtoRedactor),
    locale: 'visible',
    timezone: 'visible',
    topics: 'visible',
    isOnline: 'visible',
    lastOnlineAt: 'visible',
    deleted: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
    __v: 'visible',
  },
  'SubscriberResponseDto'
);
