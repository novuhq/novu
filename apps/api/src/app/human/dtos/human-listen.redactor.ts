import { arrayOf, defineRedactor, listOf } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { InboxAttachmentRedactor } from './human-inbox.redactor';
import {
  ListenAnswerDto,
  ListenMessageDto,
  ListenMessageSenderDto,
  ListenMessagesResponseDto,
} from './human-listen.dto';

/** As in the inbox: what people wrote follows "Message content and agent conversations", their names "Subscriber details". */
const ListenMessageRedactor = defineRedactor<ListenMessageDto>(
  {
    id: 'visible',
    conversationId: 'visible',
    channel: 'visible',
    from: defineRedactor<ListenMessageSenderDto>(
      {
        id: 'visible',
        name: DataClassEnum.SUBSCRIBER_PROFILE,
        isOperator: 'visible',
        fullAccess: 'visible',
      },
      'ListenMessageSenderDto'
    ),
    text: DataClassEnum.CONVERSATION_CONTENT,
    at: 'visible',
    answersMessageId: 'visible',
    round: 'visible',
    isDirectMessage: 'visible',
    answer: defineRedactor<ListenAnswerDto>(
      { status: 'visible', optionId: 'visible', text: DataClassEnum.CONVERSATION_CONTENT },
      'ListenAnswerDto'
    ),
    attachments: arrayOf(InboxAttachmentRedactor),
  },
  'ListenMessageDto'
);

export const ListenMessagesResponseRedactor = defineRedactor<ListenMessagesResponseDto>(
  { data: listOf(ListenMessageRedactor), next: 'visible' },
  'ListenMessagesResponseDto'
);
