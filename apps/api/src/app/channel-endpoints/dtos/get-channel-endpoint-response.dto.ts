import { ApiProperty, ApiPropertyOptional, getSchemaPath } from '@nestjs/swagger';
import { RedactionNoteDto } from '@novu/application-generic';
import {
  ChannelEndpointType,
  ChannelTypeEnum,
  ENDPOINT_TYPES,
  ProvidersIdEnum,
  ProvidersIdEnumConst,
} from '@novu/shared';
import {
  GrafanaOnCallIntegrationEndpointDto,
  LineUserEndpointDto,
  MsTeamsChannelEndpointDto,
  MsTeamsUserEndpointDto,
  OpsgenieIntegrationEndpointDto,
  PagerDutyServiceEndpointDto,
  PhoneEndpointDto,
  SlackChannelEndpointDto,
  SlackUserEndpointDto,
  TelegramChatEndpointDto,
  ToolWebhookEndpointDto,
  WebexPersonEndpointDto,
  WebexRoomEndpointDto,
  WebhookEndpointDto,
} from './endpoint-types.dto';

export class GetChannelEndpointResponseDto {
  @ApiProperty({
    description: 'The unique identifier of the channel endpoint.',
    type: String,
  })
  identifier: string;

  @ApiProperty({
    description: 'The channel type (email, sms, push, chat, etc.).',
    enum: ChannelTypeEnum,
  })
  channel: ChannelTypeEnum | null;

  @ApiProperty({
    description: 'The provider identifier (e.g., sendgrid, twilio, slack, etc.).',
    enum: [...new Set([...Object.values(ProvidersIdEnumConst).flatMap((enumObj) => Object.values(enumObj))])],
    type: String,
    nullable: true,
    example: 'slack',
  })
  providerId: ProvidersIdEnum | null;

  @ApiProperty({
    description: 'The identifier of the integration to use for this channel endpoint.',
    type: String,
    example: 'slack-prod',
  })
  integrationIdentifier: string | null;

  @ApiProperty({
    description: 'The identifier of the channel connection used for this endpoint.',
    type: String,
    example: 'slack-connection-abc123',
  })
  connectionIdentifier: string | null;

  @ApiProperty({
    description: 'The subscriber ID to which the channel endpoint is linked',
    type: String,
    example: 'subscriber-123',
  })
  subscriberId: string | null;

  @ApiProperty({
    description: 'The context of the channel connection',
    type: [String],
    example: ['tenant:org-123', 'region:us-east-1'],
  })
  contextKeys: string[];

  @ApiProperty({
    description: 'Type of channel endpoint',
    enum: Object.values(ENDPOINT_TYPES),
    example: ENDPOINT_TYPES.SLACK_CHANNEL,
  })
  type: ChannelEndpointType;

  @ApiProperty({
    description: 'Endpoint data specific to the channel type',
    oneOf: [
      { $ref: getSchemaPath(SlackChannelEndpointDto) },
      { $ref: getSchemaPath(SlackUserEndpointDto) },
      { $ref: getSchemaPath(WebhookEndpointDto) },
      { $ref: getSchemaPath(PhoneEndpointDto) },
      { $ref: getSchemaPath(MsTeamsChannelEndpointDto) },
      { $ref: getSchemaPath(MsTeamsUserEndpointDto) },
      { $ref: getSchemaPath(TelegramChatEndpointDto) },
      { $ref: getSchemaPath(WebexRoomEndpointDto) },
      { $ref: getSchemaPath(WebexPersonEndpointDto) },
      { $ref: getSchemaPath(LineUserEndpointDto) },
      { $ref: getSchemaPath(PagerDutyServiceEndpointDto) },
      { $ref: getSchemaPath(OpsgenieIntegrationEndpointDto) },
      { $ref: getSchemaPath(GrafanaOnCallIntegrationEndpointDto) },
      { $ref: getSchemaPath(ToolWebhookEndpointDto) },
    ],
  })
  endpoint:
    | SlackChannelEndpointDto
    | SlackUserEndpointDto
    | WebhookEndpointDto
    | PhoneEndpointDto
    | MsTeamsChannelEndpointDto
    | MsTeamsUserEndpointDto
    | TelegramChatEndpointDto
    | WebexRoomEndpointDto
    | WebexPersonEndpointDto
    | LineUserEndpointDto
    | PagerDutyServiceEndpointDto
    | OpsgenieIntegrationEndpointDto
    | GrafanaOnCallIntegrationEndpointDto
    | ToolWebhookEndpointDto;

  @ApiProperty({
    description: 'The timestamp indicating when the channel endpoint was created, in ISO 8601 format.',
    type: String,
  })
  createdAt: string;

  @ApiProperty({
    description: 'The timestamp indicating when the channel endpoint was last updated, in ISO 8601 format.',
    type: String,
  })
  updatedAt: string;

  @ApiPropertyOptional({ type: RedactionNoteDto, description: 'Present when values were hidden or filtered.' })
  redaction?: RedactionNoteDto;
}
