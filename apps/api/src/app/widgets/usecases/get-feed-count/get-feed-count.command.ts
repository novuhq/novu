import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsOptional, IsString, Max, Min } from 'class-validator';
import { EnvironmentWithSubscriber } from '../../../shared/commands/project.command';

export class GetFeedCountCommand extends EnvironmentWithSubscriber {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  feedId?: string[];

  @IsOptional()
  @IsBoolean()
  seen?: boolean;

  @IsOptional()
  @IsBoolean()
  read?: boolean;

  @IsOptional()
  @Transform(({ value }) => {
    if (Number.isNaN(value) || value == null) {
      return 100;
    }

    return value;
  })
  @Min(1)
  @Max(1000)
  limit: number;
}
