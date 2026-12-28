import { ApiHideProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RequestLogSourceEnum, SearchesCustomerData } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { Transform, Type } from 'class-transformer';
import { IsArray, IsIn, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

const URL_PATTERN_CHARACTERS = /^[a-zA-Z0-9\-._~:/?#[\]@!$&"()*+,;=%]*$/;

const REQUEST_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

// Custom transformer to convert statusCodes to array of numbers
const StatusCodesTransformer = Transform(({ value }) => {
  if (!value) return undefined;

  // If already an array of numbers, return as is
  if (Array.isArray(value) && value.every((item) => typeof item === 'number')) {
    return value;
  }

  // If array of strings/mixed, convert each to number
  if (Array.isArray(value)) {
    return value.map((item) => parseInt(String(item), 10)).filter((num) => !Number.isNaN(num));
  }

  // If string with comma-separated values
  if (typeof value === 'string' && value.includes(',')) {
    return value
      .split(',')
      .map((item) => parseInt(item.trim(), 10))
      .filter((num) => !Number.isNaN(num));
  }

  // If single string or number
  const num = parseInt(String(value), 10);

  return Number.isNaN(num) ? undefined : [num];
});

export class GetRequestsDto {
  @ApiPropertyOptional({
    description: 'Page number for pagination',
    minimum: 0,
    maximum: 100,
  })
  @IsNumber()
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  @Max(100)
  page?: number;

  @ApiPropertyOptional({
    description: 'Number of items per page',
    minimum: 1,
    maximum: 100,
  })
  @IsNumber()
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Filter by HTTP status codes',
    type: [Number],
    example: [200, 404, 500],
  })
  @IsOptional()
  @StatusCodesTransformer
  @IsArray()
  @IsNumber({}, { each: true })
  @Min(100, { each: true })
  @Max(599, { each: true })
  statusCodes?: number[];

  /**
   * Part of the stored URL, query string included. Declared so Hide refuses the search while the URL's query values
   * are hidden from the caller, and left out of the API reference, which never listed it.
   */
  @ApiHideProperty()
  @IsOptional()
  @IsString()
  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE, DataClassEnum.PAYLOAD)
  url?: string;

  @ApiPropertyOptional({
    description: 'Filter by URL pattern',
    maxLength: 500,
  })
  @IsString()
  @IsOptional()
  @MaxLength(500)
  @Matches(URL_PATTERN_CHARACTERS, {
    message: 'URL pattern contains invalid characters',
  })
  urlPattern?: string;

  @ApiPropertyOptional({
    description: 'Filter by endpoint: requests whose URL pattern contains this text, e.g. `/v1/events`',
    maxLength: 500,
  })
  @IsString()
  @IsOptional()
  @MaxLength(500)
  @Matches(URL_PATTERN_CHARACTERS, {
    message: 'endpoint contains invalid characters',
  })
  endpoint?: string;

  @ApiPropertyOptional({
    description: 'Filter by HTTP method',
    enum: REQUEST_METHODS,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(REQUEST_METHODS)
  method?: string;

  @ApiPropertyOptional({
    description: 'Filter by the last 4 characters of the secret key that made the request',
    minLength: 4,
    maxLength: 4,
    example: 'c4f2',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9]{4}$/, { message: 'apiKeyLast4 must be the last 4 characters of a secret key' })
  apiKeyLast4?: string;

  @ApiPropertyOptional({
    description: 'Filter by transaction identifier',
    maxLength: 100,
  })
  @IsString()
  @IsOptional()
  @MaxLength(100)
  transactionId?: string;

  @ApiPropertyOptional({
    description:
      "Filter requests created after this timestamp (Unix timestamp in milliseconds). Defaults to the start of your plan's activity retention window; an earlier timestamp returns 402.",
    minimum: 0,
    example: 1640995200000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'createdGte must be a valid timestamp' })
  @Min(0, { message: 'createdGte must be a positive timestamp' })
  createdGte?: number;

  @ApiPropertyOptional({
    description: "Filter by request origin: 'http' for API requests or 'inbound_email' for inbound mail",
    enum: Object.values(RequestLogSourceEnum),
  })
  @IsOptional()
  @IsIn(Object.values(RequestLogSourceEnum))
  source?: string;
}
