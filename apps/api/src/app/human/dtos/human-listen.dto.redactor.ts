import { arrayOf, defineRedactor, listOf } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { InboxAttachmentDtoRedactor } from './human-inbox.dto.redactor';
import {
  ListenAnswerDto,
  ListenMessageDto,
  ListenMessageSenderDto,
  ListenMessagesResponseDto,
} from './human-listen.dto';

/** As in the inbox: what people wrote follows "Message content and agent conversations", their names "Subscriber details". */
const ListenMessageDtoRedactor = defineRedactor<ListenMessageDto>(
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
    attachments: arrayOf(InboxAttachmentDtoRedactor),
  },
  'ListenMessageDto'
);

export const ListenMessagesResponseDtoRedactor = defineRedactor<ListenMessagesResponseDto>(
  { data: listOf(ListenMessageDtoRedactor), next: 'visible' },
  'ListenMessagesResponseDto'
);
