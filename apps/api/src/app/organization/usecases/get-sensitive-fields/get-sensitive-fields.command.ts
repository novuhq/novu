import { AuthenticatedCommand } from '@novu/application-generic';
import { IsNotEmpty } from 'class-validator';

export class GetSensitiveFieldsCommand extends AuthenticatedCommand {
  @IsNotEmpty()
  readonly organizationId: string;
}
