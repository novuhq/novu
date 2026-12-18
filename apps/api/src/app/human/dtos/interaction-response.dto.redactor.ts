import { defineRedactor, pageOf } from '@novu/application-generic';
import { DataClassEnum, type HumanInteractionResponse } from '@novu/shared';
import { InteractionResponseDto } from './interaction-response.dto';

/**
 * What the agent asked and what a person answered follow "Message content and agent conversations"; who answered
 * follows "Subscriber details". Recipients stay as subscriber IDs.
 */
export const InteractionResponseDtoRedactor = defineRedactor<InteractionResponseDto>(
  {
    id: 'visible',
    kind: 'visible',
    status: 'visible',
    content: { block: DataClassEnum.CONVERSATION_CONTENT },
    from: 'visible',
    to: 'visible',
    integrationIdentifier: 'visible',
    platform: 'visible',
    response: defineRedactor<HumanInteractionResponse>(
      {
        type: 'visible',
        text: DataClassEnum.CONVERSATION_CONTENT,
        optionId: 'visible',
        respondedBy: DataClassEnum.SUBSCRIBER_PROFILE,
        respondedBySubscriberId: 'visible',
        respondedAt: 'visible',
      },
      'HumanInteractionResponse'
    ),
    failedTo: 'visible',
    threads: 'visible',
    answerReadAt: 'visible',
    heldFor: 'visible',
    firstMessageFailed: 'visible',
    expiresAt: 'visible',
    createdAt: 'visible',
  },
  'InteractionResponseDto'
);

export const ListInteractionsResponseRedactor = pageOf(InteractionResponseDtoRedactor, 'data');
