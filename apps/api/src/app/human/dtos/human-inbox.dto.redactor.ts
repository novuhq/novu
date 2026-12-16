import {
  arrayOf,
  defineRedactor,
  type FieldRule,
  listOf,
  type RestrictedRedactionPolicy,
  when,
} from '@novu/application-generic';
import { DataClassEnum, isAddressFreePlatformUserId } from '@novu/shared';
import type {
  GetInboxThreadResponseDto,
  InboxAttachmentDto,
  InboxCardDto,
  InboxCardStateDto,
  InboxCountsResponseDto,
  InboxMessageDto,
  InboxPersonDto,
  InboxSender,
  InboxThreadDetailsDto,
  InboxThreadDto,
  ListInboxResponseDto,
} from './human-inbox.dto';

// The relay inbox is the agent's conversations: what people and the agent wrote follows "Message content and agent
// conversations"; people's names and addresses follow "Subscriber details". A contact's and the agent's IDs, a
// stranger's where it holds no address, channels, states, counts, times and the agent's own name stay.

type InboxOption = NonNullable<InboxCardDto['options']>[number];
type InboxMessageSender = NonNullable<InboxMessageDto['sender']>;
type InboxThreadContact = NonNullable<InboxThreadDetailsDto['contact']>;
type InboxLastMessage = NonNullable<InboxThreadDto['lastMessage']>;

/**
 * A contact is known by their subscriber ID and the agent by its identifier, which stay. A stranger who wrote without
 * being a contact is known by the app's ID for them, `<platform>:<their ID there>`. An ID is personal data only when it
 * carries an email address or a phone number, so a stranger's ID stays on Slack, Teams, Telegram and web chat, whose
 * IDs are their own, and follows "Subscriber details" everywhere else: their email address on email, their number on
 * WhatsApp, and whatever a platform added later holds. A subscriber the agent made, or one since deleted, is a
 * stranger too; their subscriber ID names no platform, so it hides.
 */
function isIdShown(id: string | undefined, person: { kind: string }): boolean {
  return person.kind === 'contact' || person.kind === 'agent' || isAddressFreePlatformUserId(id);
}

/** Whether a message, or a thread's last one, came from a person rather than the agent or Novu. */
function isFromPerson({ from }: { from: InboxSender }): boolean {
  return from !== 'agent' && from !== 'system';
}

/**
 * A line naming a person next to what was written: a settled card's label ("Maya picked Refund", "Approved by Omer in
 * Slack") or a person's answer to a card ("Approved by Maya Cohen: Refund 40 USD?"). Hidden while either option hides
 * its part.
 */
function namesPersonWithContent<P>(): FieldRule<string, P> {
  return when(
    (_line: string, _parent: P, policy: RestrictedRedactionPolicy) =>
      policy.modes[DataClassEnum.CONVERSATION_CONTENT] !== 'visible',
    DataClassEnum.CONVERSATION_CONTENT,
    DataClassEnum.SUBSCRIBER_PROFILE
  );
}

const InboxPersonDtoRedactor = defineRedactor<InboxPersonDto>(
  {
    id: when((id, person) => isIdShown(id, person), 'visible', DataClassEnum.SUBSCRIBER_PROFILE),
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
    label: namesPersonWithContent<InboxCardStateDto>(),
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
    id: when((id, sender) => isIdShown(id, sender), 'visible', DataClassEnum.SUBSCRIBER_PROFILE),
    name: when((_, sender) => sender.kind === 'agent', 'visible', DataClassEnum.SUBSCRIBER_PROFILE),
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
    senderName: when((_, message) => message.from === 'agent', 'visible', DataClassEnum.SUBSCRIBER_PROFILE),
    sender: InboxMessageSenderRedactor,
    channel: 'visible',
    // A person's message on a card is their answer, which the conversation records as a line naming them.
    text: when(
      (_, message) => message.interaction !== undefined && isFromPerson(message),
      namesPersonWithContent<InboxMessageDto>(),
      DataClassEnum.CONVERSATION_CONTENT
    ),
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
    // A card's title, or with none, the last message, which may be a person's answer line, as `lastMessage`.
    preview: when(
      (_, thread) => Boolean(thread.lastMessage && isFromPerson(thread.lastMessage)),
      namesPersonWithContent<InboxThreadDto>(),
      DataClassEnum.CONVERSATION_CONTENT
    ),
    unreadCount: 'visible',
    lastMessage: defineRedactor<InboxLastMessage>(
      {
        // A person's last message may be their answer to a card, a line naming them, which the list can't tell
        // from another message.
        text: when(
          (_, lastMessage) => isFromPerson(lastMessage),
          namesPersonWithContent<InboxLastMessage>(),
          DataClassEnum.CONVERSATION_CONTENT
        ),
        at: 'visible',
        from: 'visible',
      },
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
            id: when((id, contact) => isIdShown(id, contact), 'visible', DataClassEnum.SUBSCRIBER_PROFILE),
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
