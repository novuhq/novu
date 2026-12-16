import { arrayOf, defineRedactor, listOf, when } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import type {
  GetInboxThreadResponseDto,
  InboxAttachmentDto,
  InboxCardDto,
  InboxCardStateDto,
  InboxCountsResponseDto,
  InboxMessageDto,
  InboxPersonDto,
  InboxThreadDetailsDto,
  InboxThreadDto,
  ListInboxResponseDto,
} from './human-inbox.dto';

// The relay inbox is the agent's conversations: what people and the agent wrote follows "Message content and agent
// conversations"; people's names and addresses follow "Subscriber details". IDs, channels, states, counts, times and
// the agent's own name stay.

type InboxOption = NonNullable<InboxCardDto['options']>[number];
type InboxMessageSender = NonNullable<InboxMessageDto['sender']>;
type InboxThreadContact = NonNullable<InboxThreadDetailsDto['contact']>;

/**
 * Someone who wrote without being a contact is known only by the app's ID for them, `<platform>:<their ID there>`:
 * their email address on email, their number on WhatsApp. So a stranger's ID follows "Subscriber details", while a
 * contact's is a subscriber ID and stays.
 */
function isStranger(person: { kind: string }): boolean {
  return person.kind === 'stranger';
}

const InboxPersonDtoRedactor = defineRedactor<InboxPersonDto>(
  {
    id: when((_, person) => isStranger(person), DataClassEnum.SUBSCRIBER_PROFILE),
    name: DataClassEnum.SUBSCRIBER_PROFILE,
    kind: 'visible',
  },
  'InboxPersonDto'
);

export const InboxAttachmentDtoRedactor = defineRedactor<InboxAttachmentDto>(
  { type: 'visible', name: DataClassEnum.CONVERSATION_CONTENT, mimeType: 'visible', size: 'visible' },
  'InboxAttachmentDto'
);

const InboxOptionRedactor = defineRedactor<InboxOption>(
  { id: 'visible', label: DataClassEnum.CONVERSATION_CONTENT },
  'InboxCardDto.options'
);

const InboxCardStateDtoRedactor = defineRedactor<InboxCardStateDto>(
  {
    status: 'visible',
    // Names who it waits for or who settled it, and what they picked: "Maya picked Refund", "Approved by Omer in
    // Slack". Hidden while either option hides its part.
    label: when(
      (_, __, policy) => policy.modes[DataClassEnum.CONVERSATION_CONTENT] !== 'visible',
      DataClassEnum.CONVERSATION_CONTENT,
      DataClassEnum.SUBSCRIBER_PROFILE
    ),
    waitingOn: arrayOf(InboxPersonDtoRedactor),
    respondedBy: defineRedactor<NonNullable<InboxCardStateDto['respondedBy']>>(
      { id: 'visible', name: DataClassEnum.SUBSCRIBER_PROFILE },
      'InboxCardStateDto.respondedBy'
    ),
    respondedAt: 'visible',
    optionId: 'visible',
    optionLabel: DataClassEnum.CONVERSATION_CONTENT,
    text: DataClassEnum.CONVERSATION_CONTENT,
  },
  'InboxCardStateDto'
);

const InboxCardDtoRedactor = defineRedactor<InboxCardDto>(
  {
    id: 'visible',
    kind: 'visible',
    title: DataClassEnum.CONVERSATION_CONTENT,
    subtitle: DataClassEnum.CONVERSATION_CONTENT,
    body: DataClassEnum.CONVERSATION_CONTENT,
    icon: 'visible',
    requestedBy: 'visible',
    buttons: arrayOf(InboxOptionRedactor),
    options: arrayOf(InboxOptionRedactor),
    presentation: 'visible',
    state: InboxCardStateDtoRedactor,
    expiresAt: 'visible',
  },
  'InboxCardDto'
);

const InboxMessageSenderRedactor = defineRedactor<InboxMessageSender>(
  {
    id: when((_, sender) => isStranger(sender), DataClassEnum.SUBSCRIBER_PROFILE),
    name: when((_, sender) => sender.kind !== 'agent', DataClassEnum.SUBSCRIBER_PROFILE),
    kind: 'visible',
  },
  'InboxMessageDto.sender'
);

const InboxMessageDtoRedactor = defineRedactor<InboxMessageDto>(
  {
    id: 'visible',
    from: 'visible',
    direction: 'visible',
    senderKind: 'visible',
    senderName: when((_, message) => message.from !== 'agent', DataClassEnum.SUBSCRIBER_PROFILE),
    sender: InboxMessageSenderRedactor,
    channel: 'visible',
    text: DataClassEnum.CONVERSATION_CONTENT,
    attachments: arrayOf(InboxAttachmentDtoRedactor),
    interaction: 'visible',
    card: InboxCardDtoRedactor,
    at: 'visible',
  },
  'InboxMessageDto'
);

export const InboxThreadDtoRedactor = defineRedactor<InboxThreadDto>(
  {
    id: 'visible',
    channel: 'visible',
    kind: 'visible',
    people: arrayOf(InboxPersonDtoRedactor),
    status: 'visible',
    state: 'visible',
    waitingOn: arrayOf(InboxPersonDtoRedactor),
    // The people's names, or their IDs where no name is known.
    from: DataClassEnum.SUBSCRIBER_PROFILE,
    subject: DataClassEnum.CONVERSATION_CONTENT,
    preview: DataClassEnum.CONVERSATION_CONTENT,
    unreadCount: 'visible',
    lastMessage: defineRedactor<NonNullable<InboxThreadDto['lastMessage']>>(
      { text: DataClassEnum.CONVERSATION_CONTENT, at: 'visible', from: 'visible' },
      'InboxThreadDto.lastMessage'
    ),
    fromAddress: DataClassEnum.SUBSCRIBER_PROFILE,
    isDirectMessage: 'visible',
    openedAt: 'visible',
    lastReadAt: 'visible',
    lastActivityAt: 'visible',
  },
  'InboxThreadDto'
);

export const ListInboxResponseDtoRedactor = defineRedactor<ListInboxResponseDto>(
  { data: listOf(InboxThreadDtoRedactor), next: 'visible' },
  'ListInboxResponseDto'
);

export const GetInboxThreadResponseDtoRedactor = defineRedactor<GetInboxThreadResponseDto>(
  {
    thread: InboxThreadDtoRedactor,
    messages: arrayOf(InboxMessageDtoRedactor),
    hasMore: 'visible',
    details: defineRedactor<InboxThreadDetailsDto>(
      {
        threadId: 'visible',
        channel: 'visible',
        contact: defineRedactor<InboxThreadContact>(
          {
            id: when((_, contact) => isStranger(contact), DataClassEnum.SUBSCRIBER_PROFILE),
            name: DataClassEnum.SUBSCRIBER_PROFILE,
            kind: 'visible',
            verified: 'visible',
          },
          'InboxThreadDetailsDto.contact'
        ),
        status: 'visible',
        openedAt: 'visible',
        lastReadAt: 'visible',
        agent: 'visible',
        messageCount: 'visible',
      },
      'InboxThreadDetailsDto'
    ),
  },
  'GetInboxThreadResponseDto'
);

/** Only numbers. Marked because the counts take the same search as the list, which Hide refuses to search by. */
export const InboxCountsResponseDtoRedactor = defineRedactor<InboxCountsResponseDto>(
  { tabs: 'visible', channels: 'visible', capped: 'visible' },
  'InboxCountsResponseDto'
);
