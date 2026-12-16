import { arrayOf, defineRedactor, listOf } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import {
  HumanContactChannelDto,
  HumanContactDto,
  HumanContactEmailDto,
  ListContactsResponseDto,
  UpdateContactResponseDto,
} from './list-contacts.dto';

/**
 * A contact is a subscriber: their name, email, phone and custom data follow "Subscriber details", as do the
 * addresses the agent reaches them at. The subscriber ID, channels, statuses, switches and the invite stay.
 */

const HumanContactChannelRedactor = defineRedactor<HumanContactChannelDto>(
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

const HumanContactEmailRedactor = defineRedactor<HumanContactEmailDto>(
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

export const HumanContactRedactor = defineRedactor<HumanContactDto>(
  {
    id: 'visible',
    firstName: DataClassEnum.SUBSCRIBER_PROFILE,
    lastName: DataClassEnum.SUBSCRIBER_PROFILE,
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    emailVerification: HumanContactEmailRedactor,
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
    channels: arrayOf(HumanContactChannelRedactor),
    defaultVia: 'visible',
    status: 'visible',
    isOperator: 'visible',
    listenTo: 'visible',
    fullAccess: 'visible',
    // Anyone who may read it may also create another one.
    invite: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
  },
  'HumanContactDto'
);

export const ListContactsResponseRedactor = defineRedactor<ListContactsResponseDto>(
  { data: listOf(HumanContactRedactor), next: 'visible' },
  'ListContactsResponseDto'
);

/** Only the switches. A rule for each field keeps a field added later from going out unclassified. */
export const UpdateContactResponseRedactor = defineRedactor<UpdateContactResponseDto>(
  { id: 'visible', listenTo: 'visible', fullAccess: 'visible' },
  'UpdateContactResponseDto'
);
