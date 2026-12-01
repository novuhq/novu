import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { GetBrevoAccountStatus } from '../usecases/get-brevo-account/get-brevo-account.usecase';

export class GetBrevoAccountRequestDto {
  @ApiProperty({
    type: String,
    description: 'The Brevo API key to read the account with. It is not stored.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  apiKey: string;
}

export class BrevoAccountDto {
  @ApiPropertyOptional({ type: String })
  companyName?: string;

  @ApiPropertyOptional({ type: String })
  email?: string;

  @ApiPropertyOptional({ type: String, description: 'The email plan: free, payAsYouGo or subscription' })
  planType?: string;
}

export class BrevoSenderDto {
  @ApiProperty({ type: String })
  email: string;

  @ApiPropertyOptional({ type: String })
  name?: string;
}

export class GetBrevoAccountResponseDto {
  @ApiProperty({
    type: String,
    enum: ['ok', 'unauthorized', 'ipBlocked', 'unreachable'],
    description:
      'Whether Brevo answered, refused the key, refused the address Novu called from, or could not be reached',
  })
  status: GetBrevoAccountStatus;

  @ApiPropertyOptional({ type: BrevoAccountDto })
  account?: BrevoAccountDto;

  @ApiProperty({ type: [BrevoSenderDto], description: 'The active senders of the account' })
  senders: BrevoSenderDto[];

  @ApiProperty({
    type: Boolean,
    description: 'False when the senders could not be listed, so an empty list does not mean the account has none',
  })
  areSendersListed: boolean;
}
