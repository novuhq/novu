import { arrayOf, defineRedactor } from '@novu/application-generic';
import { DataClassEnum, type HumanContactChannelStatus } from '@novu/shared';
import type { GetContactResult } from './get-contact.usecase';

/** As a contact in the list: what describes the person and where they're reached follows "Subscriber details". */
export const GetContactResultRedactor = defineRedactor<GetContactResult>(
  {
    id: 'visible',
    firstName: DataClassEnum.SUBSCRIBER_PROFILE,
    lastName: DataClassEnum.SUBSCRIBER_PROFILE,
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
    createdAt: 'visible',
    updatedAt: 'visible',
    channels: arrayOf(
      defineRedactor<HumanContactChannelStatus>(
        {
          via: 'visible',
          status: 'visible',
          address: DataClassEnum.SUBSCRIBER_CREDENTIALS,
          verifiedAt: 'visible',
          verifiedRequestedAt: 'visible',
          requestedAt: 'visible',
          handle: DataClassEnum.SUBSCRIBER_PROFILE,
          workspace: DataClassEnum.SUBSCRIBER_CREDENTIALS,
        },
        'HumanContactChannelStatus'
      )
    ),
    listenTo: 'visible',
    fullAccess: 'visible',
  },
  'GetContactResult'
);
