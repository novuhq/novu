import { ApiProperty } from '@nestjs/swagger';
import { SearchesCustomerData, SubscriberResponseDto } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { IsOptional, IsString } from 'class-validator';
import { CursorPaginationQueryDto } from './cursor-pagination-query.dto';

export class ListSubscribersQueryDto extends CursorPaginationQueryDto<SubscriberResponseDto, 'updatedAt' | '_id'> {
  @ApiProperty({
    description: 'Exact email address of the subscriber. The value must match the stored email field.',
    type: String,
    required: false,
  })
  @IsOptional()
  @IsString()
  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE)
  email?: string;

  @ApiProperty({
    description: 'Name of the subscriber to filter results.',
    type: String,
    required: false,
  })
  @IsOptional()
  @IsString()
  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE)
  name?: string;

  @ApiProperty({
    description: 'Exact phone number of the subscriber. The value must match the stored phone field.',
    type: String,
    required: false,
  })
  @IsOptional()
  @IsString()
  @SearchesCustomerData(DataClassEnum.SUBSCRIBER_PROFILE)
  phone?: string;

  @ApiProperty({
    description: 'Unique identifier of the subscriber to filter results.',
    type: String,
    required: false,
  })
  @IsOptional()
  @IsString()
  subscriberId?: string;
}
