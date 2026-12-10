import { CredentialsDto } from '@novu/application-generic';
import { Type } from 'class-transformer';
import { IsDefined, IsOptional, IsString, Matches, ValidateNested } from 'class-validator';

export class SendIntegrationTestMessageRequestDto {
  /** A phone number in E.164, for the providers whose test goes to a number the user types (SMS, WhatsApp). */
  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, { message: 'Enter the phone number with its country code, like +14155550123.' })
  to?: string;
}

/** A test through a provider that is still being set up: the credentials typed into the connect form, unsaved. */
export class SendUnsavedIntegrationTestMessageRequestDto extends SendIntegrationTestMessageRequestDto {
  @IsDefined()
  @IsString()
  providerId: string;

  @IsDefined()
  @Type(() => CredentialsDto)
  @ValidateNested()
  credentials: CredentialsDto;
}
