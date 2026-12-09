import { ArgumentMetadata, BadRequestException, PipeTransform } from '@nestjs/common';
import { IEmailBlock } from '@novu/shared';
import { isEmailContent } from '../../shared/validators/is-email-content.validator';

export class ParseEmailContentPipe implements PipeTransform<unknown, string | IEmailBlock[]> {
  transform(value: unknown, metadata: ArgumentMetadata): string | IEmailBlock[] {
    if (!isEmailContent(value)) {
      throw new BadRequestException(`${metadata.data} must be a string or an array of email blocks`);
    }

    return value;
  }
}
