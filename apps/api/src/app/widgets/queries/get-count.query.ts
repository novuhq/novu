import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString } from 'class-validator';

/**
 * The widget sends booleans as 'true' / 'false' in the query string. Anything else
 * (including an object such as `?seen[$ne]=x`) is passed through so `@IsBoolean` rejects it.
 */
function transformQueryBoolean<T>({ value }: { value: T }): T | boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;

  return value;
}

export class GetCountQuery {
  @IsOptional()
  @IsString({ each: true })
  feedIdentifier?: string[] | string;

  @IsOptional()
  @Transform(transformQueryBoolean)
  @IsBoolean()
  seen?: boolean;

  @IsOptional()
  @Transform(transformQueryBoolean)
  @IsBoolean()
  read?: boolean;
}
