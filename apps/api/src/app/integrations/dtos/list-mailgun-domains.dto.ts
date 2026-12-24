import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type {
  ListMailgunDomainsStatus,
  MailgunRegion,
} from '../usecases/list-mailgun-domains/list-mailgun-domains.usecase';

export class ListMailgunDomainsRequestDto {
  @ApiProperty({ type: String, description: 'The Mailgun API key to list sending domains with. It is not stored.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  apiKey: string;
}

export class MailgunDomainDto {
  @ApiProperty({ type: String, description: 'The sending domain, as registered with Mailgun' })
  name: string;

  @ApiProperty({ type: String, description: 'Mailgun verification state, such as active or unverified' })
  state: string;

  @ApiProperty({ type: Boolean, description: 'Whether this is the account sandbox domain' })
  isSandbox: boolean;

  @ApiProperty({ type: String, enum: ['us', 'eu'], description: 'The Mailgun region the domain lives in' })
  region: MailgunRegion;
}

export class ListMailgunDomainsResponseDto {
  @ApiProperty({
    type: String,
    enum: ['ok', 'unauthorized', 'unreachable'],
    description: 'Whether Mailgun listed the domains, refused the key, or could not be reached',
  })
  status: ListMailgunDomainsStatus;

  @ApiProperty({ type: [MailgunDomainDto], description: 'The domains the key can see, verified ones first' })
  domains: MailgunDomainDto[];
}
