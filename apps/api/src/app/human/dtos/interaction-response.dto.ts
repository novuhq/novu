import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RedactionNoteDto } from '@novu/application-generic';
import { type HumanInteractionEntity, primaryHumanInteractionDelivery } from '@novu/dal';
import {
  type HumanInteractionContent,
  HumanInteractionKindEnum,
  HumanInteractionResponse,
  HumanInteractionStatusEnum,
  humanInteractionRecipientIds,
} from '@novu/shared';

export class InteractionThreadDto {
  @ApiProperty({ description: 'Inbox thread identifier, as `agentinbox list` shows it.' })
  id: string;

  @ApiProperty({ description: 'Messages in the thread that were unread when this was sent.' })
  unreadBefore: number;
}

export class InteractionResponseDto {
  @ApiProperty({ description: 'Public interaction id (`hi_...`).' })
  id: string;

  @ApiProperty({ enum: HumanInteractionKindEnum })
  kind: HumanInteractionKindEnum;

  @ApiProperty({ enum: HumanInteractionStatusEnum })
  status: HumanInteractionStatusEnum;

  @ApiProperty({ description: 'Markdown, chrome, or a posted chat card element.' })
  content: HumanInteractionContent;

  @ApiPropertyOptional({ description: 'Attribution label of the calling agent.' })
  from?: string;

  @ApiProperty({
    description: 'Novu subscriberIds allowed to settle this interaction. First valid answer wins.',
    type: [String],
  })
  to: string[];

  @ApiProperty()
  integrationIdentifier: string;

  @ApiProperty()
  platform: string;

  @ApiPropertyOptional({ description: 'Present once the interaction reached a terminal, answered state.' })
  response?: HumanInteractionResponse;

  @ApiPropertyOptional({
    description:
      'Recipients that did not receive a DM. Present only on create when fan-out was partial; the interaction is still live for everyone who did.',
    type: [String],
  })
  failedTo?: string[];

  @ApiPropertyOptional({
    description:
      'Present on create: the inbox thread each message landed in. Sending marks the thread read, so `unreadBefore` says how many messages in it had not been read.',
    type: () => [InteractionThreadDto],
  })
  threads?: InteractionThreadDto[];

  @ApiPropertyOptional({
    description:
      'When the agent first got a person’s answer, by asking for the interaction. Missing on the read that hands it over, so a reader can tell whether it was handed over before.',
  })
  answerReadAt?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Who it hasn’t reached yet: their WhatsApp window was closed, so they got the account’s first message instead. It goes out when they reply.',
  })
  heldFor?: string[];

  @ApiPropertyOptional({
    description:
      'Who Meta reported the WhatsApp first message undelivered for, and why. It stays waiting, and goes out if they write first.',
  })
  firstMessageFailed?: Array<{ subscriberId: string; reason: string }>;

  @ApiProperty()
  expiresAt: string;

  @ApiProperty()
  createdAt: string;

  @ApiPropertyOptional({ type: RedactionNoteDto, description: 'Present when values were hidden or filtered.' })
  redaction?: RedactionNoteDto;
}

export function toInteractionResponse(
  entity: HumanInteractionEntity,
  failedSubscriberIds?: string[],
  threads?: InteractionThreadDto[]
): InteractionResponseDto {
  const primary = primaryHumanInteractionDelivery(entity);
  const heldFor = entity.held?.map((hold) => hold.subscriberId) ?? [];
  const firstMessageFailed = (entity.held ?? []).flatMap((hold) =>
    hold.failure ? [{ subscriberId: hold.subscriberId, reason: hold.failure.message }] : []
  );

  return {
    id: entity.identifier,
    kind: entity.kind,
    status: entity.status,
    content: entity.content,
    from: entity.fromLabel,
    to: humanInteractionRecipientIds(entity),
    integrationIdentifier: primary?.integrationIdentifier ?? entity.held?.[0]?.integrationIdentifier ?? '',
    platform: primary?.platform ?? (heldFor.length ? 'whatsapp' : ''),
    response: entity.response,
    ...(failedSubscriberIds && failedSubscriberIds.length > 0 ? { failedTo: failedSubscriberIds } : {}),
    ...(threads && threads.length > 0 ? { threads } : {}),
    ...(entity.answerReadAt ? { answerReadAt: entity.answerReadAt } : {}),
    ...(heldFor.length ? { heldFor } : {}),
    ...(firstMessageFailed.length ? { firstMessageFailed } : {}),
    expiresAt: entity.expiresAt,
    createdAt: entity.createdAt,
  };
}
