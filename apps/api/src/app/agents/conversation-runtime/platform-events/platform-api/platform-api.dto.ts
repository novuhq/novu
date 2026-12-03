import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const PLATFORM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type PlatformApiProxyMethod = (typeof PLATFORM_API_METHODS)[number];

export class PlatformApiProxyRequestDto {
  @ApiProperty({ enum: PLATFORM_API_METHODS, description: 'HTTP method sent to the platform.' })
  @IsIn(PLATFORM_API_METHODS)
  method: PlatformApiProxyMethod;

  @ApiProperty({
    description: "Path relative to the platform's API root, e.g. `/chat.unfurl` on Slack. Novu sets the host.",
    example: '/chat.unfurl',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  @Matches(/^\//, { message: 'path must start with "/"' })
  path: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: 'Query parameters (string values).' })
  @IsOptional()
  @IsObject()
  query?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Request body, sent to the platform as JSON.' })
  @IsOptional()
  body?: unknown;

  @ApiPropertyOptional({
    description:
      'The workspace to act in (Slack `team_id`). Needed when the app is installed in several workspaces; ' +
      'otherwise the first installed workspace is used.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  workspaceId?: string;
}

export class PlatformApiProxyResponseDto {
  @ApiProperty({ description: "The platform's HTTP status." })
  status: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '`content-type`, `retry-after` and rate-limit headers from the platform (string values).',
  })
  headers: Record<string, string>;

  @ApiProperty({ description: "The platform's response body, unchanged (parsed when it is JSON)." })
  body: unknown;
}

export class PlatformUserSubscriberResponseDto {
  @ApiProperty({ description: 'The subscriber linked to the platform user.' })
  subscriberId: string;
}
