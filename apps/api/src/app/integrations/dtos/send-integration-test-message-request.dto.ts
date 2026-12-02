import { IsOptional, IsString, Matches } from 'class-validator';

export class SendIntegrationTestMessageRequestDto {
  /** A phone number in E.164, for the providers whose test goes to a number the user types (SMS, WhatsApp). */
  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, { message: 'Enter the phone number with its country code, like +14155550123.' })
  to?: string;
}
