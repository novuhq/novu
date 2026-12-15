import type { ICredentialsDto } from '@novu/shared';
import { IsDefined, IsMongoId, IsObject, IsOptional, IsString } from 'class-validator';

import { OrganizationCommand } from '../../../shared/commands/organization.command';

export class SendIntegrationTestMessageCommand extends OrganizationCommand {
  @IsDefined()
  @IsMongoId()
  environmentId: string;

  /** The saved integration to send through. Left out, `unsaved` names the provider and its credentials instead. */
  @IsOptional()
  @IsMongoId()
  integrationId?: string;

  /** A provider being set up, with the credentials typed into the connect form: nothing is saved. */
  @IsOptional()
  @IsObject()
  unsaved?: { providerId: string; credentials: ICredentialsDto };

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
