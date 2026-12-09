import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { BaseCommand } from '../../commands';

export class GetEnvironmentTagsCommand extends BaseCommand {
  @IsNotEmpty()
  readonly environmentIdOrIdentifier: string;

  @IsNotEmpty()
  readonly organizationId: string;

  @IsNotEmpty()
  readonly userId: string;

  /**
   * Set for callers whose credentials belong to one environment (API keys, keyless):
   * the requested environment must resolve to this one.
   */
  @IsOptional()
  @IsString()
  readonly scopedToEnvironmentId?: string;
}
