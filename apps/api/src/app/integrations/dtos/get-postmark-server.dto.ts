import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { GetPostmarkServerStatus } from '../usecases/get-postmark-server/get-postmark-server.usecase';

export class GetPostmarkServerRequestDto {
  @ApiProperty({
    type: String,
    description: 'The Postmark server API token to read the server with. It is not stored.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  apiKey: string;
}

export class PostmarkServerDto {
  @ApiProperty({ type: String, description: 'The server name in Postmark' })
  name: string;

  @ApiProperty({
    type: String,
    enum: ['Live', 'Sandbox'],
    description: 'Sandbox servers accept mail but never deliver it',
  })
  deliveryType: 'Live' | 'Sandbox';

  @ApiPropertyOptional({ type: String, description: 'The server page in Postmark' })
  serverLink?: string;

  @ApiProperty({ type: Boolean, description: 'Whether the server tracks opens by default' })
  trackOpens: boolean;

  @ApiProperty({
    type: String,
    description: 'The server link tracking setting: None, HtmlAndText, HtmlOnly or TextOnly',
  })
  trackLinks: string;
}

export class PostmarkSenderDto {
  @ApiProperty({ type: String })
  email: string;

  @ApiPropertyOptional({ type: String })
  name?: string;
}

export class GetPostmarkServerResponseDto {
  @ApiProperty({
    type: String,
    enum: ['ok', 'unauthorized', 'unreachable'],
    description: 'Whether Postmark answered, refused the token, or could not be reached',
  })
  status: GetPostmarkServerStatus;

  @ApiPropertyOptional({ type: PostmarkServerDto })
  server?: PostmarkServerDto;

  @ApiProperty({
    type: [PostmarkSenderDto],
    description: 'From addresses the server sent from lately, most used first',
  })
  senders: PostmarkSenderDto[];
}
