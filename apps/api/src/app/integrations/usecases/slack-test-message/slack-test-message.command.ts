import { IsDefined, IsMongoId, IsString } from 'class-validator';

import { OrganizationCommand } from '../../../shared/commands/organization.command';

export class SlackTestMessageCommand extends OrganizationCommand {
  @IsDefined()
  @IsMongoId()
  environmentId: string;

  @IsDefined()
  @IsMongoId()
  integrationId: string;

  /** The subscriber the dashboard connected Slack as: the signed-in user. */
  @IsDefined()
  @IsString()
  subscriberId: string;
}
