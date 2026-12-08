import { IsDefined, IsMongoId, IsOptional, IsString } from 'class-validator';

import { OrganizationCommand } from '../../../shared/commands/organization.command';

export class SendIntegrationTestMessageCommand extends OrganizationCommand {
  @IsDefined()
  @IsMongoId()
  environmentId: string;

  @IsDefined()
  @IsMongoId()
  integrationId: string;

  /** The signed-in user's email, from their session: where a test email goes. */
  @IsOptional()
  @IsString()
  email?: string;

  /** A phone number the user typed, for the providers that have no other recipient (SMS, WhatsApp). */
  @IsOptional()
  @IsString()
  to?: string;

  /** The subscriber the dashboard links chat apps as: the signed-in user. */
  @IsDefined()
  @IsString()
  subscriberId: string;
}
