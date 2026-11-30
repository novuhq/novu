import { ApiPropertyOptional } from '@nestjs/swagger';
import { AGENT_PLATFORMS, AgentReplyPolicyEnum, AgentSubscriberAccessEnum } from '@novu/shared';
import { IsBoolean, IsEnum, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { AGENT_WELCOME_MESSAGE_MAX_LENGTH } from '../util/agent-welcome-message';
import { IsWellKnownEmoji } from '../validators/is-well-known-emoji.validator';

export class AgentBehaviorDto {
  @ApiPropertyOptional({
    description:
      'Acknowledge incoming messages. On platforms that support a native typing indicator ' +
      '(e.g. Slack, WhatsApp, Microsoft Teams, Telegram), shows a "Typing…" indicator while the agent ' +
      'processes the message. On platforms that do not (e.g. Email), reacts with an "eyes" emoji to the ' +
      'first inbound message in a thread. Default: true',
    default: true,
  })
  @IsBoolean()
  @IsOptional()
  acknowledgeOnReceived?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Cross-platform emoji name for resolved conversations (e.g. "check", "star"). ' +
      'Set to null to disable. Default: "check"',
    default: 'check',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsWellKnownEmoji()
  reactionOnResolved?: string | null;

  @ApiPropertyOptional({
    enum: AgentSubscriberAccessEnum,
    description:
      'Controls whether the agent accepts inbound messages from senders not yet linked to a subscriber, across all channels. ' +
      '"open" on managed agents auto-creates a lightweight subscriber so the agent can reply; ' +
      'on custom-code / self-hosted agents, the turn is forwarded to the bridge with a null subscriber. ' +
      '"restricted" rejects unknown senders with a managed denial reply (any runtime). ' +
      '"rule" requires a known subscriber and accessRule must evaluate truthy for every message, edit, delete, click and reaction; ' +
      'unknown senders, an invalid rule and an evaluation error are refused; a missing field evaluates as JSON Logic says. ' +
      'Optional on update (partial PATCH). Persisted agents always have a value — managed create defaults to "open"; ' +
      'self-hosted create defaults to "restricted".',
  })
  @IsOptional()
  @IsEnum(AgentSubscriberAccessEnum)
  subscriberAccess?: AgentSubscriberAccessEnum;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'JSON Logic rule evaluated over subscriber.*, context.* and channel.platform when subscriberAccess is "rule". ' +
      `channel.platform is the platform the message arrives on: ${AGENT_PLATFORMS.join(', ')}. ` +
      'Present only when subscriberAccess is "rule". A missing field evaluates as JSON Logic says, ' +
      'so `null` is less than any positive number. "==" and "!=" compare strictly, without type coercion. ' +
      'At most 16 KB, with objects and arrays nested at most 32 levels deep.',
    example: { in: [{ var: 'context.tenant.data.plan' }, ['pro', 'enterprise']] },
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  accessRule?: Record<string, unknown>;

  @ApiPropertyOptional({
    enum: AgentReplyPolicyEnum,
    description:
      'How the agent replies in shared rooms. "mention_only" requires an @mention in every shared room. ' +
      '"auto_reply" replies to unmentioned follow-ups in a nested Slack or Teams thread after the agent has joined. ' +
      '"smart" behaves like auto_reply while one person is talking to the agent in a thread, then requires an @mention there once someone else or another agent joins, or the incumbent @mentions another teammate. ' +
      'Create persists "smart". An omitted field on existing agents still means "auto_reply". ' +
      'DMs always reply without a mention. ' +
      'Optional on update (partial PATCH).',
    default: AgentReplyPolicyEnum.AUTO_REPLY,
  })
  @IsOptional()
  @IsEnum(AgentReplyPolicyEnum)
  replyPolicy?: AgentReplyPolicyEnum;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: AGENT_WELCOME_MESSAGE_MAX_LENGTH,
    description:
      'Message sent the first time someone opens the agent on a channel that reports it ' +
      '(today: the Slack Messages tab, which Slack Marketplace review requires to respond). ' +
      'Markdown. Omit to keep the current value. Unset (or set to an empty string to go back to it) sends a ' +
      'default built from the agent name. Set to null to turn it off.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(AGENT_WELCOME_MESSAGE_MAX_LENGTH)
  welcomeMessage?: string | null;
}
