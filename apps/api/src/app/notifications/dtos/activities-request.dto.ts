import { ApiPropertyOptional } from '@nestjs/swagger';
import { SearchesCustomerData } from '@novu/application-generic';
import { ChannelTypeEnum, DataClassEnum, SeverityLevelEnum } from '@novu/shared';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { parseQueryList } from '../../shared/utils/parse-query-list';
import { IsEnumOrArray } from '../../shared/validators/is-enum-or-array';

const MAX_FILTER_VALUES = 100;
const maxFilterValues = { message: `$property accepts at most ${MAX_FILTER_VALUES} values` };

export class ActivitiesRequestDto {
  @ApiPropertyOptional({
    enum: [...Object.values(ChannelTypeEnum)],
    enumName: 'ChannelTypeEnum',
    isArray: true,
    description: 'Array of channel types',
  })
  @IsOptional()
  @Transform(({ value }) => parseQueryList(value))
  @IsArray()
  @IsEnumOrArray(ChannelTypeEnum)
  channels?: ChannelTypeEnum[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Array of template IDs or a single template ID',
  })
  @IsOptional()
  @Transform(({ value }) => parseQueryList(value))
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_VALUES, maxFilterValues)
  @IsString({ each: true })
  templates?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Array of email addresses or a single email address',
  })
  @IsOptional()
  @Transform(({ value }) => parseQueryList(value))
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_VALUES, maxFilterValues)
  @IsString({ each: true })
  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE)
  emails?: string[];

  @ApiPropertyOptional({
    type: String,
    deprecated: true,
    description: 'Search term (deprecated)',
  })
  @IsOptional()
  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE)
  search?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Array of subscriber IDs or a single subscriber ID',
  })
  @IsOptional()
  @Transform(({ value }) => parseQueryList(value))
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_VALUES, maxFilterValues)
  @IsString({ each: true })
  subscriberIds?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Array of severity levels or a single severity level',
  })
  @IsOptional()
  @Transform(({ value }) => parseQueryList(value))
  @IsArray()
  @IsEnumOrArray(SeverityLevelEnum)
  severity?: SeverityLevelEnum[];

  @ApiPropertyOptional({
    type: Number,
    default: 0,
    description: 'Page number for pagination',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  page: number = 0;

  @ApiPropertyOptional({
    type: Number,
    default: 10,
    minimum: 1,
    maximum: 50,
    description: 'Limit for pagination',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;

  @ApiPropertyOptional({
    type: String,
    description: 'The transaction ID to filter by',
  })
  @IsOptional()
  @Transform(({ value }) => parseQueryList(value))
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_VALUES, maxFilterValues)
  @IsString({ each: true })
  transactionId?: string[];

  @ApiPropertyOptional({
    type: String,
    description: 'Topic Key for filtering notifications by topic',
  })
  @IsOptional()
  @IsString()
  topicKey?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Subscription ID for filtering notifications by subscription',
  })
  @IsOptional()
  @IsString()
  subscriptionId?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Filter by exact context keys, order insensitive (format: "type:id")',
  })
  @IsOptional()
  @Transform(({ value }) => {
    // No parameter = no filter
    if (value === undefined) return undefined;

    // Empty string = filter for records with no context
    if (value === '') return [];

    // Normalize to array and remove empty strings
    const list = parseQueryList(value);

    return Array.isArray(list) ? list.filter((v) => v !== '') : list;
  })
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_VALUES, maxFilterValues)
  @IsString({ each: true })
  contextKeys?: string[];

  @ApiPropertyOptional({
    type: String,
    description: 'Date filter for records after this timestamp. Defaults to earliest date allowed by subscription plan',
  })
  @IsOptional()
  after?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Date filter for records before this timestamp. Defaults to current time of request (now)',
  })
  @IsOptional()
  before?: string;
}
