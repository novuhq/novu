import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RedactionNoteDto } from '@novu/application-generic';
import { HumanAddressVerificationStateEnum, HumanChannelViaEnum } from '@novu/shared';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const DEFAULT_CONTACTS_LIMIT = 50;
export const MAX_CONTACTS_LIMIT = 100;

export class ListContactsQueryDto {
  @ApiPropertyOptional({ default: DEFAULT_CONTACTS_LIMIT, maximum: MAX_CONTACTS_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_CONTACTS_LIMIT)
  limit?: number;

  @ApiPropertyOptional({ description: 'Cursor from a previous page’s `next` — returns contacts after it.' })
  @IsOptional()
  @IsString()
  after?: string;

  @ApiPropertyOptional({ description: 'Return only the contact with this subscriberId.' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  subscriberId?: string;

  @ApiPropertyOptional({
    description: 'Relay agent whose channels, defaults and invites are reported. Defaults to `human-relay`.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-_]+$/i)
  @MaxLength(64)
  agentIdentifier?: string;
}

export const HUMAN_CONTACT_STATUSES = ['joined', 'invite_sent'] as const;

/** `joined` once the agent can reach the contact on at least one channel; `invite_sent` until then. */
export type HumanContactStatus = (typeof HUMAN_CONTACT_STATUSES)[number];

/** Whether WhatsApp's 24-hour window lets a message through to the contact right now. */
export class HumanContactWhatsAppWindowDto {
  @ApiProperty({ description: 'True while a message can be sent: within 24 hours of the contact’s last message.' })
  open: boolean;

  @ApiPropertyOptional({ description: 'ISO timestamp of the contact’s last message to the business number.' })
  lastMessageAt?: string;

  @ApiPropertyOptional({ description: 'ISO timestamp when the window shuts, or shut.' })
  closesAt?: string;
}

export class HumanContactChannelDto {
  @ApiProperty({ enum: HumanChannelViaEnum })
  via: HumanChannelViaEnum;

  @ApiPropertyOptional({
    description: 'ISO timestamp when the contact connected the channel; for email, when the address was verified.',
  })
  connectedAt?: string;

  @ApiPropertyOptional({
    description: 'Address verified for this relay. Set for email. Absent for chat channels.',
  })
  address?: string;

  @ApiPropertyOptional({
    description:
      'How the contact shows on a chat channel: `@username` on Telegram (their name when they have no username), ' +
      'their display name on Slack. Learned when they connect or write; absent until then, and for email.',
  })
  handle?: string;

  @ApiPropertyOptional({
    description: 'The Slack workspace the contact is in, such as `acme.slack.com`. Slack only, once known.',
  })
  workspace?: string;

  @ApiPropertyOptional({
    type: HumanContactWhatsAppWindowDto,
    description:
      'WhatsApp only: whether a message can reach the contact right now. Outside it, a send on WhatsApp is refused ' +
      'with `whatsapp_window_closed` until they write again.',
  })
  window?: HumanContactWhatsAppWindowDto;

  @ApiProperty({ description: 'Whether this is the channel used when an interaction doesn’t pass `via`.' })
  isDefault: boolean;
}

export class HumanContactPendingEmailDto {
  @ApiProperty({ description: 'The address the confirmation link went to.' })
  address: string;

  @ApiProperty({ description: 'ISO timestamp when the link was sent.' })
  requestedAt: string;
}

/**
 * The contact's email for this relay and how far its double opt-in got. Agents only email a verified
 * address; a pending one starts working once its confirmation link is used.
 */
export class HumanContactEmailDto {
  @ApiProperty({
    description:
      'The address to show: the verified one, otherwise the one waiting for its confirmation link, otherwise ' +
      'one known for the contact that was never confirmed (typed during setup, or on the profile).',
  })
  address: string;

  @ApiProperty({
    enum: HumanAddressVerificationStateEnum,
    description:
      '`verified`: agents can email `address`. `pending`: a confirmation link was sent and not used yet. ' +
      '`unverified`: nobody confirmed it.',
  })
  status: HumanAddressVerificationStateEnum;

  @ApiPropertyOptional({ description: 'ISO timestamp when `address` was confirmed. Set when verified.' })
  verifiedAt?: string;

  @ApiPropertyOptional({
    type: HumanContactPendingEmailDto,
    description:
      'A confirmation link that is out and not used yet. Next to a verified address it is the new one that ' +
      'replaces it once confirmed.',
  })
  pending?: HumanContactPendingEmailDto;
}

export class HumanContactInviteDto {
  @ApiPropertyOptional({
    description:
      'Invite page the contact opens to pick how the agent reaches them. The link works on its own, so it is only ' +
      'returned to callers who may also create invites (`AGENT_WRITE`).',
  })
  url?: string;

  @ApiProperty({ description: 'ISO timestamp when the link stops working.' })
  expiresAt: string;
}

/**
 * A contact is a subscriber, viewed as "someone an agent can talk to".
 * Only the human-facing subset of the subscriber is exposed — internal ids,
 * legacy `channels`, and topic membership stay out of the contract.
 */
export class HumanContactDto {
  @ApiProperty({ description: 'The subscriberId — pass it to `--to`.' })
  id: string;

  @ApiPropertyOptional()
  firstName?: string;

  @ApiPropertyOptional()
  lastName?: string;

  @ApiPropertyOptional({ description: 'The subscriber’s email. `emailVerification` says whether agents may use it.' })
  email?: string;

  @ApiPropertyOptional({
    type: HumanContactEmailDto,
    description: 'The contact’s email for this relay and its double opt-in. Absent when no address is known.',
  })
  emailVerification?: HumanContactEmailDto;

  @ApiPropertyOptional()
  phone?: string;

  @ApiPropertyOptional({
    description: 'Free-form custom data on the subscriber (e.g. role notes).',
    type: 'object',
    additionalProperties: true,
  })
  data?: Record<string, unknown>;

  @ApiProperty({ type: [HumanContactChannelDto], description: 'Channels the agent can reach the contact on.' })
  channels: HumanContactChannelDto[];

  @ApiPropertyOptional({
    enum: HumanChannelViaEnum,
    description: 'Channel used when an interaction doesn’t pass `via`. Absent until a channel is connected.',
  })
  defaultVia?: HumanChannelViaEnum;

  @ApiProperty({ enum: HUMAN_CONTACT_STATUSES })
  status: HumanContactStatus;

  @ApiProperty({ description: 'Whether this is the account owner’s own contact (`GET /human/operator`).' })
  isOperator: boolean;

  @ApiProperty({
    description:
      'Whether the agent listens to them: a message from them may start one of its hosts (`agentinbox listen`). Always true for the operator; ' +
      'for anyone else, only once the operator turned it on, on agentinbox.md.',
  })
  listenTo: boolean;

  @ApiProperty({
    description:
      'Whether their messages start the agent’s hosts with everything the operator’s get, and the hosts ask them, ' +
      'not the operator, before doing what needs an OK. Always true for the operator; for anyone else, only while ' +
      'the agent listens to them and the operator turned it on, on agentinbox.md.',
  })
  fullAccess: boolean;

  @ApiPropertyOptional({
    type: HumanContactInviteDto,
    description: 'The newest invite link that still works. Absent when none was sent, or it expired or was declined.',
  })
  invite?: HumanContactInviteDto;

  @ApiProperty({ description: 'When the contact was added.' })
  createdAt: string;

  @ApiProperty()
  updatedAt: string;

  @ApiPropertyOptional({ type: RedactionNoteDto, description: 'Present when values were hidden or filtered.' })
  redaction?: RedactionNoteDto;
}

export class ListContactsResponseDto {
  @ApiProperty({ type: [HumanContactDto] })
  data: HumanContactDto[];

  @ApiProperty({ nullable: true, description: 'Cursor for the next page, or null when this is the last page.' })
  next: string | null;
}

/**
 * What the operator changes about a contact on the dashboard, one switch or both. A host can't: it holds the same
 * key. A switch left out stays as it is; `null` is no value for one.
 */
export class UpdateContactRequestDto {
  @ApiPropertyOptional({
    description:
      'Whether the agent listens to them. It always listens to the operator, so their own row has no switch. ' +
      'Turning it off turns `fullAccess` off too.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  listenTo?: boolean;

  @ApiPropertyOptional({
    description:
      'Whether their messages start the agent’s hosts with everything the operator’s get, the hosts asking them, ' +
      'not the operator. It only turns on while the agent listens to them (400 `contact_not_listened_to`).',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  fullAccess?: boolean;

  @ApiPropertyOptional({ description: 'Relay agent the switch is for. Defaults to `human-relay`.' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-_]+$/i)
  @MaxLength(64)
  agentIdentifier?: string;
}

export class UpdateContactResponseDto {
  @ApiProperty({ description: 'The subscriberId of the contact.' })
  id: string;

  @ApiProperty({ description: 'Whether the agent listens to them now.' })
  listenTo: boolean;

  @ApiProperty({ description: 'Whether they have full access now.' })
  fullAccess: boolean;
}

export class RemoveContactResponseDto {
  @ApiProperty({ description: 'The subscriberId of the removed contact.' })
  id: string;

  @ApiProperty({ description: 'How many open interactions to the contact were canceled.' })
  canceledInteractions: number;
}
