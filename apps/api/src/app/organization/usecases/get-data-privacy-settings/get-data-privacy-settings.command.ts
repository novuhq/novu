import { AuthenticatedCommand } from '@novu/application-generic';
import { IsNotEmpty } from 'class-validator';

export class GetDataPrivacySettingsCommand extends AuthenticatedCommand {
  @IsNotEmpty()
  readonly organizationId: string;
}
