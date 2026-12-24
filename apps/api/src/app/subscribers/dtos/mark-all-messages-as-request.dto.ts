import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MessagesStatusEnum } from '@novu/shared';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class MarkAllMessageAsRequestDto {
  @ApiPropertyOptional({
    oneOf: [
      { type: 'string' },
      {
        type: 'array',
        items: {
          type: 'string',
        },
      },
    ],
    description: 'Optional feed identifier or array of feed identifiers',
  })
  @IsOptional()
  @IsString({ each: true })
  feedIdentifier?: string | string[];

  @ApiProperty({
    enum: MessagesStatusEnum,
    description: 'Mark all subscriber messages as read, unread, seen or unseen',
  })
  @IsEnum(MessagesStatusEnum)
  markAs: MessagesStatusEnum;
}
