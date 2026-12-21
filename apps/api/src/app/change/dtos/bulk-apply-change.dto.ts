import { ArrayMaxSize, IsArray, IsDefined, IsMongoId } from 'class-validator';

export const BULK_APPLY_CHANGES_MAX = 100;

export class BulkApplyChangeDto {
  @IsDefined()
  @IsArray()
  @ArrayMaxSize(BULK_APPLY_CHANGES_MAX)
  @IsMongoId({ each: true })
  changeIds: string[];
}
