import { containsHiddenValue } from '@novu/application-generic';
import { ValidateIf } from 'class-validator';
import { BaseSubscriberFieldsDto } from '../../shared/dtos/base-subscriber-fields.dto';

export class PatchSubscriberRequestDto extends BaseSubscriberFieldsDto {
  // An email holding a `••••••` is checked by `withCheckedEmail`, once the route knows whether Hide masked it.
  @ValidateIf(({ email }) => email !== null && email !== undefined && !containsHiddenValue(email))
  email?: string | null;
}
