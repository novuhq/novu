import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RedactionNoteDto, RequestLogSource, RequestLogSourceEnum } from '@novu/application-generic';
import { Type } from 'class-transformer';
import { IsNumber, IsOptional, IsString } from 'class-validator';

export class RequestLogResponseDto {
  @ApiProperty({ description: 'Request log identifier' })
  @IsString()
  id: string;

  @ApiProperty({ description: 'Creation timestamp' })
  @IsString()
  createdAt: string;

  @ApiProperty({ description: 'Request URL' })
  @IsString()
  url: string;

  @ApiProperty({ description: 'URL pattern' })
  @IsString()
  urlPattern: string;

  @ApiProperty({ description: 'HTTP method' })
  @IsString()
  method: string;

  @ApiProperty({ description: 'HTTP status code' })
  @IsNumber()
  statusCode: number;

  @ApiProperty({ description: 'Request path' })
  @IsString()
  path: string;

  @ApiProperty({ description: 'Request hostname' })
  @IsString()
  hostname: string;

  @ApiPropertyOptional({ description: 'Transaction identifier', nullable: true })
  @IsOptional()
  @IsString()
  transactionId: string | null;

  @ApiProperty({
    description: 'Last 4 characters of the secret key that made the request; null for other requests',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  apiKeyLast4: string | null;

  @ApiProperty({ description: 'Client IP address' })
  @IsString()
  ip: string;

  @ApiProperty({ description: 'User agent string' })
  @IsString()
  userAgent: string;

  @ApiProperty({ description: 'Request body' })
  @IsString()
  requestBody: string;

  @ApiProperty({ description: 'Response body' })
  @IsString()
  responseBody: string;

  @ApiProperty({ description: 'User identifier' })
  @IsString()
  userId: string;

  @ApiProperty({ description: 'Organization identifier' })
  @IsString()
  organizationId: string;

  @ApiProperty({ description: 'Environment identifier' })
  @IsString()
  environmentId: string;

  @ApiProperty({ description: 'Authentication type' })
  @IsString()
  authType: string;

  @ApiProperty({ description: 'Request duration in milliseconds' })
  @IsNumber()
  durationMs: number;

  @ApiProperty({
    description: "Origin of the request: 'http' for API requests or 'inbound_email' for inbound mail",
    enum: Object.values(RequestLogSourceEnum),
  })
  @IsString()
  source: RequestLogSource;

  @ApiPropertyOptional({
    type: RedactionNoteDto,
    description:
      'Present when values were hidden or filtered. A filtered path starts at the field holding the value: ' +
      '`requestBody.payload.otp` and `responseBody.errors.otp.messages.0` inside the JSON bodies, ' +
      '`url.params.inviteToken` for a route parameter and `url.query.token` for a query parameter of `url`, by ' +
      'its decoded name. A body cut at 50 KB is no longer JSON, so its values are not listed.',
  })
  @IsOptional()
  redaction?: RedactionNoteDto;
}

export class GetRequestsResponseDto {
  @ApiProperty({ description: 'Request log data', type: [RequestLogResponseDto] })
  @Type(() => RequestLogResponseDto)
  data: RequestLogResponseDto[]; // todo not reuse the get request response dto, instead make it leaner

  @ApiProperty({ description: 'Total number of requests' })
  @IsNumber()
  total: number;

  @ApiPropertyOptional({ description: 'Page size' })
  @IsOptional()
  @IsNumber()
  pageSize?: number;

  @ApiPropertyOptional({ description: 'Current page number' })
  @IsOptional()
  @IsNumber()
  page?: number;
}
