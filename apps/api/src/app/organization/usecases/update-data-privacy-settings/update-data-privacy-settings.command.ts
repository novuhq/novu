import { OrganizationCommand } from '@novu/application-generic';
import type { DataPrivacySettings, UserSessionData } from '@novu/shared';
import { IsArray, IsDefined, IsOptional } from 'class-validator';

export class UpdateDataPrivacySettingsCommand extends OrganizationCommand {
  /** The member saving, recorded by name. */
  @IsDefined()
  readonly user: Pick<UserSessionData, 'firstName' | 'lastName' | 'email' | 'impersonatorId'>;

  @IsOptional()
  readonly hide?: Partial<DataPrivacySettings['hide']>;

  @IsOptional()
  readonly filter?: Partial<DataPrivacySettings['filter']>;

  @IsOptional()
  @IsArray()
  readonly sensitiveFields?: string[];
}
