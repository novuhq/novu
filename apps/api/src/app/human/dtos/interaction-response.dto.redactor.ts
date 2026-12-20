import { arrayOf, defineRedactor, type FieldRule, pageOf, when } from '@novu/application-generic';
import {
  AgentPlatformEnum,
  DataClassEnum,
  type HumanInteractionResponse,
  isAddressFreePlatformUserId,
} from '@novu/shared';
import { InteractionResponseDto } from './interaction-response.dto';

const AGENT_PLATFORMS: ReadonlySet<string> = new Set<string>(Object.values(AgentPlatformEnum));

/**
 * A recipient is a contact's subscriber ID, which stays. A message to everyone in a thread also lists the strangers in
 * it by the app's ID for them, `<platform>:<their ID there>`, which follows "Subscriber details" as the inbox's does:
 * shown on Slack, Teams, Telegram and web chat, hidden where it's an email address or a phone number.
 */
const recipientId: FieldRule<string, readonly string[]> = when(
  (id) => {
    const separator = id.indexOf(':');

    return separator <= 0 || !AGENT_PLATFORMS.has(id.slice(0, separator)) || isAddressFreePlatformUserId(id);
  },
  'visible',
  DataClassEnum.SUBSCRIBER_PROFILE
);

/**
 * What the agent asked and what a person answered follow "Message content and agent conversations"; who answered
 * follows "Subscriber details". Recipients stay as subscriber IDs, a stranger's address hidden.
 */
export const InteractionResponseDtoRedactor = defineRedactor<InteractionResponseDto>(
  {
    id: 'visible',
    kind: 'visible',
    status: 'visible',
    content: { block: DataClassEnum.CONVERSATION_CONTENT },
    from: 'visible',
    to: arrayOf(recipientId),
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
    failedTo: arrayOf(recipientId),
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
