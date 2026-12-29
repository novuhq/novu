import { arrayOf, defineRedactor, listOf } from '@novu/application-generic';
import { DataClassEnum, type HumanContactChannelStatus } from '@novu/shared';
import type { GetContactResult } from '../usecases/get-contact/get-contact.usecase';
import {
  HumanContactChannelDto,
  HumanContactDto,
  HumanContactEmailDto,
  ListContactsResponseDto,
  UpdateContactResponseDto,
} from './list-contacts.dto';

// A contact is a subscriber: their name, email, phone and custom data follow "Subscriber details", as do the
// addresses the agent reaches them at. The subscriber ID, channels, statuses, switches and the invite stay.

const HumanContactChannelDtoRedactor = defineRedactor<HumanContactChannelDto>(
  {
    via: 'visible',
    connectedAt: 'visible',
    address: DataClassEnum.SUBSCRIBER_CREDENTIALS,
    handle: DataClassEnum.SUBSCRIBER_PROFILE,
    workspace: DataClassEnum.SUBSCRIBER_CREDENTIALS,
    window: 'visible',
    isDefault: 'visible',
  },
  'HumanContactChannelDto'
);

const HumanContactEmailDtoRedactor = defineRedactor<HumanContactEmailDto>(
  {
    address: DataClassEnum.SUBSCRIBER_PROFILE,
    status: 'visible',
    verifiedAt: 'visible',
    pending: defineRedactor<NonNullable<HumanContactEmailDto['pending']>>(
      { address: DataClassEnum.SUBSCRIBER_PROFILE, requestedAt: 'visible' },
      'HumanContactPendingEmailDto'
    ),
  },
  'HumanContactEmailDto'
);

const HumanContactDtoRedactor = defineRedactor<HumanContactDto>(
  {
    id: 'visible',
    firstName: DataClassEnum.SUBSCRIBER_PROFILE,
    lastName: DataClassEnum.SUBSCRIBER_PROFILE,
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    emailVerification: HumanContactEmailDtoRedactor,
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
    channels: arrayOf(HumanContactChannelDtoRedactor),
    defaultVia: 'visible',
    status: 'visible',
    isOperator: 'visible',
    listenTo: 'visible',
    fullAccess: 'visible',
    // Anyone who gets the link may also create another one: the route leaves it out for a member Hide hides the
    // contact's details from, as the invite page shows them unmasked.
    invite: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
  },
  'HumanContactDto'
);

export const ListContactsResponseDtoRedactor = defineRedactor<ListContactsResponseDto>(
  { data: listOf(HumanContactDtoRedactor), next: 'visible' },
  'ListContactsResponseDto'
);

/** One contact, as `GET /human/contacts/:subscriberId` returns it. */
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

/** Only the switches. A rule for each field keeps a field added later from going out unclassified. */
export const UpdateContactResponseDtoRedactor = defineRedactor<UpdateContactResponseDto>(
  { id: 'visible', listenTo: 'visible', fullAccess: 'visible' },
  'UpdateContactResponseDto'
);
