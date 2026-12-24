import { defineRedactor } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import type { HumanHostStatusResponseDto, HumanHostWaitingMessageDto } from './human-host.dto';

/**
 * The waiting message is a thread of the inbox, so who wrote it and its subject follow the inbox's rules
 * (`InboxThreadDtoRedactor`). The hosts and the computer that listens are the operator's own: the team's data.
 */
export const HumanHostStatusResponseDtoRedactor = defineRedactor<HumanHostStatusResponseDto>(
  {
    connected: 'visible',
    lastCheckedAt: 'visible',
    lastCheckedVia: 'visible',
    lastCheckedHost: 'visible',
    hosts: 'visible',
    firstCheckedAt: 'visible',
    waitingMessage: defineRedactor<HumanHostWaitingMessageDto>(
      {
        conversationId: 'visible',
        from: DataClassEnum.SUBSCRIBER_PROFILE,
        subject: DataClassEnum.CONVERSATION_CONTENT,
        at: 'visible',
        seenAt: 'visible',
      },
      'HumanHostWaitingMessageDto'
    ),
    listening: 'visible',
    cardShown: 'visible',
  },
  'HumanHostStatusResponseDto'
);
