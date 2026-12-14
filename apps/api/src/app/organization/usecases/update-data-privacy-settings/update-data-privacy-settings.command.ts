import { AuthenticatedCommand } from '@novu/application-generic';
import type { DataPrivacySettings, UserSessionData } from '@novu/shared';
import { IsArray, IsDefined, IsNotEmpty, IsOptional } from 'class-validator';

export class UpdateDataPrivacySettingsCommand extends AuthenticatedCommand {
  @IsNotEmpty()
  readonly organizationId: string;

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
